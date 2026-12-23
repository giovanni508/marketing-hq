import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AdaptedMedia,
  type MediaGenerator,
  type MediaItem,
  type MediaKind,
  type MediaOutcome,
  type MediaRequest,
  type MontageRequest,
  mediaModel,
  nearestRatio,
} from '@hq/core';
import { downloadMedia, type Fetch } from './download.ts';
import { fitImage, fitPhoto } from './fit.ts';
import { MediaJournal, mediaDataDir } from './journal.ts';
import { buildMontage, canBuildMontage, type MontageOptions } from './montage.ts';

/**
 * Immagini e video con MuAPI, dopo l'ok a una spesa (decisione 554). Usa il programma `muapi` e l'account di chi approva:
 * la chiave la legge solo lui, dal portachiavi, e HQ non la vede mai.
 *
 * Mai pagare due volte la stessa voce: prima di ogni invio si scrive sulla bozza e nel registro locale che si sta
 * inviando, appena il servizio risponde l'id della richiesta. Un invio senza risposta certa non si rifà: lo controlla il
 * Capo. Una richiesta già accettata si riprende con il suo id, anche da un altro computer.
 */

export interface MuapiResult {
  /** Codice d'uscita del programma, o perché non è finito da sé. */
  code: number | 'missing' | 'timeout' | 'aborted';
  stdout: string;
  stderr: string;
}
export type MuapiExec = (
  args: string[],
  options: { timeoutMs: number; cwd?: string; signal?: AbortSignal },
) => Promise<MuapiResult>;

