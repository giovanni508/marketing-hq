import {
  buildClaudeArgs,
  type ClaudeExecutor,
  type ClaudeRunRequest,
  type ClaudeStatus,
  type ClaudeStreamEvent,
  FakeExecutor,
  type FakeResponder,
} from '@hq/core';

/** Registra ogni richiesta e inoltra all'esecutore vero (o finto). */
export class RecordingExecutor implements ClaudeExecutor {
  readonly requests: ClaudeRunRequest[] = [];
  private readonly inner: ClaudeExecutor;
  private readonly onRequest: ((req: ClaudeRunRequest) => void) | undefined;
  constructor(inner: ClaudeExecutor, onRequest?: (req: ClaudeRunRequest) => void) {
    this.inner = inner;
    this.onRequest = onRequest;
  }
  get kind(): string {
    return this.inner.kind;
  }
  get supportsActionGuard(): boolean | undefined {
    return this.inner.supportsActionGuard;
  }
  status(): Promise<ClaudeStatus> {
    return this.inner.status();
  }
  run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    this.requests.push(request);
    this.onRequest?.(request);
    return this.inner.run(request, signal);
  }
}

const SHORT = new Set(['--append-system-prompt', '--settings']);

/**
 * Il comando `claude` che il LocalCliExecutor lancerebbe per questa richiesta (il prompt passa da stdin).
 * I valori lunghi (prompt di sistema, impostazioni con la guardia) sono accorciati per la lettura.
 */
export function describeCommand(request: ClaudeRunRequest, command = 'claude'): string {
  const args = buildClaudeArgs(request, {}, null);
  const shown: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    shown.push(a);
    if (SHORT.has(a) && i + 1 < args.length) {
      const v = args[++i] as string;
      shown.push(JSON.stringify(v.length > 70 ? `${v.slice(0, 70)}… (${v.length} caratteri)` : v));
    } else if (a === '--allowedTools' || a === '--disallowedTools') {
      // un elenco lungo arriva diviso in più valori dopo lo stesso flag (fino al flag successivo)
      const values: string[] = [];
      while (i + 1 < args.length && !(args[i + 1] as string).startsWith('-'))
        values.push(args[++i] as string);
      const v = values.join(',').split(',');
      shown.push(v.length > 6 ? `${v.slice(0, 6).join(',')},… (${v.length} strumenti)` : v.join(','));
    }
  }
  return `${command} ${shown.join(' ')}  < prompt (${request.prompt.length} caratteri da stdin)`;
}

/**
 * Esecutore per `--dry-run`: non lancia nessun processo e non consuma nulla. Risponde con le risposte
 * simulate (così il Runner percorre tutto il suo ciclo) e stampa il comando che il Claude Code locale riceverebbe.
 */
export class DryRunExecutor implements ClaudeExecutor {
  readonly kind = 'dry-run';
  readonly supportsActionGuard = true;
  readonly commands: string[] = [];
  private readonly fake: FakeExecutor;
  private readonly print: (line: string) => void;
  constructor(responder: FakeResponder, print: (line: string) => void = () => {}) {
    this.print = print;
    this.fake = new FakeExecutor({ responder });
  }
  status(): Promise<ClaudeStatus> {
    return this.fake.status();
  }
  run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const line = describeCommand(request);
    this.commands.push(line);
    this.print(
      `  [dry-run] (${request.meta.agentSlug}/${request.meta.phase}, modello ${request.model}) ${line}`,
    );
    return this.fake.run(request, signal);
  }
}
