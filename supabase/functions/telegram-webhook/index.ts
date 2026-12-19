import { handleTelegramWebhook } from '@hq/core';
import { afterResponse, getBot } from '../_shared/bot.ts';

/**
 * Webhook di Telegram (docs/TELEGRAM.md §2 e §9). Deploy senza JWT di Supabase (Telegram non ne manda uno):
 *   supabase functions deploy telegram-webhook --no-verify-jwt
 * L'autenticazione è l'header `X-Telegram-Bot-Api-Secret-Token`, confrontato a tempo costante con
 * `TELEGRAM_WEBHOOK_SECRET`. Il bot si costruisce (e il DB si tocca) solo dopo che il segreto è stato verificato.
 * Esito `error` del bot = risposta 5xx, così Telegram rimanda l'update (decisione 162).
 */
Deno.serve((req) =>
  handleTelegramWebhook(req, {
    secret: Deno.env.get('TELEGRAM_WEBHOOK_SECRET'),
    bot: { handleUpdate: (update) => getBot().handleUpdate(update) },
    afterUpdate: () => getBot().drainOutbox({ limit: 20 }),
    afterResponse,
    onLog: (line) => console.log(`[telegram-webhook] ${line}`),
  }),
);
