import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ChatService,
  type ClientImport,
  type ClientImportItem,
  type DriveClient,
  type DriveLink,
  HISTORY_IMPORT_LIMITS,
  HISTORY_MEMORY_TAG,
  type HqStore,
  historyImportTag,
  type Id,
  type JobHandler,
  JobSkipped,
  type JsonValue,
} from '@hq/core';
import { guessMimeType, type TextExtractors } from '@hq/drive';
import { chunkText } from './chunk.ts';
import { extractFile, itemKindOf, itemKindOfContent } from './extract.ts';
import { sha256Hex } from './fingerprint.ts';
import { addCounts, type MinimizeResult, minimizePersonalData } from './minimize.ts';
import { type HistoryChunkReader, HistoryReadError, type ReadMemory } from './reader.ts';
import {
  type DropboxReader,
  DropboxUnavailableError,
  type ImportBucket,
  listSourceFiles,
  type SourceFile,
  SourceUnavailableError,
} from './sources.ts';

/**
 * Handler del job `history_import` (decisioni 245–251). Gira SOLO sul computer di chi ha chiesto l'import:
 *   1. raccolta (codice, niente Claude): elenco file → SHA-256 → `registerItem` (doppione = saltato) → testo in locale
 *      → dati personali sostituiti → pezzi da ≤ 60.000 caratteri messi in una cartella temporanea (0700);
 *   2. lettura (Claude Code della persona, una chiamata senza strumenti per pezzo, al massimo 12 all'ora) → voci di
 *      memoria di livello cliente con tag `storico:<id>` e `origine:storico`;
 *   3. riepilogo: bozza in Approvazioni + file `_riepilogo` su Drive; i file caricati si spostano su Drive e si
 *      cancellano dal bucket (si cancellano comunque, anche se Drive non c'è: nel cloud non resta nulla).
 * Lo storico è SEMPRE dato: entra nei prompt solo dentro `<dati_esterni>` (reader.ts), la lettura non ha strumenti.
 * Annullamento: controllato tra un file e l'altro e tra un pezzo e l'altro.
 */

export interface HistoryImportDeps {
  /** Lo store della persona di questo computer (le RLS valgono per lei). */
  store: Pick<HqStore, 'imports' | 'memory' | 'clients' | 'drafts' | 'collaboration'>;
  reader: HistoryChunkReader;
  /** Bucket dei file caricati dall'app (sessione della persona). Senza, le sorgenti `upload` falliscono con un messaggio. */
  bucket?: ImportBucket | null;
  /** Drive della persona (token nel portachiavi): sorgente Drive e destinazione dei file e del riepilogo. */
  drive?: DriveClient | null;
  /** Dropbox via connettore MCP del Claude Code della persona (solo letture, dentro la cartella del cliente). */
  dropbox?: DropboxReader | null;
  /** Chat della squadra: riga di sistema all'inizio e alla fine. */
  chat?: Pick<ChatService, 'postSystem'> | null;
  extractors?: TextExtractors;
  /** Cartella base dei pezzi temporanei (default quella del sistema). */
  spoolDir?: string;
  now?: () => Date;
  /** Attesa (default `setTimeout`); nei test un finto che fa avanzare l'orologio. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Letture all'ora (default `HISTORY_IMPORT_LIMITS.maxChunksPerHour`). */
  maxChunksPerHour?: number;
  log?: (line: string) => void;
}

/** Voci di memoria al massimo per import (un import enorme non deve inondare la memoria del cliente). */
export const HISTORY_MEMORY_MAX_PER_IMPORT = 400;
const FAIL_STREAK_LIMIT = 3;
const SUMMARY_SLUG = 'riepilogo-storico';

class ImportCancelled extends Error {}
class ImportInterrupted extends Error {}
class ImportFatal extends Error {}

const realSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });

interface QueuedChunk {
  path: string;
  label: string;
  part: number;
  parts: number;
}
interface QueuedItem {
  item: ClientImportItem;
  kind: ClientImportItem['kind'];
  chunks: QueuedChunk[];
  read: number;
  written: number;
  done: boolean;
}

