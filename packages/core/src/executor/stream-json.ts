import type { JsonValue } from '../contracts/common.ts';
import type { ClaudeStreamEvent } from '../contracts/ports.ts';
import { type ClaudeLimit, claudeLimitText, claudeLimitUntil } from './limit.ts';
import { CLAUDE_REFUSAL_TEXT, type ClaudeLiveSignal } from './live.ts';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Stato del parser di una singola esecuzione. */
export interface StreamParseState {
  /** True quando l'esecuzione ha già emesso `usage` dal riepilogo finale (evita i doppioni). */
  sawResult: boolean;
  text: string[];
  /** Uso per modello visto nei messaggi dell'assistente (usato solo se il riepilogo finale manca). */
  assistantUsage: Map<string, { inputTokens: number; outputTokens: number }>;
  /** `stop_reason` dell'ultima risposta del filo principale (serve a riconoscere un rifiuto). */
  stopReason: string | null;
  /** L'ultimo avviso di Claude Code: il limite è finito. Da solo non basta: con il credito extra la risposta arriva. */
  limit: { resetsAt: number | null; allModels: boolean } | null;
}

export function newParseState(): StreamParseState {
  return { sawResult: false, text: [], assistantUsage: new Map(), stopReason: null, limit: null };
}

/** Il limite di un modello solo (es. `seven_day_opus`): gli altri modelli rispondono ancora. */
const ONE_MODEL = /^seven_day_\w+$/;
/** La frase con cui Claude Code chiude quando il limite è finito («You've hit your session limit · resets 3:45pm»). */
const LIMIT_TEXT = /\bhit your [\w ]{0,30}limit\b|\busage limit reached\b/i;

