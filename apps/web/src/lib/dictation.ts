import type { DictationInput, DictationPoll, DictationStart } from '@/data/types';

/**
 * Dettatura degli ordini (decisioni 177-179): registra con `MediaRecorder`, manda il vocale alla trascrizione LOCALE
 * (whisper.cpp sul computer della squadra, stesso percorso dei vocali Telegram) e restituisce il testo. Niente Web
 * Speech API (manderebbe l'audio a server esterni). Il testo non parte mai da solo: va nella casella, da rileggere.
 *
 * Il controller non conosce React né il DOM: tutto ciò che tocca il browser entra da `deps`, così si prova con finti.
 */

export const MAX_SECONDS = 120;
/** Sotto questa durata una pressione è un "tocco" (la registrazione continua), sopra è "tieni premuto" (si ferma al rilascio). */
export const HOLD_MS = 500;
const POLL_MS = 1000;
/** Il server annulla da solo dopo 3 minuti: poco oltre si smette di chiedere. */
const POLL_GIVE_UP_MS = 200_000;

/** Tipi che il browser può produrre, in ordine di preferenza: webm/opus (Chrome, Android), mp4/aac (Safari), ogg (Firefox). */
export const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
  'audio/ogg',
] as const;

export type DictationUi =
  | { phase: 'idle' }
  | { phase: 'starting' }
  | { phase: 'recording'; seconds: number }
  | { phase: 'transcribing' }
  | { phase: 'error'; message: string };

export interface RecorderLike {
  state: string;
  ondataavailable: ((e: { data: { size: number } }) => void) | null;
  onstop: (() => void) | null;
  onerror: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}
export interface RecorderCtor {
  new (stream: unknown, options?: { mimeType?: string; audioBitsPerSecond?: number }): RecorderLike;
  isTypeSupported(type: string): boolean;
}
export interface StreamLike {
  getTracks(): Array<{ stop(): void }>;
}

export interface DictationDeps {
  mediaDevices: { getUserMedia(c: { audio: true }): Promise<StreamLike> } | undefined;
  Recorder: RecorderCtor | undefined;
  /** Dal pezzo registrato ai byte (in produzione `blob.arrayBuffer()`). */
  toBytes(chunks: unknown[], mimeType: string): Promise<Uint8Array>;
  ds: {
    startDictation(ws: string, input: DictationInput): Promise<DictationStart>;
    pollDictation(ws: string, id: string): Promise<DictationPoll>;
    cancelDictation(ws: string, id: string): Promise<void>;
  };
  workspaceId: string;
  /** Simulazione (trascrittore finto): si registra per provare l'interfaccia, ma l'audio NON viene mandato né trascritto. */
  simulated?: boolean;
  /** Il testo trascritto da mettere nella casella (da rileggere: non parte nulla da solo). */
  onText(text: string): void;
  /** Fine di una registrazione simulata: nessun testo, solo la nota che dice che è finto. */
  onSimulated?(): void;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (h: unknown) => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
}

export const pickMimeType = (R: RecorderCtor | undefined): string | null =>
  R ? (MIME_CANDIDATES.find((m) => R.isTypeSupported(m)) ?? null) : null;

/** Messaggio chiaro per ogni motivo per cui il microfono non parte. */
export function micErrorMessage(e: unknown): string {
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError')
    return 'Il microfono è bloccato. Consentilo dall’icona del lucchetto accanto all’indirizzo (o dalle impostazioni del telefono) e riprova.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError')
    return 'Non trovo nessun microfono su questo dispositivo.';
  if (name === 'NotReadableError' || name === 'AbortError')
    return 'Il microfono è occupato da un’altra app: chiudila e riprova.';
  return 'Non riesco ad aprire il microfono: riprova o scrivi l’ordine.';
}