const clean = (s: string, max: number) =>
  [...s]
    .map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c))
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max);
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Stima per la UI prima di partire: letture di Claude Code e ore, dal numero di caratteri (decisione 249). */
export function estimateHistoryImport(totalChars: number): { reads: number; hours: number } {
  const reads = Math.max(
    totalChars > 0 ? 1 : 0,
    Math.ceil(totalChars / HISTORY_IMPORT_LIMITS.maxCharsPerChunk),
  );
  return { reads, hours: Math.round((reads / HISTORY_IMPORT_LIMITS.maxChunksPerHour) * 10) / 10 };
}

export function createHistoryImportHandler(deps: HistoryImportDeps): JobHandler {
  return async (job, ctx) => {
    const importId = typeof job.payload.importId === 'string' ? job.payload.importId : null;
    if (!importId) throw new JobSkipped('job senza importId');
    // un job saltato non deve lasciare file nel bucket: si ripulisce la cartella dell'import (solo di chi l'ha chiesto)
    const sweep = async () => {
      if (!deps.bucket) return;
      await deps.bucket.removeAll(job.workspaceId, importId).catch(() => undefined);
    };
    const imp = await deps.store.imports.get(importId);
    if (!imp || imp.workspaceId !== job.workspaceId || imp.clientId !== job.clientId) {
      await sweep();
      throw new JobSkipped('import non trovato');
    }
    if (imp.createdBy !== ctx.userId)
      throw new JobSkipped("l'import lo elabora solo il computer di chi l'ha chiesto");
    if (imp.status !== 'queued' && imp.status !== 'running') {
      await sweep();
      throw new JobSkipped(`import già ${imp.status}`);
    }
    return new ImportRun(deps, imp, ctx.userId, ctx.signal).execute();
  };
}

class ImportRun {
  private imp: ClientImport;
  private readonly now: () => Date;
  private readonly queue: QueuedItem[] = [];
  private readonly registered: Array<{ item: ClientImportItem; file: SourceFile; duplicate: boolean }> = [];
  private spool: string | null = null;
  private removed: MinimizeResult['counts'] = {};
  private memoriesWritten = 0;
  /** Pezzi totali: si ripassano a ogni `report` (la RPC azzera il valore se non lo riceve). */
  private chunksTotal: number | null = null;
  private readonly titleIndex = new Map<string, { id: Id; body: string }>();
  private readonly summaries: string[] = [];
  private suspicious = 0;
  private skippedLocal = { tooLarge: 0, tooMany: 0, sourceLimit: 0 };
  private readonly notes: string[] = [];
  private readonly readTimes: number[] = [];
  private readonly uploads: string[] = [];
  private clientName = '';

  private readonly d: HistoryImportDeps;
  private readonly userId: Id;
  private readonly signal: AbortSignal;

  constructor(d: HistoryImportDeps, imp: ClientImport, userId: Id, signal: AbortSignal) {
    this.d = d;
    this.userId = userId;
    this.signal = signal;
    this.imp = imp;
    this.now = d.now ?? (() => new Date());
  }

  private log(line: string) {
    this.d.log?.(`[storico ${this.imp.id.slice(0, 8)}] ${line}`);
  }

  // ------------------------------------------------------------ controlli
  /** Tra un file e l'altro e tra un pezzo e l'altro: annullamento richiesto o interruzione del lavoro. */
  private async checkpoint(): Promise<void> {
    if (this.signal.aborted) throw new ImportInterrupted('lavoro interrotto (Stop o lease perso)');
    const cur = await this.d.store.imports.get(this.imp.id);
    if (cur) this.imp = cur;
    if (cur?.cancelRequestedAt || cur?.status === 'cancelled') throw new ImportCancelled();
  }

  private async pace(): Promise<void> {
    const max = this.d.maxChunksPerHour ?? HISTORY_IMPORT_LIMITS.maxChunksPerHour;
    const sleep = this.d.sleep ?? realSleep;
    for (;;) {
      const now = this.now().getTime();
      while (this.readTimes.length > 0 && now - (this.readTimes[0] as number) >= 3_600_000)
        this.readTimes.shift();
      if (this.readTimes.length < max) {
        this.readTimes.push(now);
        return;
      }
      const wait = Math.min(30_000, (this.readTimes[0] as number) + 3_600_000 - now);
      this.log(`pausa di ${Math.ceil(wait / 1000)} s: ${max} letture all'ora (abbonamento di Claude)`);
      await sleep(Math.max(wait, 1), this.signal);
      await this.checkpoint();
    }
  }