function limitOf(state: StreamParseState, text: string, now: Date): ClaudeLimit | null {
  if (!state.limit && !LIMIT_TEXT.test(text)) return null;
  return {
    until: claudeLimitUntil(state.limit?.resetsAt ?? null, now).toISOString(),
    allModels: state.limit?.allModels ?? true,
  };
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (isObj(c) && typeof c.text === 'string' ? c.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function sumInput(u: Obj): number {
  return num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
}

/** Una riga `stream_event` del filo principale: solo il tipo di blocco e il testo scritto. */
function liveSignal(event: Obj): ClaudeLiveSignal | null {
  if (event.type === 'message_start') return { type: 'message' };
  if (event.type === 'content_block_start' && isObj(event.content_block)) {
    const block = event.content_block;
    if (block.type === 'thinking' || block.type === 'redacted_thinking')
      return { type: 'block', block: 'thinking' };
    if (block.type === 'text') return { type: 'block', block: 'text' };
    if (block.type === 'tool_use' || block.type === 'server_tool_use')
      return { type: 'block', block: 'tool_use', tool: typeof block.name === 'string' ? block.name : '' };
    return null;
  }
  // mai `thinking_delta` né `input_json_delta` (gli input degli strumenti)
  if (event.type === 'content_block_delta' && isObj(event.delta) && event.delta.type === 'text_delta')
    return typeof event.delta.text === 'string' ? { type: 'text_delta', text: event.delta.text } : null;
  return null;
}

/**
 * Converte una riga di `claude -p --output-format stream-json --verbose` in zero o più eventi normalizzati.
 * Le righe non JSON (log del CLI) e i tipi sconosciuti (hook, summary) si ignorano.
 */
export function parseStreamLine(
  line: string,
  state: StreamParseState,
  onLive?: (signal: ClaudeLiveSignal) => void,
  now: Date = new Date(),
): ClaudeStreamEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return [];
  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!isObj(json)) return [];
  const out: ClaudeStreamEvent[] = [];
  const main = typeof json.parent_tool_use_id !== 'string';

  if (json.type === 'stream_event' && main && isObj(json.event)) {
    const e = json.event;
    if (e.type === 'message_start') state.stopReason = null;
    if (e.type === 'message_delta' && isObj(e.delta) && typeof e.delta.stop_reason === 'string')
      state.stopReason = e.delta.stop_reason;
    const signal = liveSignal(e);
    if (signal) onLive?.(signal);
    return out;
  }
  if (json.type === 'rate_limit_event' && isObj(json.rate_limit_info)) {
    const info = json.rate_limit_info;
    state.limit =
      info.status === 'rejected'
        ? {
            resetsAt: num(info.resetsAt) || null,
            allModels: !(typeof info.rateLimitType === 'string' && ONE_MODEL.test(info.rateLimitType)),
          }
        : null;
    return out;
  }
  // `scope: "local"` riguarda un sotto-agente: la risposta principale non cambia
  if (json.type === 'system' && main && json.scope !== 'local') {
    if (json.subtype === 'api_retry') {
      onLive?.({ type: 'retry' });
    } else if (json.subtype === 'model_refusal_fallback') {
      // rifiutata, ma la riscrive un altro modello: non è (ancora) un rifiuto della run
      state.stopReason = null;
      onLive?.({ type: 'retry', retract: true });
    } else if (json.subtype === 'model_refusal_no_fallback') {
      state.stopReason = 'refusal';
    }
    return out;
  }

  if (json.type === 'assistant' && isObj(json.message)) {
    const msg = json.message;
    if (main && typeof msg.stop_reason === 'string') state.stopReason = msg.stop_reason;
    const model = typeof msg.model === 'string' ? msg.model : 'unknown';
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!isObj(block)) continue;
        if (block.type === 'text' && typeof block.text === 'string') {
          state.text.push(block.text);
          out.push({ type: 'text', text: block.text });
          if (main) onLive?.({ type: 'text', text: block.text });
        } else if (
          block.type === 'tool_use' &&
          typeof block.id === 'string' &&
          typeof block.name === 'string'
        ) {
          out.push({
            type: 'tool_use',
            id: block.id,
            name: block.name,
            input: (block.input ?? null) as JsonValue,
          });
          if (main) onLive?.({ type: 'tool_use', id: block.id, tool: block.name });
        }
      }
    }
    if (isObj(msg.usage)) {
      const prev = state.assistantUsage.get(model) ?? { inputTokens: 0, outputTokens: 0 };
      // Ogni messaggio riporta il proprio uso: si somma (il riepilogo finale, se c'è, ha la precedenza).
      state.assistantUsage.set(model, {
        inputTokens: prev.inputTokens + sumInput(msg.usage),
        outputTokens: prev.outputTokens + num(msg.usage.output_tokens),
      });
    }
    return out;
  }

  if (json.type === 'user' && isObj(json.message) && Array.isArray(json.message.content)) {
    for (const block of json.message.content) {
      if (isObj(block) && block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        out.push({
          type: 'tool_result',
          toolUseId: block.tool_use_id,
          isError: block.is_error === true,
          content: toolResultText(block.content),
        });
        if (main) onLive?.({ type: 'tool_result', id: block.tool_use_id });
      }
    }
    return out;
  }

  if (json.type === 'result') {
    state.sawResult = true;
    if (isObj(json.modelUsage) && Object.keys(json.modelUsage).length > 0) {
      for (const [model, u] of Object.entries(json.modelUsage)) {
        if (!isObj(u)) continue;
        out.push({
          type: 'usage',
          model,
          inputTokens: num(u.inputTokens) + num(u.cacheCreationInputTokens) + num(u.cacheReadInputTokens),
          outputTokens: num(u.outputTokens),
        });
      }
    } else {
      for (const [model, u] of state.assistantUsage) {
        out.push({ type: 'usage', model, inputTokens: u.inputTokens, outputTokens: u.outputTokens });
      }
    }
    const resultText = typeof json.result === 'string' ? json.result : state.text.join('\n');
    const failed =
      json.is_error === true || (typeof json.subtype === 'string' && json.subtype.startsWith('error'));
    // Il riepilogo può portare un altro motivo di stop (messo dal programma) anche se l'ultima risposta è un rifiuto:
    // conta solo quando dichiara una risposta riuscita.
    const refused =
      json.stop_reason === 'refusal' ||
      (state.stopReason === 'refusal' && (failed || typeof json.stop_reason !== 'string'));
    const limit = failed && !refused ? limitOf(state, resultText, now) : null;
    out.push({
      type: 'result',
      text: refused ? CLAUDE_REFUSAL_TEXT : limit ? claudeLimitText(limit, now) : resultText,
      isError: refused || failed,
      durationMs: num(json.duration_ms) || num(json.duration_api_ms),
      costUsd: typeof json.total_cost_usd === 'number' ? json.total_cost_usd : null,
      ...(limit ? { limit } : {}),
    });
    return out;
  }
  return out;
}
