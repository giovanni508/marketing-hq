import type { Id, ModelPhase } from '../contracts/common.ts';
import type { RunLive, RunLiveArtifact, RunLiveState } from '../contracts/run-live.ts';
import type { ClaudeLiveSignal } from '../executor/live.ts';
import { readLiveDelivery } from './live-delivery.ts';

/** Trasporto dei messaggi dal vivo (in produzione il canale privato `hq:<workspace>`). */
export interface RunLivePublisher {
  publish(live: RunLive, workspaceId: Id): void | Promise<void>;
}

export const RUN_LIVE_EVERY_MS = 2500;

export interface LiveFeedOptions {
  publisher: RunLivePublisher;
  workspaceId: Id;
  runId: Id;
  agentSlug: string;
  clientId: Id | null;
  now?: () => Date;
  everyMs?: number;
}

/**
 * Toglie la parola ancora a metà (non quella che chiude la frase) e le cifre in fondo, anche se seguite da uno spazio:
 * finché non sono intere non si sa se sono un indirizzo, un'email o un numero di telefono da non mostrare.
 */
const settled = (text: string, midWord: boolean): string =>
  text.replace(midWord ? /(?:[+\d][\d ./-]*|\S*[^\s.!?…;:])$/ : /[+\d][\d ./-]*$/, '').trimEnd();

/** Cosa sta facendo, detto dal nome dello strumento: mai dai suoi input. */
export function toolDoing(tool: string): string {
  if (tool === 'WebSearch') return 'sta cercando sul web';
  if (tool === 'WebFetch') return 'sta leggendo una pagina web';
  if (tool === 'Read' || tool === 'Grep' || tool === 'Glob') return 'sta rileggendo i file di lavoro';
  if (tool.startsWith('mcp__hq-browser__')) return 'sta usando il browser';
  if (tool.startsWith('mcp__')) return 'sta consultando un collegamento';
  return 'sta usando uno strumento';
}

/**
 * Raccoglie lo stato di una run e lo pubblica al massimo ogni 2,5 s, solo se è cambiato qualcosa, più un messaggio
 * finale. Un errore di trasporto non tocca mai la run.
 *
 * Il testo arriva due volte: a pezzi mentre nasce e poi intero. I pezzi valgono finché non arriva il blocco intero, che
 * li sostituisce; se Claude si interrompe e ricomincia si buttano, altrimenti la mezza consegna resterebbe davanti a
 * quella buona.
 */
export class LiveFeed {
  private readonly o: LiveFeedOptions;
  private phase: ModelPhase = 'draft';
  private attempt = 1;
  private state: RunLiveState = 'ragiona';
  /** Blocchi di testo della fase arrivati interi, con la loro lunghezza. */
  private done = { text: '', chars: 0 };
  /** Com'era `done` all'inizio della risposta in corso: ci si torna se la risposta viene ritirata. */
  private before = this.done;
  /** Pezzi della risposta in corso non ancora arrivati interi. */
  private partial = '';
  /** L'esecutore manda i segnali: gli eventi della run, che possono arrivare in ritardo, qui non servono. */
  private signals = false;
  private tool = '';
  /** Strumenti chiamati e non ancora tornati (più ricerche insieme). */
  private readonly waiting = new Map<string, string>();
  /** L'ultimo file delle fasi prima: resta mostrato anche mentre il revisore rilegge. */
  private kept: RunLiveArtifact | null = null;
  private lastKey = '';
  private lastAt: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(options: LiveFeedOptions) {
    this.o = options;
  }

  startPhase(phase: ModelPhase, attempt: number): void {
    const { full } = this;
    if (full) this.kept = readLiveDelivery(full).artifact ?? this.kept;
    this.phase = phase;
    this.attempt = attempt;
    this.done = { text: '', chars: 0 };
    this.before = this.done;
    this.partial = '';
    this.waiting.clear();
    this.state = 'ragiona';
    this.changed();
  }

  signal(s: ClaudeLiveSignal): void {
    this.signals = true;
    this.apply(s);
  }