  // ------------------------------------------------------------ esecuzione
  async execute(): Promise<JsonValue> {
    const { store } = this.d;
    const client = await store.clients.get(this.imp.clientId);
    this.clientName = client?.name ?? 'cliente';
    this.spool = await mkdtemp(join(this.d.spoolDir ?? tmpdir(), 'hq-storico-'));
    let outcome: 'done' | 'cancelled' | 'failed' = 'done';
    let failure: string | null = null;
    try {
      await this.checkpoint();
      this.imp = await store.imports.report(this.imp.id, { status: 'running', phase: 'collecting' });
      await this.say('start');
      await this.collect();
      await this.checkpoint();
      const chunksTotal = this.queue.reduce((s, q) => s + q.chunks.length, 0);
      this.imp = await store.imports.report(this.imp.id, {
        status: 'running',
        phase: 'reading',
        chunksTotal,
      });
      await this.readAll();
      await this.checkpoint();
      this.imp = await store.imports.report(this.imp.id, {
        status: 'running',
        phase: 'summarizing',
        chunksTotal: this.chunksTotal,
      });
      await this.summarize().catch((e: unknown) =>
        this.log(`riepilogo non completo: ${(e as Error).message}`),
      );
    } catch (e) {
      if (e instanceof ImportCancelled) outcome = 'cancelled';
      else {
        outcome = 'failed';
        failure = this.publicFailure(e);
      }
    }
    await this.settle(outcome, failure);
    return {
      outcome,
      files: this.registered.length,
      chunks: this.queue.reduce((s, q) => s + q.read, 0),
      memoryWritten: this.memoriesWritten,
    };
  }

  /**
   * Testo di errore che finisce in `client_imports.error` e in chat (lo leggono tutti i membri): mai nomi di file.
   * Solo i messaggi fissi del computer passano; il resto resta nel registro locale.
   */
  private publicFailure(e: unknown): string {
    if (e instanceof ImportInterrupted)
      return 'interrotto prima della fine: avvia un nuovo import (i file già letti non si rileggono)';
    if (
      e instanceof ImportFatal ||
      e instanceof SourceUnavailableError ||
      e instanceof DropboxUnavailableError
    )
      return clean(e.message, 300);
    this.log(`errore dell'import: ${clean((e as Error).message || 'sconosciuto', 300)}`);
    return "un file non si è potuto leggere: l'import si è fermato (i dettagli restano sul computer di chi l'ha chiesto)";
  }

  /** Chiusura: righe ancora aperte, file nel bucket, cartella temporanea, stato dell'import. Non lancia mai. */
  private async settle(outcome: 'done' | 'cancelled' | 'failed', failure: string | null): Promise<void> {
    const { store } = this.d;
    const reason = outcome === 'cancelled' ? 'cancelled' : 'interrupted';
    for (const q of this.queue) {
      if (q.done) continue;
      await store.imports
        .finishItem(q.item.id, {
          status: outcome === 'cancelled' ? 'skipped' : 'failed',
          chunks: q.read,
          memoryWritten: q.written,
          reason,
        })
        .catch(() => undefined);
      q.done = true;
    }
    // file caricati dall'app: nel cloud non devono restare (decisione 247, 294); su Drive se c'è, altrimenti solo sul
    // computer di chi li ha caricati
    // si cancella TUTTA la cartella dell'import, non solo i file elencati: restano fuori i file oltre il limite, quelli
    // non ancora elencati in un annullamento e ogni avanzo
    if (this.d.bucket) {
      await this.d.bucket.removeAll(this.imp.workspaceId, this.imp.id).catch(async (e: unknown) => {
        this.log(`cartella dell'import non cancellata dal bucket: ${(e as Error).message}`);
        if (this.uploads.length > 0)
          await this.d.bucket?.remove(this.imp.workspaceId, this.imp.id, this.uploads).catch(() => undefined);
      });
    }
    if (this.spool) await rm(this.spool, { recursive: true, force: true }).catch(() => undefined);
    this.spool = null;
    const status = outcome;
    try {
      this.imp = await store.imports.report(this.imp.id, {
        status,
        phase: null,
        chunksTotal: this.chunksTotal,
        ...(status === 'failed' ? { error: failure ?? 'errore non specificato' } : {}),
      });
    } catch (e) {
      this.log(`chiusura non registrata: ${(e as Error).message}`);
    }
    await this.say(outcome, failure);
    await store.collaboration
      .logActivity({
        workspaceId: this.imp.workspaceId,
        clientId: this.imp.clientId,
        actor: { type: 'person', userId: this.userId },
        type: `client_import.${outcome}`,
        summary:
          outcome === 'done'
            ? `Storico importato per ${this.clientName}: ${this.imp.filesDone} file letti, ${this.memoriesWritten} voci di memoria`
            : outcome === 'cancelled'
              ? `Import dello storico annullato per ${this.clientName}`
              : `Import dello storico non riuscito per ${this.clientName}`,
        subject: { type: 'client_import', id: this.imp.id },
        payload: { files: this.imp.filesTotal, memory: this.memoriesWritten },
      })
      .catch(() => undefined);
  }

