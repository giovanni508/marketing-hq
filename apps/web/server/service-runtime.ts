import type {
  AgentLauncher,
  ChatService,
  Draft,
  HqEvent,
  HqStore,
  Id,
  LoadedAgent,
  PersonRepliesRepository,
  Run,
} from '@hq/core';
import type { Gateway } from '@hq/db/supabase';
import type { Topic } from '../src/data/source.ts';
import type { Session } from '../src/data/types.ts';
import type { DictationRuntime } from './dictation.ts';
import type { TelegramServer } from './telegram/server.ts';

/**
 * Ciò che `BackendService` chiede al suo ambiente (docs/PRODUZIONE.md, decisione 215). Due implementazioni:
 * il runtime simulato (`runtime.ts`: PGlite, worker in processo, Claude e Drive finti, bot e telefono finti) e
 * `SupabaseServiceRuntime` (`prod/supabase-runtime.ts`: una per richiesta, COME LA PERSONA, mai la service role).
 *
 * Questo file importa solo tipi: il server di produzione lo vede senza trascinarsi dietro PGlite né `runtime.ts`.
 */

/** Cartella radice di un cliente come la si salva in `drive_folders`. */
export interface DriveRoot {
  id: string;
  url: string;
}

/** Esito della richiesta "crea le sottocartelle": subito (simulazione) o in coda a un computer con Drive (produzione). */
export type DriveStructureResult = { mode: 'done' } | { mode: 'queued'; jobId: Id };

export interface ServiceRuntime {
  /** Il backend è il simulatore (bot e telefono finti, persone del seed): un backend vero è `false`. */
  readonly simulated: boolean;

  /** Store COME la persona (RLS). */
  userStore(userId: string): HqStore;
  /** Gateway SQL/PostgREST COME la persona (RLS): non esiste un gateway "di servizio" per il servizio web. */
  gateway(userId: string): Gateway;
  /** Lancio degli agenti: accoda un job (mai esegue nulla qui). */
  launcher(userId: string): Pick<AgentLauncher, 'launch' | 'orderToFury'>;
  /** Manifest completi degli agenti installati (per le bozze e il lancio). */
  readonly manifests: { get(slug: string): LoadedAgent | undefined };

  /** Avvisa le schermate aperte che alcuni argomenti sono cambiati (in produzione ci pensa già Postgres: no-op). */
  readonly notify: {
    topics(workspaceId: Id, ...topics: Topic[]): void;
    topicsFor(userId: string, workspaceId: Id, ...topics: Topic[]): void;
  };
  /** Racconta un evento del bus (chat della squadra, automazioni): in produzione va sul canale privato `hq:<ws>`. */
  publish(event: HqEvent): Promise<void>;
  /** Chat della squadra come la persona. */
  chatFor(userId: string): ChatService;
  /** Prenotazioni delle risposte degli agenti alle persone (come la persona: RLS), per l'indicatore "sta scrivendo". */
  personRepliesFor(userId: string): PersonRepliesRepository;

  /** Cosa la persona ha incollato come cartella Drive del cliente (link o, in simulazione, un nome). */
  resolveDriveRoot(raw: string): Promise<DriveRoot>;
  /** Sottocartelle del template: subito in simulazione; in produzione un job `drive_sync` sul computer di chi ha Drive. */
  driveStructure(input: {
    workspaceId: Id;
    clientId: Id;
    rootFolderId: string;
    userId: Id;
  }): Promise<DriveStructureResult>;

  /** Ferma una run in corso; `false` = nessuno la sta eseguendo da qui (il servizio la chiude a mano o cancella il job). */
  stopRun(run: Run, userId: Id): Promise<boolean>;
  /** Azioni approvate eseguite dal server (solo simulazione: in produzione le esegue il computer). */
  hasHandler(agentSlug: string, actionId: string): boolean;
  executeDraft(draftId: Id, executedBy: Id | null): Promise<Draft>;
  /** Esegue `fn` in serie con le altre chiamate con la stessa chiave (due decisioni sulla stessa bozza non si sovrappongono). */
  serial<T>(key: string, fn: () => Promise<T>): Promise<T>;

  /**
   * File caricati per l'import dello storico (solo simulazione: in produzione il browser scrive direttamente nel
   * bucket privato `hq-import` con il token della persona e il servizio non li vede mai).
   */
  readonly importUploads?: {
    put(ws: Id, importId: Id, name: string, content: Uint8Array, mimeType: string | null): void;
    list(ws: Id, importId: Id): Promise<Array<{ name: string; size: number }>>;
    remove(ws: Id, importId: Id, names: string[]): Promise<void>;
  };

  /**
   * Bucket privato `hq-import` in produzione (solo lettura dell'elenco e cancellazione, COME la persona: valgono le
   * policy di Storage). Pulisce tutto ciò che resta di un import (annullato, fallito, cancellato). Assente in simulazione.
   */
  readonly importBucket?: {
    clear(ws: Id, importId: Id): Promise<number>;
  };

  /** Accesso della demo (solo simulazione): trova la persona del seed con questa email. Assente in produzione. */
  demoSignIn?(email: string): Promise<Session | null>;
  /** Bot Telegram del processo (solo simulazione o bot vero locale): in produzione non c'è (`docs/PRODUZIONE.md` §11). */
  readonly telegram?: TelegramServer;
  /** Dettatura dall'app: serve un trascrittore e l'archivio audio del processo; in produzione non c'è ancora. */
  readonly dictation?: DictationRuntime;
}
