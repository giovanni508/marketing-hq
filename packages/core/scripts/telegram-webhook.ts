/**
 * Registra, legge o toglie il webhook di produzione del bot. Si lancia a mano, una volta, dopo il deploy delle Edge
 * Function. Il token e il segreto si leggono SOLO dall'ambiente e non vengono mai stampati. Non scriverli sulla riga di
 * comando (resterebbero nella cronologia della shell): mettili in un file FUORI dal repository (`TELEGRAM_BOT_TOKEN=…`,
 * `TELEGRAM_WEBHOOK_SECRET=…`) e passalo a Node:
 *
 *   node --env-file=<file fuori dal repo> packages/core/scripts/telegram-webhook.ts set https://<progetto>.supabase.co/functions/v1/telegram-webhook
 *   node --env-file=<file fuori dal repo> packages/core/scripts/telegram-webhook.ts info
 *   node --env-file=<file fuori dal repo> packages/core/scripts/telegram-webhook.ts delete
 *
 * `set` scarta gli aggiornamenti accumulati solo se nell'ambiente c'è `TELEGRAM_DROP_PENDING=1` (di default li tiene:
 * i messaggi arrivati mentre il bot era spento non si perdono).
 *
 * Con `set` il bot smette di ricevere con il long polling dell'anteprima (un bot ha o il webhook o il polling).
 */
import { BotApiTelegram } from '../src/telegram/bot-api.ts';

const [command, url] = process.argv.slice(2);
const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
if (!token) {
  console.error('Manca TELEGRAM_BOT_TOKEN nell’ambiente.');
  process.exit(1);
}

try {
  const api = await BotApiTelegram.connect({ token });
  if (command === 'set') {
    const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
    if (!url || !secret)
      throw new Error(
        'Uso: set <indirizzo https della funzione> (con TELEGRAM_WEBHOOK_SECRET nell’ambiente)',
      );
    await api.setWebhook({
      url,
      secretToken: secret,
      dropPendingUpdates: process.env.TELEGRAM_DROP_PENDING?.trim() === '1',
    });
    console.log(`Webhook registrato per @${api.botUsername}.`);
  } else if (command === 'delete') {
    await api.deleteWebhook({ dropPendingUpdates: false });
    console.log(`Webhook tolto per @${api.botUsername}: ora si può usare il long polling.`);
  } else if (command === 'info') {
    const info = await api.getWebhookInfo();
    console.log(
      `@${api.botUsername}: webhook ${info.active ? 'attivo' : 'non attivo'}, ${info.pendingUpdates} update in attesa`,
    );
    if (info.lastErrorMessage) console.log(`Ultimo errore: ${info.lastErrorMessage}`);
  } else {
    throw new Error('Comandi: set <url> | delete | info');
  }
} catch (e) {
  // `BotApiTelegram` ripulisce già i messaggi dal token
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
