import { handleTelegramOutbox } from '@hq/core';
import { getBot } from '../_shared/bot.ts';

/**
 * Svuota `telegram_outbox` e lancia `telegram_sweep`. Chiamata da pg_cron + pg_net ogni minuto (e, volendo, da un
 * Database Webhook su `telegram_outbox`) con `Authorization: Bearer <TELEGRAM_OUTBOX_SECRET>`:
 *   supabase functions deploy telegram-outbox --no-verify-jwt
 */
Deno.serve((req) =>
  handleTelegramOutbox(req, {
    secret: Deno.env.get('TELEGRAM_OUTBOX_SECRET'),
    bot: {
      drainOutbox: (options) => getBot().drainOutbox(options),
      sweep: () => getBot().sweep(),
    },
    onLog: (line) => console.log(`[telegram-outbox] ${line}`),
  }),
);
