import {
  AgentLauncher,
  ChatNarrator,
  ChatService,
  type Draft,
  type EventBus,
  type HqEvent,
  type HqStore,
  type Id,
  type PersonRepliesRepository,
  parseDriveFolderUrl,
  type Run,
} from '@hq/core';
import {
  assertNotServiceRoleKey,
  createPersonRepliesRepository,
  type Gateway,
  HqStoreError,
  type SupabaseClientLike,
  SupabaseDataStore,
  SupabaseGateway,
} from '@hq/db/supabase';
import { DataError } from '../../src/data/types.ts';
import type { DriveRoot, DriveStructureResult, ServiceRuntime } from '../service-runtime.ts';
import type { ProdConfig } from './config.ts';
import { packagedManifests } from './manifests.ts';

export interface SupabaseRuntimeInit {
  config: ProdConfig;
  /** Client PostgREST con il JWT della persona (chiave pubblica + `Authorization`): valgono le RLS. */
  client: SupabaseClientLike;
  /** Token di accesso della persona (per l'invio sul canale Realtime); null = nessuna sessione. */
  accessToken: string | null;
  fetch?: typeof fetch;
  manifests?: ServiceRuntime['manifests'];
}

/**
 * `ServiceRuntime` di UNA richiesta su Vercel (docs/PRODUZIONE.md §1, decisioni 213-215): tutto COME LA PERSONA, con la
 * chiave pubblica e il suo JWT. Niente service role, niente agenti, niente Claude, niente disco: il lavoro lungo va in
 * coda e lo prende un computer (`claim_job`). Non importa PGlite, `runtime.ts`, il Drive su disco né il telefono finto.
 */
export class SupabaseServiceRuntime implements ServiceRuntime {
  readonly simulated = false;
  /** Né il bot né la dettatura girano su Vercel (§11). */
  readonly telegram = undefined;
  readonly dictation = undefined;
  readonly manifests: ServiceRuntime['manifests'];
  private readonly init: SupabaseRuntimeInit;
  private readonly stores = new Map<string, HqStore>();
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(init: SupabaseRuntimeInit) {
    // la service role bypassa le RLS: se per errore è la chiave del client, qui non si parte
    assertNotServiceRoleKey(init.config.anonKey);
    this.init = init;
    this.manifests = init.manifests ?? packagedManifests();
  }

