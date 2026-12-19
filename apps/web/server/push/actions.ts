import {
  type PushPreferences,
  PushPreferencesPatch,
  PushSubscriptionInput,
  PushTestRateLimitError,
} from '@hq/core';
import { z } from 'zod';
import { DataError } from '../../src/data/types.ts';
import type { Runtime } from '../runtime.ts';
import { toDataError } from '../util.ts';

/**
 * Azioni della persona sulle proprie notifiche (`POST /api/hq/push`): dati non fidati dal browser, validati con Zod;
 * tutto passa dalla SESSIONE della persona (RLS), tranne l'invio della notifica di prova ai suoi stessi dispositivi.
 * Nessuna risposta contiene chiavi: né la privata VAPID né le chiavi dei dispositivi.
 */
const Endpoint = PushSubscriptionInput.shape.endpoint;

export const PushAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status'), endpoint: Endpoint.optional() }).strict(),
  z.object({ action: z.literal('subscribe'), subscription: PushSubscriptionInput }).strict(),
  z.object({ action: z.literal('unsubscribe'), endpoint: Endpoint }).strict(),
  z.object({ action: z.literal('preferences'), patch: PushPreferencesPatch }).strict(),
  z.object({ action: z.literal('test') }).strict(),
]);

export interface PushStatus {
  /** Il server può spedire (chiavi VAPID presenti). */
  enabled: boolean;
  /** Chiave pubblica per `pushManager.subscribe`; null se le notifiche sono spente sul server. */
  publicKey: string | null;
  preferences: PushPreferences;
  /** Dispositivi iscritti di questa persona. */
  devices: number;
  /** Il dispositivo che chiede (se ha mandato il suo endpoint) è tra quelli iscritti. */
  thisDevice: boolean;
}

async function status(rt: Runtime, userId: string, endpoint?: string): Promise<PushStatus> {
  const repo = rt.push.repoFor(userId);
  const [prefs, mine] = await Promise.all([repo.getPreferences(), repo.listMine()]);
  return {
    enabled: rt.push.enabled,
    publicKey: rt.push.enabled ? rt.push.publicKey : null,
    preferences: prefs,
    devices: mine.length,
    thisDevice: endpoint ? mine.some((s) => s.endpoint === endpoint) : false,
  };
}

export async function pushAction(rt: Runtime, userId: string, raw: unknown): Promise<unknown> {
  const parsed = PushAction.safeParse(raw);
  if (!parsed.success) throw new DataError('invalid', 'richiesta non valida');
  const a = parsed.data;
  try {
    const repo = rt.push.repoFor(userId);
    switch (a.action) {
      case 'status':
        return await status(rt, userId, a.endpoint);
      case 'subscribe':
        if (!rt.push.enabled)
          throw new DataError(
            'blocked',
            'Le notifiche non sono attive su questo server (mancano le chiavi VAPID).',
          );
        await repo.register(a.subscription);
        return await status(rt, userId, a.subscription.endpoint);
      case 'unsubscribe':
        await repo.unsubscribe(a.endpoint);
        return await status(rt, userId, a.endpoint);
      case 'preferences':
        await repo.setPreferences(a.patch);
        return await status(rt, userId);
      case 'test': {
        if (!rt.push.notifier)
          throw new DataError('blocked', 'Le notifiche non sono attive su questo server.');
        let r: { sent: number };
        try {
          r = await rt.push.notifier.test(userId);
        } catch (e) {
          if (e instanceof PushTestRateLimitError) throw new DataError('conflict', e.message);
          throw e;
        }
        // solo "quante sono partite": distinguere gli errori (scaduta, rifiutata, irraggiungibile) servirebbe a sondare la rete
        return { sent: r.sent, ...(await status(rt, userId)) };
      }
    }
  } catch (e) {
    throw toDataError(e);
  }
}