export const formatClock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export class DictationController {
  private ui: DictationUi = { phase: 'idle' };
  private readonly listeners = new Set<() => void>();
  private recorder: RecorderLike | null = null;
  private stream: StreamLike | null = null;
  private chunks: unknown[] = [];
  private mime = '';
  private tick: unknown = null;
  private startedAt = 0;
  private discard = false;
  private job = 0;
  private dictationId: string | null = null;
  private readonly d: DictationDeps;

  constructor(deps: DictationDeps) {
    this.d = deps;
  }

  get state(): DictationUi {
    return this.ui;
  }
  /** Istante (ms) in cui la registrazione è davvero partita; 0 se non sta registrando. */
  get recordingSince(): number {
    return this.ui.phase === 'recording' ? this.startedAt : 0;
  }
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(ui: DictationUi) {
    this.ui = ui;
    for (const l of this.listeners) l();
  }
  private now = () => (this.d.now ?? Date.now)();

  /** Chiede il microfono (solo ora, al tocco) e inizia a registrare. */
  async start(): Promise<void> {
    if (this.ui.phase === 'starting' || this.ui.phase === 'recording' || this.ui.phase === 'transcribing')
      return;
    const { mediaDevices, Recorder } = this.d;
    if (!mediaDevices?.getUserMedia)
      return this.set({
        phase: 'error',
        message: 'Il microfono funziona solo su una connessione protetta (https) o su localhost.',
      });
    const mime = pickMimeType(Recorder);
    if (!Recorder || !mime)
      return this.set({
        phase: 'error',
        message: 'Questo browser non sa registrare l’audio: scrivi l’ordine a mano.',
      });
    this.set({ phase: 'starting' });
    let stream: StreamLike;
    try {
      stream = await mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return this.set({ phase: 'error', message: micErrorMessage(e) });
    }
    try {
      const rec = new Recorder(stream, { mimeType: mime, audioBitsPerSecond: 32_000 });
      this.chunks = [];
      this.discard = false;
      this.mime = mime;
      this.stream = stream;
      this.recorder = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) this.chunks.push(e.data);
      };
      rec.onerror = () => {
        this.release();
        this.set({ phase: 'error', message: 'La registrazione si è interrotta: riprova.' });
      };
      rec.onstop = () => void this.finish();
      rec.start(1000);
    } catch {
      for (const t of stream.getTracks()) t.stop();
      return this.set({ phase: 'error', message: 'Non riesco a registrare: riprova o scrivi l’ordine.' });
    }
    this.startedAt = this.now();
    this.set({ phase: 'recording', seconds: 0 });
    this.tick = (this.d.setInterval ?? setInterval)(() => {
      const s = (this.now() - this.startedAt) / 1000;
      if (s >= MAX_SECONDS) this.stop();
      else this.set({ phase: 'recording', seconds: s });
    }, 250);
  }

  /** Ferma e trascrive. */
  stop(): void {
    if (this.ui.phase !== 'recording' || !this.recorder) return;
    this.discard = false;
    this.halt();
  }

  /** Annulla: registrazione scartata, oppure trascrizione fermata (l'audio sul server si cancella). */
  cancel(): void {
    if (this.ui.phase === 'recording' && this.recorder) {
      this.discard = true;
      this.halt();
      return;
    }
    if (this.ui.phase === 'transcribing') {
      const id = this.dictationId;
      this.job++;
      this.dictationId = null;
      if (id) void this.d.ds.cancelDictation(this.d.workspaceId, id).catch(() => undefined);
      this.set({ phase: 'idle' });
      return;
    }
    if (this.ui.phase === 'error') this.set({ phase: 'idle' });
  }

  /** Smontaggio: ferma tutto e spegne il microfono. */
  dispose(): void {
    this.discard = true;
    if (this.ui.phase === 'recording') this.halt();
    else this.release();
    this.job++;
    this.listeners.clear();
  }

  private halt() {
    if (this.tick) (this.d.clearInterval ?? clearInterval)(this.tick as never);
    this.tick = null;
    try {
      if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
      else void this.finish();
    } catch {
      void this.finish();
    }
  }
  private release() {
    if (this.tick) (this.d.clearInterval ?? clearInterval)(this.tick as never);
    this.tick = null;
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.recorder = null;
  }

  private async finish(): Promise<void> {
    const seconds = (this.now() - this.startedAt) / 1000;
    const chunks = this.chunks;
    const mime = this.mime;
    const discard = this.discard;
    this.chunks = [];
    this.release();
    if (discard) return this.set({ phase: 'idle' });
    if (seconds < 1 || chunks.length === 0)
      return this.set({ phase: 'error', message: 'Il vocale è troppo breve: tieni premuto un po’ di più.' });
    if (this.d.simulated) {
      // il finto non ascolta e non deve inventare il testo di un microfono vero: l'audio non lascia il browser
      this.set({ phase: 'idle' });
      return this.d.onSimulated?.();
    }
    const job = ++this.job;
    this.set({ phase: 'transcribing' });
    try {
      const bytes = await this.d.toBytes(chunks, mime);
      if (job !== this.job) return;
      const r = await this.d.ds.startDictation(this.d.workspaceId, {
        audioBase64: bytesToBase64(bytes),
        mimeType: mime.split(';')[0] ?? mime,
        seconds: Math.min(MAX_SECONDS, seconds),
      });
      if (job !== this.job) {
        if (r.kind === 'started')
          void this.d.ds.cancelDictation(this.d.workspaceId, r.dictationId).catch(() => undefined);
        return;
      }
      if (r.kind === 'simulated') {
        // difesa: il server dichiara la simulazione anche se l'interfaccia non lo sapeva; il testo d'esempio non si usa
        this.set({ phase: 'idle' });
        return this.d.onSimulated?.();
      }
      this.dictationId = r.dictationId;
      await this.poll(job, r.dictationId);
    } catch (e) {
      if (job !== this.job) return;
      this.dictationId = null;
      this.set({
        phase: 'error',
        message: e instanceof Error && e.message ? e.message : 'Non sono riuscito a trascrivere: riprova.',
      });
    }
  }

  private async poll(job: number, id: string): Promise<void> {
    const t0 = this.now();
    const wait = (ms: number) =>
      new Promise<void>((resolve) => (this.d.setTimeout ?? setTimeout)(resolve, ms));
    for (;;) {
      await wait(POLL_MS);
      if (job !== this.job) return;
      const r = await this.d.ds.pollDictation(this.d.workspaceId, id);
      if (job !== this.job) return;
      if (r.status === 'done') {
        this.dictationId = null;
        this.set({ phase: 'idle' });
        return this.d.onText(r.text);
      }
      if (r.status === 'failed') {
        this.dictationId = null;
        return this.set({ phase: 'error', message: r.message });
      }
      if (this.now() - t0 > POLL_GIVE_UP_MS) {
        this.dictationId = null;
        void this.d.ds.cancelDictation(this.d.workspaceId, id).catch(() => undefined);
        return this.set({ phase: 'error', message: 'La trascrizione sta impiegando troppo: riprova.' });
      }
    }
  }
}

/** Si può inviare? Mai con il microfono acceso o in trascrizione (si invierebbe un testo parziale), mai vuoto. */
export const canSendOrder = (text: string, ui: DictationUi): boolean =>
  text.trim() !== '' && ui.phase !== 'starting' && ui.phase !== 'recording' && ui.phase !== 'transcribing';

/** Casella dopo l'invio di `sent`: si svuota, ma il testo dettato arrivato nel frattempo non si perde. */
export const boxAfterSend = (current: string, sent: string): string =>
  current.trim().startsWith(sent) ? current.trim().slice(sent.length).trimStart() : current;