  private async say(kind: 'start' | 'done' | 'cancelled' | 'failed', failure?: string | null): Promise<void> {
    if (!this.d.chat) return;
    const c = this.clientName;
    const text =
      kind === 'start'
        ? `Sto importando lo storico di ${c}: leggo i file sul computer di chi l'ha chiesto, senza mandare nulla fuori.`
        : kind === 'done'
          ? `Storico di ${c} importato: ${this.imp.filesDone} file letti, ${this.imp.filesSkipped} saltati, ${this.imp.filesFailed} non riusciti, ${this.memoriesWritten} voci di memoria. Il riepilogo è in Approvazioni.`
          : kind === 'cancelled'
            ? `Import dello storico di ${c} annullato. La memoria già scritta resta finché non si cancella lo storico dalla scheda del cliente.`
            : `Import dello storico di ${c} non riuscito: ${failure ?? 'errore'}`;
    await this.d.chat
      .postSystem({
        workspaceId: this.imp.workspaceId,
        clientId: this.imp.clientId,
        kind: kind === 'failed' ? 'alert' : 'status',
        text,
        dedupeKey: `client_import:${this.imp.id}:${kind}`,
      })
      .catch(() => undefined);
  }

  // ------------------------------------------------------------ 1. raccolta
  private async collect(): Promise<void> {
    const { store } = this.d;
    let seen = 0;
    let sourceBytes = 0;
    const files = listSourceFiles(this.imp.sources, {
      workspaceId: this.imp.workspaceId,
      importId: this.imp.id,
      bucket: this.d.bucket ?? null,
      drive: this.d.drive ?? null,
      dropbox: this.d.dropbox ?? null,
      signal: this.signal,
    });
    for await (const f of files) {
      await this.checkpoint();
      // ogni file caricato va nell'elenco da cancellare PRIMA di qualsiasi controllo del limite
      if (f.source === 'upload') this.uploads.push(f.name);
      if (++seen > HISTORY_IMPORT_LIMITS.maxFilesPerImport) {
        this.skippedLocal.tooMany++;
        continue;
      }
      if (f.size > HISTORY_IMPORT_LIMITS.maxFileBytes) {
        this.skippedLocal.tooLarge++;
        continue;
      }
      if (f.source !== 'upload') {
        sourceBytes += f.size;
        if (sourceBytes > HISTORY_IMPORT_LIMITS.maxSourceBytesPerImport) {
          this.skippedLocal.sourceLimit++;
          continue;
        }
      }
      const name = clean(f.name, 300) || 'senza nome';
      const bytes = await f.read();
      const kind = bytes ? itemKindOfContent(f.name, f.mimeType, bytes) : itemKindOf(f.name, f.mimeType);
      if (bytes !== null && bytes.length > HISTORY_IMPORT_LIMITS.maxFileBytes) {
        this.skippedLocal.tooLarge++;
        continue;
      }
      const sha = bytes ? sha256Hex(bytes) : sha256Hex(f.fingerprint);
      const item = await store.imports.registerItem({
        importId: this.imp.id,
        source: f.source,
        name,
        sha256: sha,
        bytes: bytes?.length ?? f.size,
        mimeType: f.mimeType ? clean(f.mimeType, 120) : null,
        kind,
      });
      const duplicate = item.status === 'skipped' && item.reason === 'duplicate';
      this.registered.push({ item, file: f, duplicate });
      if (duplicate) continue; // stesso contenuto già importato per questo cliente: non si rilegge
      if (bytes === null) {
        await store.imports.finishItem(item.id, { status: 'skipped', reason: 'metadata_only' });
        continue;
      }
      const ex = await extractFile(
        { name: f.name, mimeType: f.mimeType, bytes },
        { ...(this.d.extractors ? { extractors: this.d.extractors } : {}) },
      );
      this.removed = addCounts(this.removed, ex.removed);
      if (ex.parts.length === 0) {
        await store.imports.finishItem(item.id, { status: 'skipped', reason: ex.reason ?? 'empty' });
        continue;
      }
      const chunks: QueuedChunk[] = [];
      for (const part of ex.parts) {
        const pieces = chunkText(part.text);
        for (const [i, text] of pieces.entries()) {
          const path = join(this.spool as string, `${item.id}-${chunks.length}.txt`);
          await writeFile(path, text, { mode: 0o600 });
          chunks.push({ path, label: part.label, part: i + 1, parts: pieces.length });
        }
      }
      for (const w of ex.warnings) this.notes.push(`${clean(name, 80)}: ${clean(w, 160)}`);
      this.queue.push({ item, kind: ex.kind, chunks, read: 0, written: 0, done: false });
    }
  }

