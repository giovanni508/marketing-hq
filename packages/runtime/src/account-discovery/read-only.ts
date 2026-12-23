import {
  type ActionGuardPolicy,
  type ClaudeExecutor,
  type ClaudeRunRequest,
  type ClaudeStreamEvent,
  createActionGuard,
  type GuardLogEntry,
  guardStarted,
  mcpServerVariants,
  mcpToolName,
  readGuardLog,
  redactAccountText,
} from '@hq/core';

/** Nomi completi degli strumenti per il server reale e le sue varianti. */
export function namesFor(serverName: string, tools: readonly string[]): string[] {
  const out = new Set<string>();
  for (const server of mcpServerVariants(serverName))
    for (const t of tools) {
      const n = mcpToolName(server, t);
      if (n) out.add(n);
    }
  return [...out];
}

export interface ReadOnlyRun {
  executor: ClaudeExecutor;
  policy: ActionGuardPolicy;
  request: Omit<ClaudeRunRequest, 'actionGuard' | 'cwd' | 'meta'>;
  timeoutMs: number;
  tmpDir?: string;
  onEvent?: (event: ClaudeStreamEvent) => void;
}

/** `error`: la ricerca non vale, con il motivo. `blocked`: chiamate negate dalla guardia. */
export type ReadOnlyOutcome =
  { text: string; error?: undefined; blocked: number } | { error: string; blocked?: number };

/**
 * Una chiamata a Claude Code in sola lettura, con la guardia delle azioni. Si fallisce chiusi: guardia non partita o una
 * scrittura nel suo registro scartano tutto. Un annullamento di chi chiama si propaga come errore.
 */
export async function runReadOnly(o: ReadOnlyRun, signal: AbortSignal): Promise<ReadOnlyOutcome> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, o.timeoutMs);
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  let guard: Awaited<ReturnType<typeof createActionGuard>> | null = null;
  try {
    guard = await createActionGuard(o.policy, o.tmpDir);
    const request: ClaudeRunRequest = {
      ...o.request,
      actionGuard: { policyFile: guard.policyFile, logFile: guard.logFile },
      cwd: guard.dir,
      meta: { runId: crypto.randomUUID(), agentSlug: 'alfred', phase: 'light' },
    };
    let finalText = '';
    const texts: string[] = [];
    let isError = false;
    let limitText: string | null = null;
    try {
      for await (const ev of o.executor.run(request, controller.signal)) {
        o.onEvent?.(ev);
        if (ev.type === 'text') texts.push(ev.text);
        else if (ev.type === 'result') {
          finalText = ev.text;
          isError = ev.isError;
          if (ev.limit) limitText = ev.text;
        }
      }
    } catch (e) {
      if (signal.aborted) throw e;
      return {
        error: timedOut
          ? 'La ricerca ha impiegato troppo tempo.'
          : redactAccountText(`Claude Code non ha risposto: ${(e as Error).message}`).slice(0, 160),
      };
    }
    const log = readGuardLog(guard.logFile);
    if (!guardStarted(log))
      return { error: 'La guardia di sola lettura non risulta attiva: ricerca scartata.' };
    // fail closed: una scrittura autorizzata non può esistere (la regola non ne ha), ma se il log la mostra si scarta tutto
    if (
      log.some(
        (e: GuardLogEntry) => e.event === 'pre_tool_use' && e.decision === 'allow' && e.kind === 'write',
      )
    )
      return { error: 'La ricerca ha tentato una scrittura: scartata.' };
    const blocked = log.filter((e) => e.event === 'pre_tool_use' && e.decision === 'deny').length;
    if (isError) return { error: limitText ?? 'Claude Code ha chiuso con un errore.', blocked };
    return { text: finalText || texts.join('\n'), blocked };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    await guard?.cleanup().catch(() => {
      /* cartella temporanea: pulizia best effort */
    });
  }
}
