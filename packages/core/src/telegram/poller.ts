import { TELEGRAM_ALLOWED_UPDATES, TelegramApiError } from '../contracts/telegram.ts';
import { TelegramConflictError, TelegramUnauthorizedError } from './bot-api.ts';
import { redactSecrets } from './render.ts';

/**
 * Ricezione degli update con il long polling (`getUpdates`): niente indirizzo pubblico né server a pagamento. Senza
 * `node:*`. Ogni update passa a `handle` (`TelegramBot.handleUpdate`: lo stesso percorso del telefono simulato e del
 * webhook), l'offset si salva dopo ogni gruppo per non rilavorare update dopo un riavvio.
 */

/** Dove si ricorda il prossimo `offset` (nel DB simulato: `hq_sim.state`). */
export interface TelegramOffsetStore {
  load(): Promise<number | null>;
  save(nextOffset: number): Promise<void>;
}

/** La parte della Bot API che serve al poller (`BotApiTelegram` la implementa). */
export interface UpdatesSource {
  getUpdates(input: {
    offset?: number;
    timeoutSeconds?: number;
    limit?: number;
    allowedUpdates?: readonly string[];
    signal?: AbortSignal;
  }): Promise<unknown[]>;
  deleteWebhook(options?: { dropPendingUpdates?: boolean }): Promise<void>;
}

export type PollerState = 'idle' | 'running' | 'stopped' | 'conflict' | 'unauthorized';

export interface TelegramPollerOptions {
  source: UpdatesSource;
  handle: (update: unknown) => Promise<{ status: string }>;
  offsets: TelegramOffsetStore;
  /** Attesa lato Telegram di ogni `getUpdates` (default 25 s, ammesso 1–50). */
  pollTimeoutSeconds?: number;
  /** Se c'è un webhook attivo lo toglie (una volta). Senza, l'avvio si ferma con un messaggio chiaro. */
  deleteWebhook?: boolean;
  /** Attesa tra i tentativi dopo un errore: raddoppia da `baseMs` fino a `maxMs` (default 1 s → 30 s). */
  backoff?: { baseMs?: number; maxMs?: number };
  /** Quanto aspettare un altro `getUpdates` che sta finendo (riavvio veloce) prima di arrendersi (default 40 s). */
  conflictGraceMs?: number;
  /** Quante volte lo stesso update può fallire prima di essere saltato (default 3). */
  maxAttemptsPerUpdate?: number;
  /** Solo per i test. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** Righe di log senza dati personali né segreti. */
  onLog?: (line: string) => void;
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

export class TelegramPoller {
  private readonly o: TelegramPollerOptions;
  private ctl: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private _state: PollerState = 'idle';
  private _lastError: string | null = null;
  private nextOffset: number | undefined;
  private webhookCleared = false;
  private savedOffset: number | undefined;

  constructor(options: TelegramPollerOptions) {
    this.o = options;
  }

  get state(): PollerState {
    return this._state;
  }

  /** Ultimo problema, già ripulito dai segreti (per mostrarlo all'utente). */
  get lastError(): string | null {
    return this._lastError;
  }

  /** Avvia il ciclo (un solo ciclo per istanza: una seconda chiamata non fa nulla). */
  start(): void {
    if (this.loop) return;
    this.ctl = new AbortController();
    this._state = 'running';
    this.loop = this.run(this.ctl.signal).finally(() => {
      if (this._state === 'running') this._state = 'stopped';
    });
  }

  /** Ferma il ciclo: annulla l'attesa in corso e aspetta che l'update in lavorazione finisca. */
  async stop(): Promise<void> {
    this.ctl?.abort();
    await this.loop;
    this.loop = null;
    this.ctl = null;
    if (this._state === 'running') this._state = 'stopped';
  }

  /** Si risolve quando il ciclo è finito (stop, 401 o 409 non risolvibile). */
  finished(): Promise<void> {
    return this.loop ?? Promise.resolve();
  }

  private log(line: string): void {
    this.o.onLog?.(redactSecrets(line));
  }