  // ------------------------------------------------------------ 2. lettura
  private async readAll(): Promise<void> {
    let streak = 0;
    for (const q of this.queue) {
      let failed: string | null = null;
      for (const chunk of q.chunks) {
        await this.checkpoint();
        await this.pace();
        const text = await readFile(chunk.path, 'utf8');
        try {
          const reading = await this.readWithRetry(chunk, text);
          streak = 0;
          q.read++;
          if (reading.suspicious) this.suspicious++;
          if (reading.summary) this.summaries.push(minimizePersonalData(reading.summary).text);
          for (const m of reading.memories) q.written += await this.writeMemory(m, q);
        } catch (e) {
          if (e instanceof HistoryReadError && e.reason === 'aborted')
            throw new ImportInterrupted('interrotto');
          if (e instanceof HistoryReadError && e.fatal) throw new ImportFatal(e.message);
          failed =
            e instanceof HistoryReadError ? `lettura non riuscita (${e.reason})` : 'lettura non riuscita';
          this.log(`${clean(q.item.name, 60)}: ${(e as Error).message}`);
          if (++streak >= FAIL_STREAK_LIMIT)
            throw new ImportFatal(
              'Claude Code non risponde: import fermato dopo tre letture di fila non riuscite',
            );
          break;
        }
      }
      await this.d.store.imports.finishItem(q.item.id, {
        status: failed ? 'failed' : 'done',
        chunks: q.read,
        memoryWritten: q.written,
        reason: failed,
      });
      q.done = true;
    }
  }

  private async readWithRetry(chunk: QueuedChunk, text: string) {
    const input = {
      importId: this.imp.id,
      clientName: this.clientName,
      label: chunk.label,
      part: chunk.part,
      parts: chunk.parts,
      text,
      signal: this.signal,
    };
    try {
      return await this.d.reader.read(input);
    } catch (e) {
      // un JSON malformato si riprova una volta; il resto (strumento chiesto, guardia, timeout) no
      if (e instanceof HistoryReadError && e.reason === 'invalid_output') return this.d.reader.read(input);
      throw e;
    }
  }

