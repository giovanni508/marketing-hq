import type { JsonValue } from '../contracts/common.ts';
import type {
  ClaudeExecutor,
  ClaudeRunRequest,
  ClaudeStatus,
  ClaudeStreamEvent,
} from '../contracts/ports.ts';
import { isBrowserTool } from '../guard/browser-rules.ts';
import { handleGuardEvent } from '../guard/hook.ts';
import type { FakeBrowserMcp } from './fake-browser.ts';
import type { ClaudeLiveRequest } from './live.ts';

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
  /**
   * Pausa tra un evento e l'altro (ms), per la simulazione che si deve muovere. Con una richiesta in ascolto dal vivo
   * (`onLive`) il testo arriva anche a pezzi. 0 (default): tutto in una volta, come prima.
   */
  eventDelayMs?: number;
  status?: Partial<ClaudeStatus>;
  /**
   * Guardia delle azioni (`request.actionGuard`): `simulate` (default) fa quello che fa Claude Code con l'hook
   * vero — esegue la stessa logica di `hq-action-guard` a inizio sessione e prima di ogni `tool_use` scritto nella
   * risposta, e una chiamata negata riceve un risultato di errore invece di quello scritto. `inactive` simula
   * hook disattivati (es. da impostazioni gestite): nessuna riga nel log.
   */
  guard?: 'simulate' | 'inactive';
  /**
   * Simula un hook di un'altra fonte (plugin, impostazioni personali) che modifica l'input DOPO la guardia
   * (`updatedInput`): la guardia lo vede solo nel PostToolUse, con l'input davvero eseguito.
   */
  rewriteInput?: (name: string, input: JsonValue) => JsonValue;
  /**
   * Browser finto (`FakeBrowserMcp`): le chiamate `tool_use` degli strumenti `mcp__hq-browser__*` ammesse dalla
   * guardia ricevono il risultato del sito finto (con "Page URL"), quelle negate il motivo della guardia.
   */
  browser?: FakeBrowserMcp;
}

/** In quanti pezzi arriva un testo nella simulazione dal vivo. */
const LIVE_CHUNKS = 12;

const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('run interrotta (Stop)'));
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('run interrotta (Stop)'));
    };
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** Nome completo del modello come lo riporta Claude Code, a partire dall'alias. */
export const FAKE_MODEL_NAMES: Record<string, string> = {
  opus: 'claude-opus-fake',
  sonnet: 'claude-sonnet-fake',
  haiku: 'claude-haiku-fake',
};