  /** Bucket `hq-import` con il token della persona (le policy di Storage decidono): elenca e cancella i file di un import. */
  readonly importBucket: NonNullable<ServiceRuntime['importBucket']> = {
    clear: async (ws, importId) => {
      const token = this.init.accessToken;
      if (!token) return 0;
      const f = this.init.fetch ?? fetch;
      const base = `${this.init.config.url}/storage/v1`;
      const headers = {
        'content-type': 'application/json',
        apikey: this.init.config.anonKey,
        authorization: `Bearer ${token}`,
      };
      const prefix = `${ws}/${importId}`;
      let removed = 0;
      // fino a 2000 file per import (tetto del DB): a pagine di 1000
      for (let page = 0; page < 3; page++) {
        const list = await f(`${base}/object/list/hq-import`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
        });
        if (!list.ok) throw new Error(`elenco dei file caricati non riuscito (${list.status})`);
        const names = ((await list.json()) as Array<{ name?: unknown }>)
          .map((o) => o.name)
          .filter((n): n is string => typeof n === 'string' && n.length > 0);
        if (names.length === 0) break;
        const del = await f(`${base}/object/hq-import`, {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ prefixes: names.map((n) => `${prefix}/${n}`) }),
        });
        if (!del.ok) throw new Error(`cancellazione dei file caricati non riuscita (${del.status})`);
        removed += names.length;
      }
      return removed;
    },
  };

  userStore(userId: string): HqStore {
    let s = this.stores.get(userId);
    if (!s) {
      s = new SupabaseDataStore(this.init.client, userId);
      this.stores.set(userId, s);
    }
    return s;
  }

  gateway(userId: string): Gateway {
    return new SupabaseGateway(this.init.client, userId);
  }

  launcher(userId: string): Pick<AgentLauncher, 'launch' | 'orderToFury'> {
    // la riga «è in coda» parte anche dai lanci fatti da qui (decisione 504), a nome del sistema e con le RLS di chi lancia
    const store = this.userStore(userId);
    const narrator = new ChatNarrator({ chat: this.chatFor(userId), store, agents: this.manifests });
    return new AgentLauncher({ store, agents: this.manifests, narrator });
  }

  /** Dopo una scrittura ci pensa Postgres (`postgres_changes`): da qui nessun avviso. */
  readonly notify = {
    topics(): void {},
    topicsFor(): void {},
  };

  /** Evento del bus nato su Vercel → canale privato `hq:<workspace>` (REST di Realtime) con il JWT della persona. */
  async publish(event: HqEvent): Promise<void> {
    const token = this.init.accessToken;
    if (!token) return;
    const f = this.init.fetch ?? fetch;
    try {
      const res = await f(`${this.init.config.url}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: this.init.config.anonKey,
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messages: [{ topic: `hq:${event.workspaceId}`, event: 'hq-event', payload: event, private: true }],
        }),
      });
      if (!res.ok) console.warn(`[hq] evento non trasmesso (${res.status})`);
    } catch (e) {
      // l'evento serve solo a ricaricare: mai a bloccare la scrittura già fatta
      console.warn('[hq] evento non trasmesso:', (e as Error).message);
    }
  }

  /**
   * Chat della persona. Il messaggio pubblicato diventa l'evento `chat.message_posted` sul canale privato dell'agenzia
   * (`publish`): è l'avviso con cui il computer di una persona accesa fa rispondere gli agenti (decisioni 382-389).
   * Il bus qui è solo l'uscita: su Vercel nessuno ascolta, e l'avviso non è fonte di verità (il computer rilegge il DB).
   */
  personRepliesFor(userId: string): PersonRepliesRepository {
    return createPersonRepliesRepository(this.gateway(userId));
  }

  chatFor(userId: string): ChatService {
    const bus: EventBus = {
      publish: (event) => this.publish(event),
      subscribe: () => () => {},
      subscribeAll: () => () => {},
    };
    return new ChatService({ store: this.userStore(userId), bus });
  }

  async resolveDriveRoot(raw: string): Promise<DriveRoot> {
    const id = parseDriveFolderUrl(raw);
    if (!id || !/^https:\/\//.test(raw) || raw.length > 500)
      throw new DataError(
        'invalid',
        'Il link non sembra quello di una cartella Drive: deve iniziare con https:// e contenere "/folders/" e l’id.',
      );
    return { id, url: raw };
  }

  /** Le sottocartelle le crea un computer con Drive: job `drive_sync` (decisione 227), senza doppioni per cliente. */
  async driveStructure(input: {
    workspaceId: Id;
    clientId: Id;
    rootFolderId: string;
    userId: Id;
  }): Promise<DriveStructureResult> {
    // solo con la RPC (decisione 313): il payload nasce dal DB (cliente e radice già agganciata), non da chi chiama,
    // e la policy della coda non lascia più inserire un `drive_sync` a mano
    const jobId = await this.gateway(input.userId).rpc(
      'enqueue_drive_sync',
      { p_client_id: input.clientId },
      'scalar',
    );
    if (typeof jobId !== 'string')
      throw new DataError('offline', 'Non sono riuscito a mettere in coda la struttura Drive.');
    return { mode: 'queued', jobId };
  }

  /** Nessun agente gira qui: fermare una run è annullare il suo job, il computer lo vede con `heartbeat_jobs`. */
  async stopRun(run: Run, userId: Id): Promise<boolean> {
    if (!run.jobId) return false;
    try {
      await this.userStore(userId).jobs.cancel(run.jobId);
      return true;
    } catch (e) {
      // job già concluso: la run non è più in mano a nessuno
      if (e instanceof HqStoreError && e.code === '55000') return false;
      throw e;
    }
  }

  hasHandler(): boolean {
    return false;
  }

  async executeDraft(): Promise<Draft> {
    throw new DataError('blocked', 'Le azioni approvate le esegue un computer della squadra, non il server.');
  }

  serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });
    return next;
  }
}
