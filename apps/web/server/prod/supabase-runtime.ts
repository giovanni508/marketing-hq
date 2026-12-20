import {
  AgentLauncher,
  ChatService,
  type Draft,
  type HqEvent,
  type HqStore,
  type Id,
  parseDriveFolderUrl,
  type Run,
} from '@hq/core';
import {
  assertNotServiceRoleKey,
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
    return new AgentLauncher({ store: this.userStore(userId), agents: this.manifests });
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

  chatFor(userId: string): ChatService {
    return new ChatService({ store: this.userStore(userId) });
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
    const jobs = this.userStore(input.userId).jobs;
    const dedupeKey = `drive_sync:ensure_structure:${input.clientId}`;
    const job =
      (await jobs.enqueue({
        workspaceId: input.workspaceId,
        kind: 'drive_sync',
        source: 'manual',
        clientId: input.clientId,
        payload: { action: 'ensure_structure', clientId: input.clientId },
        requiredCapabilities: ['google-drive'],
        dedupeKey,
        maxAttempts: 3,
      })) ?? (await jobs.findByDedupeKey(input.workspaceId, dedupeKey));
    if (!job) throw new DataError('offline', 'Non sono riuscito a mettere in coda la struttura Drive.');
    return { mode: 'queued', jobId: job.id };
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
