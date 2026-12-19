import {
  BotApiTelegram,
  type FetchLike,
  redactSecrets,
  TelegramApiError,
  type TelegramBot,
  type TelegramOffsetStore,
  TelegramPoller,
  TelegramUnauthorizedError,
} from '@hq/core';
import type { TestDb } from '@hq/db/pglite';

/**
 * Bot Telegram VERO sul computer di Giovanni (docs/guide/telegram-bot.md): stesso `TelegramBot` del telefono simulato,
 * ma gli update arrivano dal long polling (`getUpdates`) e le risposte escono verso `api.telegram.org`. Nessun
 * indirizzo pubblico. Il token arriva solo dall'ambiente (`TELEGRAM_BOT_TOKEN`): non finisce nel DB, nei log, nelle
 * risposte RPC né nel client.
 */

export interface RealTelegramOptions {
  /** `TELEGRAM_BOT_TOKEN`. Assente = il bot vero non parte e la pagina /telefono dice perché. */
  token: string | null;
  /** Togliere un webhook attivo all'avvio (`HQ_TELEGRAM_DELETE_WEBHOOK=1`); senza, si ferma con un messaggio chiaro. */
  deleteWebhook?: boolean;
  /** Solo per i test. */
  fetch?: FetchLike;
  pollTimeoutSeconds?: number;
  backoff?: { baseMs?: number; maxMs?: number };
  conflictGraceMs?: number;
}

export type RealTelegramState = 'connecting' | 'active' | 'problem';

export interface RealTelegramStatus {
  state: RealTelegramState;
  /** Username del bot da `getMe` (senza `@`), appena noto. */
  botUsername: string | null;
  /** Perché non funziona (già ripulito dai segreti), se `state = 'problem'`. */
  problem: string | null;
}

/** Variabili d'ambiente → opzioni. `null` = il bot vero non è richiesto. */
export function realTelegramFromEnv(env: Record<string, string | undefined>): RealTelegramOptions | null {
  if ((env.HQ_TELEGRAM ?? '').trim().toLowerCase() !== 'real') return null;
  const token = env.TELEGRAM_BOT_TOKEN?.trim() || null;
  const del = (env.HQ_TELEGRAM_DELETE_WEBHOOK ?? '').trim().toLowerCase();
  return { token, deleteWebhook: del === '1' || del === 'true' || del === 'yes' };
}

const OFFSET_KEY = 'telegram_offset';

export class RealTelegram {
  readonly api: BotApiTelegram | null;
  private poller: TelegramPoller | null = null;
  private stopped = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private s: RealTelegramStatus;

  private readonly o: RealTelegramOptions & {
    db: TestDb;
    /** Il bot è creato dopo (usa `api`): lo si passa quando c'è. */
    bot: () => TelegramBot;
    /** Dopo ogni update lavorato: svuota la coda in uscita e avvisa le schermate. */
    afterUpdate: () => Promise<void>;
    onChange: () => void;
    onLog: (line: string) => void;
  };

  constructor(
    options: RealTelegramOptions & {
      db: TestDb;
      bot: () => TelegramBot;
      afterUpdate: () => Promise<void>;
      onChange: () => void;
      onLog: (line: string) => void;
    },
  ) {
    this.o = options;
    const o = options;
    let api: BotApiTelegram | null = null;
    let problem: string | null = null;
    if (!o.token) {
      problem = 'Manca TELEGRAM_BOT_TOKEN: mettilo in apps/web/.env.local e riavvia l’anteprima.';
    } else {
      try {
        api = new BotApiTelegram({ token: o.token, ...(o.fetch ? { fetch: o.fetch } : {}) });
      } catch (e) {
        problem = (e as Error).message;
      }
    }
    this.api = api;
    this.s = { state: problem ? 'problem' : 'connecting', botUsername: null, problem };
  }

  get status(): RealTelegramStatus {
    return { ...this.s };
  }

