/**
 * Indirizzi di consegna ammessi: solo i servizi push noti dei browser, solo https sulla porta 443, nessun IP, nessun
 * utente nell'indirizzo. Il server fa una POST verso l'endpoint a ogni notifica: un indirizzo qualsiasi permetterebbe
 * di farlo contattare servizi interni (SSRF). La stessa regola è nel check SQL di `push_subscriptions`
 * (`supabase/migrations/20261219002500_notifiche_push.sql`): se cambi una, cambia l'altra.
 *   - Chrome/Edge/Opera/Brave: fcm.googleapis.com
 *   - Firefox: updates.push.services.mozilla.com
 *   - Safari / app dalla Home di iOS: *.push.apple.com
 *   - Edge su Windows (WNS): *.notify.windows.com
 */
export const PUSH_ENDPOINT_PATTERN =
  /^https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+push\.apple\.com|(?:[a-z0-9-]+\.)+notify\.windows\.com)(?::443)?\/[^\s\\]*$/;

export const isAllowedPushEndpoint = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 2048 && PUSH_ENDPOINT_PATTERN.test(s);
