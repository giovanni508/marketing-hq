import type { JsonValue } from '../contracts/common.ts';
import type { ClaudeStreamEvent } from '../contracts/ports.ts';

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
}

export function newParseState(): StreamParseState {
  return { sawResult: false, text: [], assistantUsage: new Map() };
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

/**
 * Converte una riga di `claude -p --output-format stream-json --verbose` in zero o più eventi normalizzati.
 * Le righe non JSON (log del CLI) e i tipi sconosciuti (hook, rate limit, summary) si ignorano.
 */
export function parseStreamLine(line: string, state: StreamParseState): ClaudeStreamEvent[] {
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

  if (json.type === 'assistant' && isObj(json.message)) {
    const msg = json.message;
    const model = typeof msg.model === 'string' ? msg.model : 'unknown';
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (!isObj(block)) continue;
        if (block.type === 'text' && typeof block.text === 'string') {
          state.text.push(block.text);
          out.push({ type: 'text', text: block.text });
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
    out.push({
      type: 'result',
      text: resultText,
      isError:
        json.is_error === true || (typeof json.subtype === 'string' && json.subtype.startsWith('error')),
      durationMs: num(json.duration_ms) || num(json.duration_api_ms),
      costUsd: typeof json.total_cost_usd === 'number' ? json.total_cost_usd : null,
    });
    return out;
  }
  return out;
}