  private set(next: Partial<RealTelegramStatus>): void {
    this.s = { ...this.s, ...next };
    this.o.onChange();
  }

  /** `getMe` (con nuovi tentativi se manca la rete), poi il ciclo di ricezione. Non lancia mai. */
  start(): void {
    if (!this.api || this.stopped) {
      if (this.s.problem) this.o.onLog(`telegram: bot vero non attivo: ${this.s.problem}`);
      return;
    }
    void this.connect(1000);
  }

  private async connect(delayMs: number): Promise<void> {
    const api = this.api;
    if (!api || this.stopped) return;
    try {
      const me = await api.getMe();
      if (this.stopped) return;
      api.botUsername = me.username;
      this.o.onLog(`telegram: bot vero collegato (@${me.username}), ricezione con long polling`);
      this.set({ state: 'active', botUsername: me.username, problem: null });
      this.beginPolling(me.id);
    } catch (e) {
      if (this.stopped) return;
      const message = redactSecrets(e instanceof Error ? e.message : String(e));
      if (e instanceof TelegramUnauthorizedError) {
        this.set({ state: 'problem', problem: message });
        this.o.onLog(`telegram: bot vero non attivo: ${message}`);
        return;
      }
      const retryable =
        e instanceof TelegramApiError ? e.code === 'network' || e.code === 'rate_limited' : true;
      if (!retryable) {
        this.set({ state: 'problem', problem: message });
        this.o.onLog(`telegram: bot vero non attivo: ${message}`);
        return;
      }
      this.set({ state: 'connecting', problem: message });
      this.o.onLog(`telegram: getMe non riuscito (${message}); riprovo tra ${Math.round(delayMs / 1000)} s`);
      this.connectTimer = setTimeout(() => void this.connect(Math.min(30_000, delayMs * 2)), delayMs);
      this.connectTimer.unref?.();
    }
  }

  /** L'offset è del bot (id da `getMe`): cambiando bot non si riparte da un offset che non è suo. */
  private offsetStore(botId: number): TelegramOffsetStore {
    const key = `${OFFSET_KEY}:${botId}`;
    const { pg } = this.o.db;
    return {
      load: async () => {
        const r = await pg.query<{ value: string }>('select value from hq_sim.state where key = $1', [key]);
        const n = Number(r.rows[0]?.value);
        return r.rows[0] && Number.isSafeInteger(n) ? n : null;
      },
      save: async (n) => {
        await pg.query(
          'insert into hq_sim.state (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value',
          [key, String(n)],
        );
      },
    };
  }

  private beginPolling(botId: number): void {
    const api = this.api;
    if (!api || this.poller || this.stopped) return;
    const poller = new TelegramPoller({
      source: api,
      offsets: this.offsetStore(botId),
      handle: async (raw) => {
        const outcome = await this.o.bot().handleUpdate(raw);
        await this.o.afterUpdate().catch((e) => this.o.onLog(`telegram: coda: ${errText(e)}`));
        return outcome;
      },
      deleteWebhook: this.o.deleteWebhook === true,
      ...(this.o.pollTimeoutSeconds !== undefined ? { pollTimeoutSeconds: this.o.pollTimeoutSeconds } : {}),
      ...(this.o.backoff ? { backoff: this.o.backoff } : {}),
      ...(this.o.conflictGraceMs !== undefined ? { conflictGraceMs: this.o.conflictGraceMs } : {}),
      onLog: (line) => this.o.onLog(line),
    });
    this.poller = poller;
    poller.start();
    // un 409 o un 401 fermano il ciclo: la pagina /telefono mostra il perché
    void poller.finished().then(() => {
      if (this.stopped) return;
      if (poller.state === 'conflict' || poller.state === 'unauthorized')
        this.set({ state: 'problem', problem: poller.lastError });
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    await this.poller?.stop();
  }
}

const errText = (e: unknown): string => redactSecrets(e instanceof Error ? e.message : String(e));