  /** Scrive una voce di memoria del cliente. Restituisce 1 se ne ha creata una nuova. */
  private async writeMemory(m: ReadMemory, q: QueuedItem): Promise<number> {
    if (this.memoriesWritten >= HISTORY_MEMORY_MAX_PER_IMPORT) {
      if (this.memoriesWritten === HISTORY_MEMORY_MAX_PER_IMPORT) {
        this.notes.push(
          `limite di ${HISTORY_MEMORY_MAX_PER_IMPORT} voci di memoria per import raggiunto: le altre non si scrivono`,
        );
        this.memoriesWritten++;
      }
      return 0;
    }
    // la memoria non contiene recapiti: se Claude ne ha lasciati o ricostruiti, si sostituiscono di nuovo
    const title = minimizePersonalData(clean(m.title, 200));
    const body = minimizePersonalData(
      `${m.body.trim()}${m.factDate ? `\n\n(Fatto del ${m.factDate}.)` : ''}\n\nFonte: storico importato (${q.kind}).`,
    );
    this.removed = addCounts(addCounts(this.removed, title.counts), body.counts);
    const key = norm(title.text);
    if (!key) return 0;
    const same = this.titleIndex.get(key);
    if (same) {
      // stessa cosa vista in un altro pezzo: si aggiunge, non si duplica
      if (!same.body.includes(body.text.slice(0, 80))) {
        await this.d.store.memory.append(same.id, body.text.slice(0, 2000));
        same.body += body.text;
      }
      return 0;
    }
    const entry = await this.d.store.memory.write({
      workspaceId: this.imp.workspaceId,
      scope: 'client',
      clientId: this.imp.clientId,
      sectorId: null,
      agentSlug: null,
      title: title.text.slice(0, 200),
      body: body.text.slice(0, 4000),
      author: { type: 'agent', agentSlug: 'alfred' },
      runId: null,
      confidence: m.confidence,
      expiresAt: null,
      tags: [historyImportTag(this.imp.id), HISTORY_MEMORY_TAG, `fonte:${q.kind}`],
    });
    this.titleIndex.set(key, { id: entry.id, body: body.text });
    this.memoriesWritten++;
    return 1;
  }

  // ------------------------------------------------------------ 3. riepilogo e file
  private summaryMarkdown(): string {
    const i = this.imp;
    const removed = Object.entries(this.removed)
      .filter(([, n]) => (n ?? 0) > 0)
      .map(([k, n]) => `${k}: ${n}`)
      .join(', ');
    const dup = this.registered.filter((r) => r.duplicate).length;
    const lines = [
      `# Storico importato: ${i.title}`,
      '',
      `Cliente: ${this.clientName}. Importato il ${this.now().toISOString().slice(0, 10)}.`,
      '',
      '## Numeri',
      `- File trovati: ${this.registered.length + this.skippedLocal.tooLarge + this.skippedLocal.tooMany + this.skippedLocal.sourceLimit}; letti: ${this.queue.filter((q) => q.read > 0).length}; doppioni saltati: ${dup}`,
      `- Pezzi letti da Claude Code: ${this.queue.reduce((s, q) => s + q.read, 0)}`,
      `- Voci di memoria del cliente scritte: ${Math.min(this.memoriesWritten, HISTORY_MEMORY_MAX_PER_IMPORT)}`,
      `- Dati personali sostituiti prima della lettura: ${removed || 'nessuno'}`,
      this.suspicious > 0
        ? `- Attenzione: in ${this.suspicious} pezzi il materiale conteneva frasi che cercavano di dare istruzioni (ignorate: lo storico è solo un dato).`
        : null,
      this.skippedLocal.tooLarge > 0
        ? `- ${this.skippedLocal.tooLarge} file oltre ${HISTORY_IMPORT_LIMITS.maxFileBytes / 1024 / 1024} MB non letti`
        : null,
      this.skippedLocal.tooMany > 0
        ? `- ${this.skippedLocal.tooMany} file oltre il massimo di ${HISTORY_IMPORT_LIMITS.maxFilesPerImport} per import non letti`
        : null,
      this.skippedLocal.sourceLimit > 0
        ? `- ${this.skippedLocal.sourceLimit} file oltre il limite di lettura da Drive/Dropbox non letti`
        : null,
      ...this.notes.slice(0, 20).map((n) => `- Nota: ${n}`),
      '',
      '## Cosa ho imparato',
      ...[...this.titleIndex.keys()].slice(0, 60).map((k) => `- ${k}`),
    ].filter((l): l is string => l !== null);
    if (this.summaries.length > 0)
      lines.push('', '## Di cosa parla il materiale', ...this.summaries.slice(0, 40).map((s) => `- ${s}`));
    return lines.join('\n').slice(0, 30_000);
  }

