import { BotApiTelegram, TelegramBot } from '@hq/core';
import { createClient } from '@supabase/supabase-js';
import { SupabaseGateway } from './hq/db/supabase-gateway.ts';
import { createTelegramBotStore } from './hq/db/telegram.ts';
import { personActionsNotWired } from './person-actions.ts';
import { SupabaseVoiceAudioStore } from './storage-audio.ts';

/**
 * Il bot dentro la Edge Function: stesso `TelegramBot` del core, ruolo di servizio per le RPC del bot, Bot API vera.
 * Tutti i segreti vengono da `supabase secrets set …` (mai dal repository):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (le mette Supabase)
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME, HQ_APP_URL
 * Il ruolo di servizio si usa solo qui, mai in `apps/web` né nel client.
 */
let cached: TelegramBot | null = null;

function need(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`manca il segreto ${name}`);
  return v;
}

export function getBot(): TelegramBot {
  if (cached) return cached;
  const client = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const bot = new TelegramBot({
    store: createTelegramBotStore(new SupabaseGateway(client as never)),
    api: new BotApiTelegram({ token: need('TELEGRAM_BOT_TOKEN'), botUsername: need('TELEGRAM_BOT_USERNAME') }),
    audio: new SupabaseVoiceAudioStore(client.storage as never),
    actions: personActionsNotWired,
    appUrl: Deno.env.get('HQ_APP_URL') ?? null,
    // le righe passano già da redactSecrets nel bot; qui solo il log della funzione
    onLog: (line) => console.log(`[telegram] ${line}`),
  });
  cached = bot;
  return bot;
}

/** Il lavoro che non deve far aspettare la risposta continua dopo averla mandata (Supabase: `EdgeRuntime.waitUntil`). */
export function afterResponse(work: Promise<unknown>): void {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  rt?.waitUntil(work);
}
