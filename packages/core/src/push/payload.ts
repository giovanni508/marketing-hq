import type { Id } from '../contracts/common.ts';
import { safePushPath } from './paths.ts';
import type { PushKind, PushPayload } from './types.ts';

/** Argomento di una notifica: più fine del tipo scelto dalla persona (una domanda e un problema sono entrambi "alert"). */
export type PushTopic =
  'draft' | 'question' | 'alert' | 'order_done' | 'order_failed' | 'mention' | 'job_expired';

export const KIND_OF_TOPIC: Record<PushTopic, PushKind> = {
  draft: 'draft',
  question: 'alert',
  alert: 'alert',
  order_done: 'order',
  order_failed: 'order',
  mention: 'mention',
  // come "problema segnalato": chi ha spento gli avvisi dei problemi non riceve nemmeno questo
  job_expired: 'alert',
};

const ONE: Record<PushTopic, string> = {
  draft: 'Bozza da decidere',
  question: 'Domanda di un agente',
  alert: 'Problema segnalato da un agente',
  order_done: 'Ordine a Zeno finito',
  order_failed: 'Ordine a Zeno non riuscito',
  mention: 'Ti hanno menzionato in chat',
  job_expired: 'Un lavoro non è partito: nessun computer idoneo acceso',
};

const MANY: Record<PushTopic, (n: number) => string> = {
  draft: (n) => `${n} bozze da decidere`,
  question: (n) => `${n} domande degli agenti`,
  alert: (n) => `${n} problemi segnalati dagli agenti`,
  order_done: (n) => `${n} ordini a Zeno finiti`,
  order_failed: (n) => `${n} ordini a Zeno non riusciti`,
  mention: (n) => `${n} menzioni in chat`,
  job_expired: (n) => `${n} lavori non partiti: nessun computer idoneo acceso`,
};

/** Titolo uguale per tutte le notifiche: la lista dei messaggi sul telefono non dice altro. */
export const PUSH_TITLE = 'HQ Lab';
/** Nome mostrato quando l'avviso non riguarda un cliente (canale della squadra, piano di workspace). */
export const PUSH_NO_CLIENT = 'Squadra';

/** Il nome del cliente è l'unico testo "libero" che esce: senza controlli e invisibili, corto. */
const cleanClient = (name: string | null): string => {
  const s = (name ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: tolgo proprio i caratteri di controllo
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s ? (s.length > 60 ? `${s.slice(0, 59)}…` : s) : PUSH_NO_CLIENT;
};

export interface PushPayloadInput {
  topic: PushTopic;
  clientId: Id | null;
  clientName: string | null;
  /** Quanti avvisi sono raggruppati (default 1). */
  count?: number;
  /** Dove portare con un solo avviso: bozza, canale della chat, run. Con più avvisi si va alla pagina dell'elenco. */
  target?: { draftId?: Id; channel?: string; runId?: Id };
}

const LIST_PAGE: Record<PushTopic, string> = {
  draft: '/approvazioni',
  question: '/chat',
  alert: '/chat',
  order_done: '/live',
  order_failed: '/live',
  mention: '/chat',
  job_expired: '/chat',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANNEL = /^(squadra|cliente:[0-9a-f-]{36})$/i;

function urlOf(i: PushPayloadInput): string {
  const n = i.count ?? 1;
  const t = i.target;
  if (n === 1 && t) {
    if (i.topic === 'draft' && t.draftId && UUID.test(t.draftId))
      return safePushPath(`/approvazioni?bozza=${t.draftId}`);
    if ((i.topic === 'order_done' || i.topic === 'order_failed') && t.runId && UUID.test(t.runId))
      return safePushPath(`/live/${t.runId}`);
    if (
      ['question', 'alert', 'mention', 'job_expired'].includes(i.topic) &&
      t.channel &&
      CHANNEL.test(t.channel)
    )
      return safePushPath(`/chat?canale=${encodeURIComponent(t.channel)}`);
  }
  return LIST_PAGE[i.topic];
}

/** Compone la notifica: titolo generico, "tipo · cliente" e un percorso interno. Mai testo di bozze o messaggi. */
export function buildPushPayload(i: PushPayloadInput): PushPayload {
  const n = Math.max(1, Math.floor(i.count ?? 1));
  const what = n === 1 ? ONE[i.topic] : MANY[i.topic](n);
  return {
    title: PUSH_TITLE,
    body: `${what} · ${cleanClient(i.clientName)}`,
    url: urlOf({ ...i, count: n }),
    tag: `hq:${i.topic}:${i.clientId ?? 'ws'}`,
    kind: KIND_OF_TOPIC[i.topic],
  };
}

/** Notifica di prova (pulsante "Prova" delle impostazioni): dice solo che il canale funziona. */
export function buildTestPushPayload(): PushPayload {
  return {
    title: PUSH_TITLE,
    body: 'Notifica di prova · le notifiche funzionano su questo dispositivo',
    url: '/team',
    tag: 'hq:test',
    kind: 'test',
  };
}