  // Dagli eventi della run: servono solo con un esecutore che non manda segnali.
  text(block: string): void {
    if (!this.signals) this.apply({ type: 'text', text: block });
  }

  toolUse(tool: string, id: string): void {
    if (!this.signals) this.apply({ type: 'tool_use', id, tool });
  }

  toolResult(id: string): void {
    if (!this.signals) this.apply({ type: 'tool_result', id });
  }

  private apply(s: ClaudeLiveSignal): void {
    switch (s.type) {
      case 'message':
        this.partial = '';
        this.before = this.done;
        this.waiting.clear();
        this.state = 'ragiona';
        break;
      case 'retry':
        this.partial = '';
        if (s.retract) this.done = this.before;
        this.state = 'attende';
        break;
      case 'block':
        if (s.block === 'thinking') this.state = 'ragiona';
        else if (s.block === 'tool_use') {
          this.state = 'usa_strumento';
          this.tool = s.tool ?? '';
        } else {
          this.state = 'scrive';
          if (this.partial) this.partial += '\n';
        }
        break;
      case 'text_delta':
        this.state = 'scrive';
        this.partial += s.text;
        break;
      case 'text': {
        const { text, chars } = this.done;
        this.state = 'scrive';
        this.partial = '';
        this.done = { text: text ? `${text}\n${s.text}` : s.text, chars: chars + s.text.length };
        break;
      }
      case 'tool_use':
        this.waiting.set(s.id, s.tool);
        this.state = 'usa_strumento';
        this.tool = s.tool;
        break;
      case 'tool_result': {
        // torna a ragionare solo quando sono tornati tutti gli strumenti chiamati insieme
        this.waiting.delete(s.id);
        const still = [...this.waiting.values()].at(-1);
        this.state = still === undefined ? 'ragiona' : 'usa_strumento';
        this.tool = still ?? '';
      }
    }
    this.changed();
  }

  /** Messaggio finale (se qualcosa è cambiato): poi il flusso non pubblica più. */
  close(): void {
    if (this.closed) return;
    this.clear();
    this.send();
    this.closed = true;
  }

  private get full(): string {
    const { text } = this.done;
    return text && this.partial ? `${text}\n${this.partial}` : text + this.partial;
  }

  private changed(): void {
    if (this.closed || this.timer) return;
    const every = this.o.everyMs ?? RUN_LIVE_EVERY_MS;
    // mai più di un intervallo, anche se l'orologio del computer è stato spostato indietro
    const wait = this.lastAt === null ? 0 : Math.min(every, this.lastAt + every - Date.now());
    if (wait <= 0) {
      this.send();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      this.send();
    }, wait);
    this.timer.unref?.();
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private send(): void {
    try {
      const read = readLiveDelivery(this.full);
      let doing: string | null = null;
      if (this.state === 'usa_strumento') doing = toolDoing(this.tool);
      else if (this.phase === 'critique') doing = 'sta rileggendo la bozza con la rubrica';
      else if (this.phase === 'light') doing = 'sta riassumendo i materiali';
      else if (this.state === 'scrive') doing = read.doing;
      const body = {
        runId: this.o.runId,
        agentSlug: this.o.agentSlug,
        clientId: this.o.clientId,
        phase: this.phase,
        attempt: this.attempt,
        state: this.state,
        text: this.partial && read.open ? settled(read.text, !/\s$/.test(this.partial)) : read.text,
        doing,
        chars: this.done.chars + this.partial.length,
        artifact: read.artifact ?? this.kept,
      };
      const key = JSON.stringify(body);
      if (key === this.lastKey) return;
      this.lastKey = key;
      this.lastAt = Date.now();
      const out = this.o.publisher.publish(
        { ...body, at: (this.o.now?.() ?? new Date()).toISOString() },
        this.o.workspaceId,
      );
      if (out) out.catch(() => {});
    } catch {
      /* il racconto dal vivo non tocca mai la run */
    }
  }
}