export interface MuapiOptions {
  /** Programma da usare (default `HQ_MUAPI_BIN`, poi `muapi` nel PATH). */
  bin?: string;
  exec?: MuapiExec;
  fetch?: Fetch;
  /** Registro locale delle richieste (default nella cartella dati di HQ Lab). */
  dataDir?: string;
  /** Il programma che monta i reel. */
  montage?: MontageOptions;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const minute = 60_000;
/** Quanto si aspetta una generazione prima di lasciarla a un nuovo tentativo, che la riprende. */
const WAIT_MS: Record<MediaKind, number> = { image: 8 * minute, video: 20 * minute };
/** `muapi` chiude la richiesta dopo 30 s: qui c'è anche il tempo di avviarsi. */
const SEND_TIMEOUT_MS = minute;
const BUSY_WAITS_MS = [10_000, 20_000, 40_000];
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{5,99}$/;

function cliExec(bin: string): MuapiExec {
  return (args, o) =>
    new Promise((resolve) => {
      execFile(
        bin,
        args,
        {
          timeout: o.timeoutMs,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
          ...(o.cwd ? { cwd: o.cwd } : {}),
          ...(o.signal ? { signal: o.signal } : {}),
          env: {
            ...process.env,
            PYTHONUTF8: '1',
            PYTHONIOENCODING: 'utf-8',
            NO_COLOR: '1',
            // righe intere: a 80 colonne gli errori arrivano spezzati
            COLUMNS: '4000',
            // errori non previsti senza i valori delle variabili: tra quelle c'è la chiave
            _TYPER_STANDARD_TRACEBACK: '1',
            TYPER_STANDARD_TRACEBACK: '1',
          },
        },
        (error, stdout, stderr) => {
          const e = error as (Error & { code?: string | number; killed?: boolean }) | null;
          const code: MuapiResult['code'] = !e
            ? 0
            : o.signal?.aborted
              ? 'aborted'
              : typeof e.code === 'number'
                ? e.code
                : e.killed
                  ? 'timeout'
                  : e.code === 'ENOENT' || e.code === 'EACCES' || e.code === 'EINVAL'
                    ? 'missing'
                    : 1;
          resolve({ code, stdout: String(stdout), stderr: String(stderr) });
        },
      );
    });
}

/** Il messaggio del servizio in una riga breve, senza ciò che potrebbe essere una chiave o un indirizzo. */
function said(text: string): string {
  // un errore non previsto stampa il codice del programma: a una persona non dice niente
  if (/^Traceback /m.test(text)) return '';
  const fields = [...text.matchAll(/"msg"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
  const line = fields.length > 0 ? fields.join('; ') : (/Error:\s*([\s\S]*)/.exec(text)?.[1] ?? '');
  const clean = line
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[A-Za-z0-9_-]{24,}/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 160 ? `${clean.slice(0, 160)}…` : clean;
}

function json(text: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(text.slice(Math.max(0, text.indexOf('{')))) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

function outputUrl(r: Record<string, unknown>): string | null {
  const first = Array.isArray(r.outputs) ? r.outputs[0] : null;
  return text(first) ?? text((first as { url?: unknown } | null)?.url);
}

const NO_KEY = 'MuAPI non è collegato su questo computer: apri un terminale e scrivi `muapi auth configure`';
const MISSING = 'su questo computer manca il programma `muapi`';

type Refusal = { reason: string; stop?: boolean; busy?: boolean };

/** Un invio andato male: `null` se non si può escludere che sia arrivato, e quindi pagato. */
function refusalOf(r: MuapiResult, model: string): Refusal | null {
  const all = `${r.stderr}\n${r.stdout}`;
  switch (r.code) {
    case 'missing':
      return { reason: MISSING, stop: true };
    case 2:
      return { reason: 'il programma `muapi` non ha accettato i dati (va aggiornato?)', stop: true };
    case 3:
      return { reason: NO_KEY, stop: true };
    case 4:
      return { reason: 'MuAPI ha troppe richieste in corso: riprova tra qualche minuto', busy: true };
    case 5:
      return { reason: `MuAPI non ha più il modello ${model}` };
    case 6:
      return { reason: 'il credito su MuAPI è finito: ricaricalo su muapi.ai', stop: true };
    case 1: {
      if (/No API key configured/i.test(all)) return { reason: NO_KEY, stop: true };
      // il collegamento non si è mai aperto: niente è partito
      const last = r.stderr.trim().split('\n').at(-1) ?? '';
      if (/^(?:httpx|httpcore)\.Connect(?:Error|Timeout)\b/.test(last))
        return { reason: 'non riesco a collegarmi a MuAPI: controlla la rete', stop: true };
      if (/insufficient (?:credits?|balance|funds)/i.test(all))
        return { reason: 'il credito su MuAPI è finito: ricaricalo su muapi.ai', stop: true };
      // il servizio ha controllato i campi e li ha rifiutati prima di generare
      if (/"loc"\s*:/.test(all) && /"msg"\s*:/.test(all))
        return { reason: `MuAPI ha rifiutato i dati: ${said(r.stderr) || 'campo non valido'}` };
      return null;
    }
    default:
      return null;
  }
}

export class MuapiGenerator implements MediaGenerator {
  private readonly exec: MuapiExec;
  private readonly fetch: Fetch;
  private readonly journal: MediaJournal;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly montageOptions: MontageOptions;
  private ready: { at: number; value: boolean } | null = null;
  private montageReady: { at: number; value: boolean } | null = null;

  constructor(o: MuapiOptions = {}) {
    this.exec = o.exec ?? cliExec(o.bin ?? process.env.HQ_MUAPI_BIN ?? 'muapi');
    this.fetch = o.fetch ?? fetch;
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.journal = new MediaJournal(o.dataDir ?? mediaDataDir(), this.now);
    this.montageOptions = o.montage ?? {};
  }

  /**
   * Il programma c'è e l'account risponde. Si chiede il saldo solo per questo: la risposta contiene anche l'email, e non
   * si legge né si registra. Un sì vale 10 minuti, un no 2.
   */
  async available(): Promise<boolean> {
    if (this.fresh(this.ready)) return this.ready.value;
    const r = await this.exec(['account', 'balance', '--output-json'], { timeoutMs: 45_000 });
    this.ready = { at: this.now(), value: r.code === 0 };
    return this.ready.value;
  }

  private fresh(seen: { at: number; value: boolean } | null): seen is { at: number; value: boolean } {
    return seen !== null && this.now() - seen.at < (seen.value ? 10 : 2) * minute;
  }

  /** ffmpeg c'è e sa fare H.264: si chiede prima di pagare le clip. Non serve MuAPI. */
  async canMontage(): Promise<boolean> {
    if (this.fresh(this.montageReady)) return this.montageReady.value;
    const value = await canBuildMontage(this.montageOptions);
    this.montageReady = { at: this.now(), value };
    return value;
  }

  montage(input: MontageRequest): Promise<AdaptedMedia> {
    return buildMontage(input, this.montageOptions);
  }

  adapt(photo: { name: string; bytes: Uint8Array }, item: MediaItem): Promise<AdaptedMedia> {
    return fitPhoto(photo, item.size);
  }

  async generate(r: MediaRequest): Promise<MediaOutcome> {
    const { draftId, item, signal } = r;
    const saved = await this.journal.read(draftId, item.id);
    // l'id scritto sulla bozza viene dall'ultimo tentativo, forse su un altro computer; quello locale copre un'interruzione.
    // Se il Capo ha detto che la richiesta della bozza non è avvenuta, quell'id non vale più
    const local = saved?.requestId && !(r.resend && saved.requestId === r.requestId) ? saved.requestId : null;
    let requestId = (r.resend ? null : r.requestId) ?? local;
    if (requestId !== null && !REQUEST_ID.test(requestId))
      return { state: 'uncertain', reason: 'la richiesta salvata sulla bozza non è leggibile' };
    if (saved?.file && saved.requestId === requestId) {
      const file = await this.journal.file(draftId, saved);
      if (file) return { state: 'ready', requestId, ...file };
    }
    if (requestId === null) {
      if (saved?.state === 'sending' && !r.resend)
        return { state: 'uncertain', reason: 'un invio precedente si è interrotto senza risposta' };
      const sent = await this.send(r);
      if ('state' in sent) return sent;
      requestId = sent.requestId;
    }
    const done = await this.wait(requestId, item, signal);
    if ('state' in done) {
      // la richiesta è chiusa: il prossimo tentativo ne fa una nuova
      if (done.state === 'failed' && done.requestId === null) await this.journal.clear(draftId, item.id);
      return done;
    }
    return this.collect(draftId, item, requestId, done.url, signal);
  }

  private async send(r: MediaRequest): Promise<{ requestId: string } | MediaOutcome> {
    const { draftId, item, signal } = r;
    const no = (reason: string, stop = false): MediaOutcome => ({
      state: 'failed',
      reason,
      requestId: null,
      ...(stop ? { stop } : {}),
    });
    const model = mediaModel(item.model);
    if (!model) return no(`HQ non sa usare il modello ${item.model}`);
    const dir = await mkdtemp(join(tmpdir(), 'hq-muapi-'));
    try {
      let imageUrl: string | null = null;
      if (r.startImage) {
        const up = await this.upload(dir, r.startImage, signal);
        if ('reason' in up) return no(up.reason, up.stop);
        imageUrl = up.url;
      }
      const body = model.body({
        prompt: item.prompt,
        ratio: nearestRatio(model, item.size),
        size: item.size,
        seconds: item.seconds,
        imageUrl,
      });
      await writeFile(join(dir, 'richiesta.json'), JSON.stringify(body));
      const args = ['run', item.model, '--input-file', 'richiesta.json', '--no-wait', '--output-json'];
      for (let attempt = 0; ; attempt++) {
        if (signal.aborted) return no('fermata con Stop prima dell’invio');
        if (attempt === 0)
          try {
            await r.sending();
          } catch {
            return no('HQ non riesce a segnare l’invio sulla bozza: controlla la rete', true);
          }
        try {
          await this.journal.write(draftId, item.id, { state: 'sending', requestId: null });
        } catch {
          return no('non riesco a scrivere il registro delle generazioni su questo computer', true);
        }
        // da qui lo Stop non interrompe: un invio tagliato a metà non dice se è stato pagato
        const out = await this.exec(args, { cwd: dir, timeoutMs: SEND_TIMEOUT_MS });
        const answer = out.code === 0 ? json(out.stdout) : null;
        const id = text(answer?.request_id) ?? text(answer?.id);
        if (id && REQUEST_ID.test(id)) {
          // se il registro non si scrive si va avanti: l'id finisce comunque sulla bozza
          await this.journal.write(draftId, item.id, { state: 'sent', requestId: id }).catch(() => {});
          await r.accepted(id);
          return { requestId: id };
        }
        const refusal = refusalOf(out, item.model);
        if (!refusal)
          return {
            state: 'uncertain',
            reason:
              out.code === 0 || out.code === 'timeout'
                ? 'MuAPI non ha risposto con il numero della richiesta'
                : `l’invio non ha avuto risposta${said(out.stderr) ? ` (${said(out.stderr)})` : ''}`,
          };
        await this.journal.clear(draftId, item.id);
        const pause = refusal.busy ? BUSY_WAITS_MS[attempt] : undefined;
        if (pause === undefined) return no(refusal.reason, refusal.stop);
        await this.sleep(pause);
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** Carica la foto del cliente da cui si parte. Il nome è nostro: `muapi` manderebbe il percorso intero. */
  private async upload(
    dir: string,
    image: { name: string; bytes: Uint8Array },
    signal: AbortSignal,
  ): Promise<{ url: string } | Refusal> {
    const extension = /\.(png|jpe?g|webp)$/i.exec(image.name)?.[1]?.toLowerCase() ?? 'jpg';
    const name = `partenza.${extension}`;
    await writeFile(join(dir, name), image.bytes);
    const r = await this.exec(['upload', 'file', name, '--output-json'], {
      cwd: dir,
      timeoutMs: 3 * minute,
      signal,
    });
    const o = r.code === 0 ? json(r.stdout) : null;
    const url = text(o?.url) ?? text(o?.file_url) ?? text(o?.output) ?? (o ? outputUrl(o) : null);
    if (url?.startsWith('https://')) return { url };
    // il caricamento non genera niente: qualunque errore è senza spesa
    return refusalOf(r, '') ?? { reason: 'MuAPI non ha preso la foto di partenza' };
  }

  private async wait(
    id: string,
    item: MediaItem,
    signal: AbortSignal,
  ): Promise<{ url: string } | Exclude<MediaOutcome, { state: 'ready' }>> {
    const failed = (reason: string, requestId: string | null, stop = false) => ({
      state: 'failed' as const,
      reason,
      requestId,
      ...(stop ? { stop } : {}),
    });
    const stopped = () => failed('fermata con Stop: è già pagata, «Riprova» la riprende', id);
    const deadline = this.now() + WAIT_MS[item.kind];
    let silent = 0;
    for (;;) {
      if (signal.aborted) return stopped();
      const left = Math.floor((deadline - this.now()) / 1000);
      if (left <= 0)
        return failed(`non pronta dopo ${WAIT_MS[item.kind] / minute} minuti: «Riprova» la riprende`, id);
      const seconds = Math.min(left, 120);
      let r = await this.exec(['predict', 'wait', id, '--timeout', String(seconds), '--output-json'], {
        timeoutMs: (seconds + 45) * 1000,
        signal,
      });
      // non riuscita, tempo scaduto e rete caduta escono tutte con lo stesso codice: lo stato lo si chiede
      if (r.code !== 0 && r.code !== 'aborted' && r.code !== 'missing')
        r = await this.exec(['predict', 'result', id, '--output-json'], {
          timeoutMs: SEND_TIMEOUT_MS,
          signal,
        });
      if (r.code === 'aborted') return stopped();
      if (r.code === 'missing') return failed(MISSING, id, true);
      if (r.code === 3) return failed(NO_KEY, id, true);
      // era stata accettata, quindi pagata: se non si trova più (altro account? scaduta?) lo guarda il Capo
      if (r.code === 5)
        return { state: 'uncertain', reason: 'MuAPI non trova più la richiesta', requestId: id };
      const state = r.code === 0 ? json(r.stdout) : null;
      if (!state) {
        if (++silent >= 5) return failed('MuAPI non risponde: «Riprova» riprende questa richiesta', id);
        await this.sleep(5000 * silent);
        continue;
      }
      silent = 0;
      if (state.status === 'failed') {
        const why = said(`Error: ${text(state.error) ?? ''}`);
        return {
          ...failed(`MuAPI non è riuscito a generarla${why ? `: ${why}` : ''}`, null),
          // il credito si scala all'invio: conta come speso, se non dice di averlo restituito
          charged: state.refunded !== true,
        };
      }
      if (state.status === 'completed') {
        const url = outputUrl(state);
        return url ? { url } : failed('MuAPI la dà per pronta ma senza il file', id);
      }
    }
  }

  private async collect(
    draftId: string,
    item: MediaItem,
    requestId: string,
    url: string,
    signal: AbortSignal,
  ): Promise<MediaOutcome> {
    const failed = (reason: string): MediaOutcome => ({ state: 'failed', reason, requestId });
    for (let attempt = 1; ; attempt++)
      try {
        const raw = await downloadMedia(this.fetch, url, item.kind, signal);
        const file =
          raw.type === 'mp4'
            ? { content: raw.bytes, extension: 'mp4' as const }
            : await fitImage(raw.bytes, raw.type, item.size);
        await this.journal.keep(draftId, item.id, requestId, file).catch(() => {});
        return { state: 'ready', requestId, ...file };
      } catch (e) {
        if (signal.aborted) return failed('fermata con Stop: è già pagata, «Riprova» la riprende');
        if (attempt === 3) return failed(`generata, ma non scaricata: ${(e as Error).message}`);
        await this.sleep(3000 * attempt);
      }
  }
}
