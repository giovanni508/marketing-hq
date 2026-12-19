/**
 * Punto d'ingresso del core per le Edge Function (Deno): solo ciò che serve al bot Telegram, senza `node:*`, `ajv`,
 * `croner` né il caricamento del catalogo dal disco. `supabase/functions/sync-shared.mjs` copia da qui in giù i file
 * che servono (e nient'altro) accanto alle funzioni.
 */

export { heroNameOf } from './catalog/agents.ts';
export * from './contracts/index.ts';
export * from './telegram/bot.ts';
export * from './telegram/bot-api.ts';
export { voiceExtension, voicePath } from './telegram/fakes.ts';
export * from './telegram/render.ts';
export * from './telegram/store-extras.ts';
export * from './telegram/webhook.ts';