  private async run(signal: AbortSignal): Promise<void> {
    const sleep = this.o.sleep ?? defaultSleep;
    const now = this.o.now ?? Date.now;
    const base = this.o.backoff?.baseMs ?? 1000;
    const max = this.o.backoff?.maxMs ?? 30_000;
    const grace = this.o.conflictGraceMs ?? 40_000;
    const maxAttempts = this.o.maxAttemptsPerUpdate ?? 3;
    const timeout = Math.max(1, Math.min(50, this.o.pollTimeoutSeconds ?? 25));
    let failures = 0;
    let conflictSince: number | null = null;
    const attempts = new Map<number, number>();

    try {
      const saved = await this.o.offsets.load();
      if (saved !== null && Number.isSafeInteger(saved) && saved >= 0) {
        this.nextOffset = saved;
        this.savedOffset = saved;
      }
    } catch (e) {
      this.log(`telegram: offset non leggibile, riparto da zero (${errText(e)})`);
    }

    while (!signal.aborted) {
      let batch: unknown[];
      try {
        batch = await this.o.source.getUpdates({
          ...(this.nextOffset !== undefined ? { offset: this.nextOffset } : {}),
          timeoutSeconds: timeout,
          allowedUpdates: TELEGRAM_ALLOWED_UPDATES,
          signal,
        });
        failures = 0;
        conflictSince = null;
        this._lastError = null;
      } catch (e) {
        if (signal.aborted) break;
        if (e instanceof TelegramUnauthorizedError) {
          this.fatal('unauthorized', e.message);
          return;
        }
        if (e instanceof TelegramConflictError) {
          if (e.webhook) {
            if (this.o.deleteWebhook && !this.webhookCleared) {
              this.webhookCleared = true;
              this.log('telegram: c’è un webhook attivo, lo tolgo (HQ_TELEGRAM_DELETE_WEBHOOK)');
              try {
                await this.o.source.deleteWebhook({ dropPendingUpdates: false });
                continue;
              } catch (d) {
                this.fatal('conflict', `Non riesco a togliere il webhook: ${errText(d)}`);
                return;
              }
            }
            this.fatal(
              'conflict',
              'Il bot ha un webhook attivo e il long polling non può funzionare. Per toglierlo imposta HQ_TELEGRAM_DELETE_WEBHOOK=1 e riavvia (oppure usa il webhook e non questo programma).',
            );
            return;
          }
          // un altro getUpdates: spesso è il processo di prima che sta finendo (riavvio): si aspetta un po'
          conflictSince ??= now();
          if (now() - conflictSince > grace) {
            this.fatal(
              'conflict',
              'Un altro programma sta già ricevendo i messaggi di questo bot (un altro computer, o un altro avvio dell’anteprima). Chiudilo, oppure usa un altro bot.',
            );
            return;
          }
          this._lastError = e.message;
          this.log('telegram: un altro getUpdates è ancora aperto, riprovo tra poco');
          await sleep(Math.min(5000, Math.max(1000, base)), signal);
          continue;
        }
        failures += 1;
        this._lastError = redactSecrets(errText(e));
        const wait =
          e instanceof TelegramApiError && e.code === 'rate_limited' && e.retryAfterSeconds
            ? e.retryAfterSeconds * 1000
            : Math.min(max, base * 2 ** (failures - 1));
        this.log(
          `telegram: getUpdates non riuscito (${this._lastError}); riprovo tra ${Math.round(wait / 1000)} s`,
        );
        await sleep(wait, signal);
        continue;
      }

      let blocked = false;
      for (const raw of batch) {
        const id = (raw as { update_id?: unknown } | null)?.update_id;
        if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0) continue;
        let outcome: { status: string };
        try {
          outcome = await this.o.handle(raw);
        } catch (e) {
          outcome = { status: 'error' };
          this.log(`telegram: update ${id}: ${errText(e)}`);
        }
        if (outcome.status === 'error') {
          const n = (attempts.get(id) ?? 0) + 1;
          attempts.set(id, n);
          if (n < maxAttempts) {
            // come il 5xx del webhook: l'update non si conferma, lo si rivede al prossimo giro (il bot l'ha "dimenticato")
            blocked = true;
            break;
          }
          this.log(`telegram: update ${id} saltato dopo ${n} tentativi falliti`);
          attempts.delete(id);
        }
        this.nextOffset = id + 1;
      }
      await this.saveOffset();
      if (blocked) {
        failures += 1;
        await sleep(Math.min(max, base * 2 ** (failures - 1)), signal);
      }
    }
  }

  private async saveOffset(): Promise<void> {
    if (this.nextOffset === undefined || this.nextOffset === this.savedOffset) return;
    try {
      await this.o.offsets.save(this.nextOffset);
      this.savedOffset = this.nextOffset;
    } catch (e) {
      this.log(`telegram: offset non salvato (${errText(e)})`);
    }
  }

  private fatal(state: 'conflict' | 'unauthorized', message: string): void {
    this._state = state;
    this._lastError = redactSecrets(message);
    this.log(`telegram: ricezione ferma: ${this._lastError}`);
  }
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
