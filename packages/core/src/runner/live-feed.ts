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
 */
export class LiveFeed {
  private readonly o: LiveFeedOptions;
  private phase: ModelPhase = 'draft';
  private attempt = 1;
  private state: RunLiveState = 'ragiona';
  private full = '';
  private chars = 0;
  private streamed = false;
  private tool: string | null = null;
  /** Ultimo file visto: resta mostrato anche mentre il revisore rilegge. */
  private artifact: RunLiveArtifact | null = null;
  private lastKey = '';
  private lastAt: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(options: LiveFeedOptions) {
    this.o = options;
  }

  startPhase(phase: ModelPhase, attempt: number): void {
    this.remember();
    this.phase = phase;
    this.attempt = attempt;
    this.state = 'ragiona';
    this.full = '';
    this.chars = 0;
    this.streamed = false;
    this.tool = null;
    this.changed();
  }

  signal(s: ClaudeLiveSignal): void {
    if (s.type === 'retry') this.state = 'attende';
    else if (s.type === 'text_delta') {
      this.streamed = true;
      this.write(s.text);
    } else if (s.block === 'thinking') this.state = 'ragiona';
    else if (s.block === 'tool_use') {
      this.state = 'usa_strumento';
      this.tool = s.tool ?? '';
    } else {
      this.state = 'scrive';
      this.tool = null;
      if (this.full) this.full += '\n';
    }
    this.changed();
  }

  /** Un blocco di testo intero: conta solo se i pezzi non sono già arrivati (esecutore senza testo parziale). */
  text(block: string): void {
    if (this.streamed) return;
    if (this.full) this.full += '\n';
    this.write(block);
    this.changed();
  }

  toolUse(name: string): void {
    this.state = 'usa_strumento';
    this.tool = name;
    this.changed();
  }

  toolResult(): void {
    this.state = 'ragiona';
    this.tool = null;
    this.changed();
  }

  /** Messaggio finale (se qualcosa è cambiato): poi il flusso non pubblica più. */
  close(): void {
    if (this.closed) return;
    this.clear();
    this.send();
    this.closed = true;
  }

  private write(text: string): void {
    this.state = 'scrive';
    this.tool = null;
    this.full += text;
    this.chars += text.length;
  }

  private remember(): void {
    if (this.full) this.artifact = readLiveDelivery(this.full).artifact ?? this.artifact;
  }

  private changed(): void {
    if (this.closed || this.timer) return;
    const every = this.o.everyMs ?? RUN_LIVE_EVERY_MS;
    const wait = this.lastAt === null ? 0 : this.lastAt + every - Date.now();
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
      this.artifact = read.artifact ?? this.artifact;
      let doing = read.doing;
      if (this.state === 'usa_strumento') doing = toolDoing(this.tool ?? '');
      else if (this.phase === 'critique') doing = 'sta rileggendo la bozza con la rubrica';
      else if (this.phase === 'light') doing = 'sta riassumendo i materiali';
      const body = {
        runId: this.o.runId,
        agentSlug: this.o.agentSlug,
        clientId: this.o.clientId,
        phase: this.phase,
        attempt: this.attempt,
        state: this.state,
        text: read.text,
        doing,
        chars: this.chars,
        artifact: this.artifact,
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
