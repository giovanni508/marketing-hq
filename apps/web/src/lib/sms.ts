import { type Draft, smsSendOf } from '@hq/core/browser';

/**
 * SMS che una bozza invierà dopo l'ok (decisione 534): segmenti di tutte le chiamate `send-a-new-message` del suo
 * payload `mcp`; null se non ne invia.
 */
export function draftSms(draft: Pick<Draft, 'payload'>): { segments: number } | null {
  const mcp = (draft.payload as { mcp?: unknown } | null)?.mcp;
  let segments = 0;
  for (const call of Array.isArray(mcp) ? mcp : [mcp]) {
    if (!call || typeof call !== 'object') continue;
    segments += smsSendOf({ input: call as Record<string, never> })?.segments ?? 0;
  }
  return segments > 0 ? { segments } : null;
}
