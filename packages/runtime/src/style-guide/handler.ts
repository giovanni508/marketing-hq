import {
  emptyHints,
  type HqStore,
  htmlToStyleText,
  isStyleRunOpen,
  type JobHandler,
  JobSkipped,
  type JsonValue,
  looksLikeHtml,
  mergeHints,
  renderStyleGuide,
  STYLE_JOB_MODE,
  STYLE_LIMITS,
  type StyleHints,
} from '@hq/core';
import type { StyleExampleRow, StyleRunReport } from '@hq/db';
import type { TextExtractors } from '@hq/drive';
import { extractFile } from '../history-import/extract.ts';
import { minimizePersonalData } from '../history-import/minimize.ts';
import type { ImportBucket } from '../history-import/sources.ts';
import {
  PageFetchError,
  type PageFetcher,
  type ReadExample,
  type StyleGhlReader,
  type StyleGhlResult,
  type StyleGuideWriter,
  type StyleStorePort,
  StyleWriteError,
} from './types.ts';

/**
 * Gestore della «Guida di stile» (decisioni 431-438): job `history_import` con `payload.mode = 'stile'`, SOLO sul
 * computer di chi l'ha chiesta.
 *   1. (se chiesto) lettura da GoHighLevel in sola lettura, con il connettore della persona → esempi `ghl`;
 *   2. lettura degli esempi in codice: testo incollato, file (HTML/testo dal DB, PDF dal bucket), pagine pubbliche
 *      (anti-SSRF), recapiti sostituiti, colori/caratteri/pulsanti ricavati dal codice;
 *   3. una chiamata a Claude Code senza strumenti scrive la guida (`hq-stile/1`), il codice la impagina e il DB la salva
 *      nella memoria del cliente (come dato: `origine:storico`).
 * Annullamento controllato tra un passo e l'altro (`pollMs`).
 */