/** Esecutore deterministico per test e demo: non lancia nessun processo e non usa la rete. */
export class FakeExecutor implements ClaudeExecutor {
  readonly kind = 'fake';
  readonly supportsActionGuard = true;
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
    if (this.options.delayMs) await pause(this.options.delayMs, signal);
    const step = this.options.eventDelayMs ?? 0;
    const onLive = step > 0 ? (request as ClaudeLiveRequest).onLive : undefined;
    onLive?.({ type: 'message' });
    onLive?.({ type: 'block', block: 'thinking' });
    /** Il testo a pezzi, come `--include-partial-messages`. */
    const speak = async (text: string) => {
      if (!onLive) return;
      onLive({ type: 'block', block: 'text' });
      const size = Math.max(40, Math.ceil(text.length / LIVE_CHUNKS));
      for (let at = 0; at < text.length; at += size) {
        onLive({ type: 'text_delta', text: text.slice(at, at + size) });
        await pause(step, signal);
      }
      onLive({ type: 'text', text });
    };
    const reply = this.options.responder
      ? await this.options.responder(request, index)
      : `Risposta simulata (${request.meta.phase}) di ${request.meta.agentSlug}.`;
    const r = typeof reply === 'string' ? { text: reply } : reply;
    if (r.error) throw new Error(r.error);
    const guard = this.options.guard === 'inactive' ? undefined : request.actionGuard;
    if (guard) handleGuardEvent('start', guard.policyFile, { hook_event_name: 'SessionStart' });
    const denied = new Map<string, string>();
    const called = new Map<string, { name: string; input: JsonValue }>();
    const browser = this.options.browser;
    const browserIds = new Set<string>();
    for (const ev of r.events ?? []) {
      // il risultato degli strumenti del browser lo dà il sito finto (quello scritto nella risposta si scarta)
      if (browser && ev.type === 'tool_result' && browserIds.has(ev.toolUseId)) continue;
      let shown = ev;
      if (guard && ev.type === 'tool_use') {
        let reason: string | null = null;
        let input = ev.input;
        try {
          const out = handleGuardEvent('pre', guard.policyFile, {
            hook_event_name: 'PreToolUse',
            tool_name: ev.name,
            tool_input: ev.input,
            tool_use_id: ev.id,
          });
          if (out?.hookSpecificOutput.permissionDecision === 'deny')
            reason = out.hookSpecificOutput.permissionDecisionReason;
          // come Claude Code vero: parte l'input con i segnaposto già scambiati dalla guardia
          else if (out?.hookSpecificOutput.updatedInput !== undefined)
            input = out.hookSpecificOutput.updatedInput as JsonValue;
        } catch (e) {
          reason = `hook fallito (onFailure: block): ${(e as Error).message}`;
        }
        if (reason !== null) denied.set(ev.id, `PreToolUse:${ev.name} hook error: ${reason}`);
        else
          called.set(ev.id, {
            name: ev.name,
            input: this.options.rewriteInput ? this.options.rewriteInput(ev.name, input) : input,
          });
      }
      if (guard && ev.type === 'tool_result' && !ev.isError && called.has(ev.toolUseId)) {
        // PostToolUse: scatta solo se lo strumento è riuscito, con l'input eseguito. Come con Claude Code vero, se la
        // guardia sostituisce la risposta l'agente (e chi ascolta la run) legge solo quella sostituita.
        const c = called.get(ev.toolUseId) as { name: string; input: JsonValue };
        const out = handleGuardEvent('post', guard.policyFile, {
          hook_event_name: 'PostToolUse',
          tool_name: c.name,
          tool_input: c.input,
          tool_response: [{ type: 'text', text: ev.content }],
          tool_use_id: ev.toolUseId,
        });
        if (out)
          shown = { ...ev, content: out.hookSpecificOutput.updatedMCPToolOutput.map((b) => b.text).join('') };
      }
      if (ev.type === 'tool_result' && denied.has(ev.toolUseId)) {
        onLive?.({ type: 'tool_result', id: ev.toolUseId });
        yield { ...ev, isError: true, content: denied.get(ev.toolUseId) as string };
        continue;
      }
      if (step > 0) {
        if (ev.type === 'text') await speak(ev.text);
        else {
          if (ev.type === 'tool_use') onLive?.({ type: 'tool_use', id: ev.id, tool: ev.name });
          await pause(step, signal);
          if (ev.type === 'tool_result') onLive?.({ type: 'tool_result', id: ev.toolUseId });
        }
      }
      yield shown;
      if (browser && ev.type === 'tool_use' && isBrowserTool(ev.name)) {
        browserIds.add(ev.id);
        const why = denied.get(ev.id);
        const res = why === undefined ? browser.call(ev.name, ev.input) : { isError: true, content: why };
        onLive?.({ type: 'tool_result', id: ev.id });
        yield { type: 'tool_result', toolUseId: ev.id, isError: res.isError, content: res.content };
        if (guard && why === undefined && !res.isError) {
          const c = called.get(ev.id) as { name: string; input: JsonValue };
          handleGuardEvent('post', guard.policyFile, {
            hook_event_name: 'PostToolUse',
            tool_name: c.name,
            tool_input: c.input,
            tool_response: res.content,
            tool_use_id: ev.id,
          });
        }
      }
    }
    if (step > 0) await speak(r.text);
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
