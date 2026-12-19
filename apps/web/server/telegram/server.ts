import {
  FakeTelegramApi,
  MemoryVoiceAudioStore,
  TelegramBot,
  type TelegramPersonActions,
  type TelegramRepository,
  UpdateFactory,
} from '@hq/core';
import { createTelegramBotStore, createTelegramRepository, type TelegramBotStoreWithExtras } from '@hq/db';
import { PgGateway, type TestDb } from '@hq/db/pglite';
import type { Hub } from '../hub.ts';
import { SimPhone } from './sim-phone.ts';

/**
 * Il "server fidato" della Fase 1 (docs/TELEGRAM.md §2 e §9): riceve gli Update dal telefono simulato, usa il ruolo di
 * servizio del DB simulato (mai esposto al browser) e fa agire il bot COME la persona collegata passando da
 * `TelegramPersonActions` (qui `BackendService`: stessi controlli dell'app). Trasporto Telegram finto in memoria:
 * nessun token, nessuna rete.
 */
export interface TelegramServerOptions {
  db: TestDb;
  hub: Hub;
  actions: TelegramPersonActions;
  /** `HQ_APP_URL`: per "Apri in Live" (in locale è `http://localhost:…`: il bot lo scrive come riga di testo). */
  appUrl?: string | null;
  botUsername?: string;
  /** Ogni quanto svuotare la coda in uscita (default 1 s; false = a mano, per i test). */
  drainMs?: number | false;
  /** Ogni quanto lanciare `telegram_sweep` (default 60 s; false = a mano). */
  sweepMs?: number | false;
  onLog?: (line: string) => void;
}

export interface TelegramServer {
  readonly api: FakeTelegramApi;
  readonly audio: MemoryVoiceAudioStore;
  readonly botStore: TelegramBotStoreWithExtras;
  readonly bot: TelegramBot;
  readonly phone: SimPhone;
  readonly botUsername: string;
  /** Lato delle persone: la loro sessione (RLS). */
  repoFor(userId: string): TelegramRepository;
  /** Un giro di coda (le risposte ai tocchi per prime); avvisa le schermate se è partito qualcosa. */
  drain(): Promise<void>;
  sweep(): Promise<void>;
  /** Avvisa le schermate che qualcosa è cambiato. */
  changed(): void;
  close(): void;
}

export function createTelegramServer(o: TelegramServerOptions): TelegramServer {
  const api = new FakeTelegramApi({ botUsername: o.botUsername ?? 'HqLabSimBot' });
  const audio = new MemoryVoiceAudioStore();
  const updates = new UpdateFactory({ messageIds: (chat) => api.allocateMessageId(chat) });
  const service = new PgGateway(o.db, null);
  const botStore = createTelegramBotStore(service);
  const bot = new TelegramBot({
    store: botStore,
    api,
    audio,
    actions: o.actions,
    appUrl: o.appUrl ?? null,
    ...(o.onLog ? { onLog: o.onLog } : {}),
  });
  const phone = new SimPhone({ api, updates, bot, gateway: service });
  const changed = () => o.hub.topics('*', 'telegram');

  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };
  const server: TelegramServer = {
    api,
    audio,
    botStore,
    bot,
    phone,
    botUsername: api.botUsername,
    repoFor: (userId) => createTelegramRepository(new PgGateway(o.db, userId)),
    drain: () =>
      serial(async () => {
        const r = await bot.drainOutbox({ limit: 20 });
        if (r.sent + r.edited + r.answered + r.dropped + r.failed > 0) changed();
      }),
    sweep: () =>
      serial(async () => {
        const r = await bot.sweep();
        if (r.expiredProposals + r.finishedStatus + r.recoveredLaunches > 0) changed();
      }),
    changed,
    close() {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
    },
  };
  const timers: ReturnType<typeof setInterval>[] = [];
  const guarded = (fn: () => Promise<void>) => () =>
    void fn().catch((e) => o.onLog?.(`telegram: ${e instanceof Error ? e.message : String(e)}`));
  if (o.drainMs !== false) timers.push(setInterval(guarded(server.drain), o.drainMs ?? 1000));
  if (o.sweepMs !== false) timers.push(setInterval(guarded(server.sweep), o.sweepMs ?? 60_000));
  for (const t of timers) t.unref?.();
  return server;
}