  private summaryNumbers(): {
    filesFound: number;
    filesRead: number;
    filesDiscarded: number;
    chunksRead: number;
    memoryWritten: number;
  } {
    const filesFound =
      this.registered.length +
      this.skippedLocal.tooLarge +
      this.skippedLocal.tooMany +
      this.skippedLocal.sourceLimit;
    const filesRead = this.queue.filter((q) => q.read > 0).length;
    return {
      filesFound,
      filesRead,
      filesDiscarded: filesFound - filesRead,
      chunksRead: this.queue.reduce((s, q) => s + q.read, 0),
      memoryWritten: Math.min(this.memoriesWritten, HISTORY_MEMORY_MAX_PER_IMPORT),
    };
  }

  private async summarize(): Promise<void> {
    const { store, drive } = this.d;
    const markdown = this.summaryMarkdown();
    let summaryLink: DriveLink | null = null;
    let driveNote = '';
    if (drive) {
      try {
        const root = (await store.clients.listDriveFolders(this.imp.clientId)).find((f) => f.isRoot);
        if (!root) throw new Error('nessuna cartella Drive del cliente collegata');
        const month = this.now().toISOString().slice(0, 7);
        let parent = root.driveFolderId;
        for (const name of ['01_Materiali cliente', 'Storico', month])
          parent = (await drive.ensureFolder(parent, name)).folder.id;
        const day = this.now().toISOString().slice(0, 10);
        const up = await drive.upload({
          parentId: parent,
          name: `_riepilogo ${day}.md`,
          mimeType: 'text/markdown',
          content: markdown,
          logicalPath: `01_Materiali cliente/Storico/${month}`,
        });
        summaryLink = up;
        // originali caricati dall'app → Drive (i doppioni c'erano già)
        const dupNames = new Set(
          this.registered.filter((r) => r.duplicate && r.file.source === 'upload').map((r) => r.file.name),
        );
        let moved = 0;
        for (const name of this.uploads) {
          if (dupNames.has(name) || !this.d.bucket) continue;
          const bytes = await this.d.bucket.download(this.imp.workspaceId, this.imp.id, name);
          await drive.upload({
            parentId: parent,
            name,
            mimeType: guessMimeType(name),
            content: bytes,
            logicalPath: `01_Materiali cliente/Storico/${month}`,
          });
          moved++;
        }
        if (moved > 0)
          driveNote = `${moved} file caricati spostati su Drive (01_Materiali cliente/Storico/${month}).`;
      } catch (e) {
        this.log(`Drive: copia non riuscita: ${clean((e as Error).message, 200)}`);
        driveNote =
          'Non ho potuto copiare riepilogo e file su Drive: gli originali restano sul computer da cui li hai caricati.';
      }
    } else if (this.uploads.length > 0) {
      driveNote =
        'Drive non è collegato su questo computer: gli originali caricati non sono stati copiati e restano solo sul computer da cui li hai caricati.';
    }
    await store.drafts.create({
      workspaceId: this.imp.workspaceId,
      runId: null,
      clientId: this.imp.clientId,
      agentSlug: 'alfred',
      actionId: SUMMARY_SLUG,
      level: 'draft',
      isPublication: false,
      title: `Storico importato: cosa ho imparato su ${this.clientName}`.slice(0, 200),
      rationale: [
        `Alfred ha letto ${this.queue.reduce((s, q) => s + q.read, 0)} pezzi di storico e scritto ${Math.min(this.memoriesWritten, HISTORY_MEMORY_MAX_PER_IMPORT)} voci nella memoria del cliente (tag storico:${this.imp.id}).`,
        driveNote,
        'Cancellare lo storico dalla scheda del cliente toglie tutte quelle voci.',
      ]
        .filter(Boolean)
        .join(' '),
      estimatedImpact: null,
      estimatedCostEur: null,
      // solo numeri: la bozza la leggono tutti i membri (Viewer compresi); titoli, riassunti e nomi dei file stanno
      // nel `_riepilogo` su Drive del cliente
      payload: { kind: 'storico_importato', importId: this.imp.id, ...this.summaryNumbers() },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: this.userId,
      executedAt: null,
      executionResult: null,
      driveLinks: summaryLink ? [summaryLink] : [],
      lockedBy: null,
      lockedUntil: null,
    });
  }
}
