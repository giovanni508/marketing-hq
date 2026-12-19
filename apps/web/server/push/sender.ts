import {
  isAllowedPushEndpoint,
  type PushPayload,
  type PushSender,
  type PushSendResult,
  type PushSubscriptionRecord,
} from '@hq/core';
import webpush from 'web-push';
import type { VapidKeys } from './vapid.ts';

/** Quel che serve della libreria `web-push` (iniettabile nei test: nessuna rete). */
export interface WebPushLib {
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: {
      vapidDetails: { subject: string; publicKey: string; privateKey: string };
      TTL: number;
      urgency: 'very-low' | 'low' | 'normal' | 'high';
      timeout: number;
    },
  ): Promise<unknown>;
}

/** Quanto resta in coda al servizio push se il telefono è spento: dopo, l'avviso non serve più. */
export const PUSH_TTL_SECONDS = 60 * 60;

/**
 * Invio con `web-push` (MPL-2.0, gratis: i servizi push dei browser non costano). Il contenuto è cifrato dalla libreria con
 * le chiavi del browser. Un errore non riporta mai endpoint, chiavi o risposta del servizio: solo il codice HTTP.
 */
export class WebPushSender implements PushSender {
  private readonly vapid: VapidKeys;
  private readonly lib: WebPushLib;

  constructor(vapid: VapidKeys, lib: WebPushLib = webpush as unknown as WebPushLib) {
    this.vapid = vapid;
    this.lib = lib;
  }

  async send(
    sub: Pick<PushSubscriptionRecord, 'endpoint' | 'p256dh' | 'auth'>,
    payload: PushPayload,
  ): Promise<PushSendResult> {
    // difesa in più (l'endpoint è già vincolato in Zod e nel DB): un indirizzo che non sia un servizio push noto non si
    // contatta mai, e l'iscrizione si considera scaduta (si cancella)
    if (!isAllowedPushEndpoint(sub.endpoint)) return { ok: false, gone: true };
    // solo i campi della notifica, nient'altro: anche se il chiamante passasse un oggetto più ricco
    const body = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url,
      tag: payload.tag,
      kind: payload.kind,
    });
    try {
      await this.lib.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        {
          vapidDetails: {
            subject: this.vapid.subject,
            publicKey: this.vapid.publicKey,
            privateKey: this.vapid.privateKey,
          },
          TTL: PUSH_TTL_SECONDS,
          urgency: 'normal',
          timeout: 10_000,
        },
      );
      return { ok: true };
    } catch (e) {
      const status = (e as { statusCode?: unknown }).statusCode;
      const code = typeof status === 'number' ? status : undefined;
      return { ok: false, gone: code === 404 || code === 410, ...(code ? { status: code } : {}) };
    }
  }
}
