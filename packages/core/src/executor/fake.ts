import type {
  ClaudeExecutor,
  ClaudeRunRequest,
  ClaudeStatus,
  ClaudeStreamEvent,
} from '../contracts/ports.ts';

/** Risposta di una chiamata al FakeExecutor: testo, oppure testo e consumi. */
export type FakeReply =
  | string
  | {
      text: string;
      inputTokens?: number;
      outputTokens?: number;
      costUsd?: number;
      durationMs?: number;
      /** Eventi extra emessi prima del risultato (tool_use e simili). */
      events?: ClaudeStreamEvent[];
      /** Solleva questo errore invece di rispondere. */
      error?: string;
    };

export type FakeResponder = (request: ClaudeRunRequest, callIndex: number) => FakeReply | Promise<FakeReply>;

export interface FakeExecutorOptions {
  /** Funzione che decide la risposta; di default risponde con un testo segnaposto. */
  responder?: FakeResponder;
  /** Ritardo simulato per chiamata (ms), utile per provare lo Stop. */
  delayMs?: number;
  status?: Partial<ClaudeStatus>;
}

/** Nome completo del modello come lo riporta Claude Code, a partire dall'alias. */
export const FAKE_MODEL_NAMES: Record<string, string> = {
  opus: 'claude-opus-fake',
  sonnet: 'claude-sonnet-fake',
  haiku: 'claude-haiku-fake',
};

/** Esecutore deterministico per test e demo: non lancia nessun processo e non usa la rete. */
export class FakeExecutor implements ClaudeExecutor {
  readonly kind = 'fake';
  /** Tutte le richieste ricevute, in ordine. */
  readonly calls: ClaudeRunRequest[] = [];
  private readonly options: FakeExecutorOptions;

  constructor(options: FakeExecutorOptions | FakeResponder = {}) {
    this.options = typeof options === 'function' ? { responder: options } : options;
  }

  async status(): Promise<ClaudeStatus> {
    return {
      installed: true,
      loggedIn: true,
      version: 'fake',
      mcpServers: [],
      ...this.options.status,
    };
  }

  async *run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const index = this.calls.length;
    this.calls.push(request);
    if (signal?.aborted) throw new Error('run interrotta (Stop)');
    if (this.options.delayMs) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, this.options.delayMs);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            reject(new Error('run interrotta (Stop)'));
          },
          { once: true },
        );
      });
    }
    const reply = this.options.responder
      ? await this.options.responder(request, index)
      : `Risposta simulata (${request.meta.phase}) di ${request.meta.agentSlug}.`;
    const r = typeof reply === 'string' ? { text: reply } : reply;
    if (r.error) throw new Error(r.error);
    for (const ev of r.events ?? []) yield ev;
    yield { type: 'text', text: r.text };
    yield {
      type: 'usage',
      model: FAKE_MODEL_NAMES[request.model] ?? String(request.model),
      inputTokens: r.inputTokens ?? Math.ceil((request.prompt.length + request.systemPrompt.length) / 4),
      outputTokens: r.outputTokens ?? Math.ceil(r.text.length / 4),
    };
    yield {
      type: 'result',
      text: r.text,
      isError: false,
      durationMs: r.durationMs ?? 5,
      costUsd: r.costUsd ?? 0,
    };
  }
}
