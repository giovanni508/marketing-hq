import {
  FakeTelegramApi,
  MemoryVoiceAudioStore,
  type TelegramApi,
  TelegramBot,
  type TelegramPersonActions,
  type TelegramRepository,
  UpdateFactory,
} from '@hq/core';
import { createTelegramBotStore, createTelegramRepository, type TelegramBotStoreWithExtras } from '@hq/db';
import { PgGateway, type TestDb } from '@hq/db/pglite';
import type { Hub } from '../hub.ts';
import { RealTelegram, type RealTelegramOptions, type RealTelegramStatus } from './real.ts';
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
  /**
   * Bot vero (long polling, `HQ_TELEGRAM=real`): il trasporto è la Bot API e il telefono simulato non c'è. Senza,
   * tutto in memoria come prima.
   */
  real?: RealTelegramOptions;
  /** Ogni quanto svuotare la coda in uscita (default 1 s; false = a mano, per i test). */
  drainMs?: number | false;
  /** Ogni quanto lanciare `telegram_sweep` (default 60 s; false = a mano). */
  sweepMs?: number | false;
  onLog?: (line: string) => void;
}

export interface TelegramServer {
  /** Il trasporto: `FakeTelegramApi` in simulazione, `BotApiTelegram` con il bot vero. */
  readonly api: TelegramApi;
  readonly audio: MemoryVoiceAudioStore;
  readonly botStore: TelegramBotStoreWithExtras;
  readonly bot: TelegramBot;
  /** Il telefono simulato; null con il bot vero (si scrive da Telegram). */
  readonly phone: SimPhone | null;
  /** Con il bot vero: stato della connessione (mai il token). */
  readonly real: { status(): RealTelegramStatus } | null;
  /** Username del bot (null se il bot vero non è ancora collegato). */
  readonly botUsername: string | null;
  /** Lato delle persone: la loro sessione (RLS). */
  repoFor(userId: string): TelegramRepository;
  /** Un giro di coda (le risposte ai tocchi per prime); avvisa le schermate se è partito qualcosa. */
  drain(): Promise<void>;
  sweep(): Promise<void>;
  /** Ferma ricezione e timer, aspettando l'update in lavorazione. */
  stop(): Promise<void>;
  /** Avvisa le schermate che qualcosa è cambiato. */
  changed(): void;
  close(): void;
}

export function createTelegramServer(o: TelegramServerOptions): TelegramServer {
  const log = (line: string) => o.onLog?.(line);
  const audio = new MemoryVoiceAudioStore();
  const service = new PgGateway(o.db, null);
  const botStore = createTelegramBotStore(service);
  const changed = () => o.hub.topics('*', 'telegram');
  // finto: telefono simulato; vero: la Bot API (se il token manca o non ha il formato giusto resta un finto inerte,
  // che non viene mai usato perché la coda non si svuota finché il bot vero non è attivo)
  const fake = new FakeTelegramApi({ botUsername: o.botUsername ?? 'HqLabSimBot' });
  const realLink: RealTelegram | null = o.real
    ? new RealTelegram({
        ...o.real,
        db: o.db,
        bot: () => bot,
        afterUpdate: async () => {
          await server.drain();
        },
        onChange: changed,
        onLog: log,
      })
    : null;
  const api: TelegramApi = realLink ? (realLink.api ?? fake) : fake;
  const bot: TelegramBot = new TelegramBot({
    store: botStore,
    api,
    audio,
    actions: o.actions,
    appUrl: o.appUrl ?? null,
    ...(o.onLog ? { onLog: o.onLog } : {}),
  });
  const phone = realLink
    ? null
    : new SimPhone({
        api: fake,
        updates: new UpdateFactory({ messageIds: (chat) => fake.allocateMessageId(chat) }),
        bot,
        gateway: service,
      });
  const ready = (): boolean => !realLink || realLink.status.state === 'active';

  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => undefined);
    return next;
  };
  const timers: ReturnType<typeof setInterval>[] = [];
  const server: TelegramServer = {
    api,
    audio,
    botStore,
    bot,
    phone,
    real: realLink ? { status: () => realLink.status } : null,
    get botUsername() {
      return realLink ? realLink.status.botUsername : fake.botUsername;
    },
    repoFor: (userId) => createTelegramRepository(new PgGateway(o.db, userId)),
    drain: () =>
      serial(async () => {
        if (!ready()) return;
        const r = await bot.drainOutbox({ limit: 20 });
        if (r.sent + r.edited + r.answered + r.dropped + r.failed > 0) changed();
      }),
    sweep: () =>
      serial(async () => {
        // la pulizia e le scadenze sono del DB: girano anche se il bot non è (ancora) collegato a Telegram
        const r = await bot.sweep();
        if (r.expiredProposals + r.finishedStatus + r.recoveredLaunches > 0) changed();
      }),
    changed,
    async stop() {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
      await realLink?.stop();
      await chain.catch(() => undefined);
    },
    close() {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
      void realLink?.stop();
    },
  };
  const guarded = (fn: () => Promise<void>) => () =>
    void fn().catch((e) => log(`telegram: ${e instanceof Error ? e.message : String(e)}`));
  if (o.drainMs !== false) timers.push(setInterval(guarded(server.drain), o.drainMs ?? 1000));
  if (o.sweepMs !== false) timers.push(setInterval(guarded(server.sweep), o.sweepMs ?? 60_000));
  for (const t of timers) t.unref?.();
  realLink?.start();
  return server;
}