export interface StyleGuideDeps {
  repo: StyleStorePort;
  /** Lo store della persona: nome del cliente e Location GHL agganciata. */
  store: Pick<HqStore, 'clients' | 'clientExtras'>;
  writer: StyleGuideWriter;
  fetcher: PageFetcher;
  /** Lettura da GHL; null = su questo computer non si può (l'esito sarà "non collegato"). */
  ghl: StyleGhlReader | null;
  /** Bucket `hq-import` per PDF e immagini degli esempi; null = quei file non si leggono (solo titolo e nota). */
  bucket: ImportBucket | null;
  extractors?: TextExtractors;
  pollMs?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

class Stopped extends Error {}

const textOf = (s: string) => minimizePersonalData(s.replace(/[^\P{Cc}\n]/gu, ' ')).text.trim();

/** Ordine di lettura: prima gli esempi messi dalle persone (le note pesano), poi quelli trovati in GHL. */
const byPriority = (a: StyleExampleRow, b: StyleExampleRow) =>
  Number(a.origin === 'ghl') - Number(b.origin === 'ghl') || a.createdAt.localeCompare(b.createdAt);

export function createStyleGuideHandler(deps: StyleGuideDeps): JobHandler {
  return async (job, ctx): Promise<JsonValue> => {
    if (job.payload.mode !== STYLE_JOB_MODE) throw new JobSkipped('non è un job della guida di stile');
    const id = typeof job.payload.styleRunId === 'string' ? job.payload.styleRunId : null;
    if (!id) throw new JobSkipped('job senza styleRunId');
    const row = await deps.repo.getRun(id);
    if (!row || row.workspaceId !== job.workspaceId) throw new JobSkipped('preparazione non trovata');
    if (row.requestedBy !== ctx.userId)
      throw new JobSkipped("la guida la prepara solo il computer di chi l'ha chiesta");
    if (!isStyleRunOpen(row.phase)) throw new JobSkipped(`preparazione già ${row.phase}`);
    const tag = `[guida di stile ${id.slice(0, 8)}]`;

    const stop = new AbortController();
    const onAbort = () => stop.abort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setInterval(() => {
      void deps.repo
        .getRun(id)
        .then((cur) => {
          if (!cur || !isStyleRunOpen(cur.phase) || cur.cancelRequestedAt) stop.abort();
        })
        .catch(() => undefined);
    }, deps.pollMs ?? 3000);
    const report = async (update: StyleRunReport) => {
      if (stop.signal.aborted) throw new Stopped();
      try {
        await deps.repo.report(id, update);
      } catch (e) {
        // già chiusa o annullata: nessuno aspetta più
        deps.log?.(`${tag} ${(e as Error).message}`);
        throw new Stopped();
      }
    };
    try {
      const client = await deps.store.clients.get(row.clientId);
      const clientName = client?.name ?? 'Cliente';

      // 1. GoHighLevel, in sola lettura
      if (row.readGhl) {
        await report({ phase: 'leggo_ghl' });
        const location = (await deps.store.clientExtras.listAccounts(row.clientId)).find(
          (a) => a.service === 'ghl' && a.kind === 'location',
        );
        if (!location) await deps.repo.reportGhl(id, 'no_location', []);
        else if (!deps.ghl) await deps.repo.reportGhl(id, 'not_connected', []);
        else {
          const res: StyleGhlResult = await deps.ghl
            .read({ locationId: location.externalId, clientName }, stop.signal)
            .catch((e): StyleGhlResult => {
              if (stop.signal.aborted) throw new Stopped();
              deps.log?.(`${tag} GHL: ${(e as Error).message}`);
              return { status: 'error', examples: [], detail: 'lettura non riuscita' };
            });
          if (res.blocked) deps.log?.(`${tag} GHL: ${res.blocked} chiamate negate dalla guardia`);
          if (res.detail) deps.log?.(`${tag} GHL: ${res.detail}`);
          if (stop.signal.aborted) throw new Stopped();
          await deps.repo.reportGhl(id, res.status, res.status === 'ok' ? res.examples : []);
        }
      }

      // 2. lettura degli esempi, in codice
      const examples = [...(await deps.repo.listExamples(row.clientId))].sort(byPriority);
      await report({ phase: 'leggo_esempi', examplesTotal: examples.length, examplesRead: 0 });
      const read: ReadExample[] = [];
      const hints: StyleHints[] = [];
      let index = 0;
      for (const ex of examples) {
        if (stop.signal.aborted) throw new Stopped();
        index++;
        const r = await readExample(ex, deps, stop.signal).catch((e) => {
          if (stop.signal.aborted) throw new Stopped();
          deps.log?.(`${tag} esempio ${index}: ${(e as Error).message}`);
          return null;
        });
        if (r?.text) {
          read.push({
            index,
            kind: ex.kind,
            origin: ex.origin,
            title: ex.title,
            note: ex.note,
            text: r.text,
          });
          hints.push(r.hints);
        }
        await report({ phase: 'leggo_esempi', examplesRead: read.length });
      }
      if (read.length === 0) {
        await report({
          phase: 'errore',
          error:
            'Non sono riuscito a leggere nessun esempio (pagine non raggiungibili o file senza testo). Incolla il testo o carica l’HTML e riprova.',
        });
        return { esito: 'nessun esempio leggibile' };
      }

      // 3. la guida
      await report({ phase: 'scrivo_guida', examplesRead: read.length });
      const merged = hints.length ? mergeHints(hints) : emptyHints();
      let reply: Awaited<ReturnType<StyleGuideWriter['write']>>;
      try {
        reply = await deps.writer.write({
          runId: id,
          clientName,
          examples: read,
          hints: merged,
          signal: stop.signal,
        });
      } catch (e) {
        if (stop.signal.aborted) throw new Stopped();
        const message = e instanceof StyleWriteError ? e.message : 'La scrittura della guida non è riuscita.';
        deps.log?.(`${tag} ${(e as Error).message}`);
        await report({ phase: 'errore', error: message });
        return { esito: 'guida non scritta' };
      }
      const guide = renderStyleGuide({
        clientName,
        reply,
        hints: merged,
        examplesRead: read.length,
        generatedAt: (deps.now ?? (() => new Date()))().toISOString(),
      });
      await report({ phase: 'fatto', examplesRead: read.length, guide });
      return { esito: 'fatto', esempi: read.length, sospetto: reply.sospetto };
    } catch (e) {
      if (e instanceof Stopped) throw new JobSkipped('guida annullata');
      throw e;
    } finally {
      clearInterval(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  };
}

/** Il testo di un esempio (già senza recapiti) e i suoi segni di stile; null se non c'è niente da leggere. */
async function readExample(
  ex: StyleExampleRow,
  deps: StyleGuideDeps,
  signal: AbortSignal,
): Promise<{ text: string; hints: StyleHints } | null> {
  const max = STYLE_LIMITS.maxCharsPerExample;
  const fromHtml = (html: string) => {
    const h = htmlToStyleText(html, max);
    return {
      text: textOf([h.title ? `Titolo della pagina: ${h.title}` : '', h.text].filter(Boolean).join('\n')),
      hints: h.hints,
    };
  };
  const fromText = async (text: string, name: string | null) => {
    if (looksLikeHtml(text)) return fromHtml(text);
    if (name && /\.(eml|mbox)$/i.test(name)) {
      const x = await extractFile(
        { name, mimeType: null, bytes: new TextEncoder().encode(text) },
        { maxChars: max },
      );
      return { text: textOf(x.parts.map((p) => p.text).join('\n')).slice(0, max), hints: emptyHints() };
    }
    return { text: textOf(text).slice(0, max), hints: emptyHints() };
  };
  const nameOnly = () => ({
    text: `(${ex.fileName ?? 'file'}: contenuto non leggibile come testo; vale per titolo e nota)`,
    hints: emptyHints(),
  });

  if (ex.content && ex.origin !== 'link') {
    const base = await fromText(ex.content, ex.fileName);
    if (!ex.url) return base;
  }
  if (ex.url && (ex.origin === 'link' || ex.origin === 'ghl')) {
    try {
      const page = await deps.fetcher.fetch(ex.url, signal);
      const r = fromHtml(page.html);
      if (ex.content) {
        const extra = await fromText(ex.content, null);
        return { text: `${extra.text}\n\n${r.text}`.slice(0, max), hints: r.hints };
      }
      return r;
    } catch (e) {
      if (signal.aborted) throw e;
      if (ex.content) return fromText(ex.content, null);
      throw e instanceof PageFetchError ? e : new PageFetchError('pagina non leggibile');
    }
  }
  if (ex.origin === 'file' && ex.fileName && !ex.content) {
    if (!deps.bucket) return nameOnly();
    const bytes = await deps.bucket.download(ex.workspaceId, ex.id, ex.fileName);
    const x = await extractFile(
      { name: ex.fileName, mimeType: ex.mimeType, bytes },
      { maxChars: max, ...(deps.extractors ? { extractors: deps.extractors } : {}) },
    );
    if (x.reason === 'metadata_only' || x.parts.length === 0) return nameOnly();
    const joined = x.parts.map((p) => p.text).join('\n');
    return looksLikeHtml(joined)
      ? fromHtml(joined)
      : { text: textOf(joined).slice(0, max), hints: emptyHints() };
  }
  return null;
}
