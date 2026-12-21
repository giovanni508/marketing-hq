import {
  DISCOVERY_SERVICES,
  type DiscoveryService,
  type DiscoveryServiceResult,
  finalizeServiceResult,
  type HqStore,
  isDiscoveryActive,
  type JobHandler,
  JobSkipped,
  type JsonValue,
} from '@hq/core';
import {
  type AccountSearcher,
  type ConnectorAvailability,
  DiscoveryUnavailableError,
  type RawServiceResult,
} from './types.ts';

/**
 * Handler del job `account_discovery` (decisioni 390-397). Gira SOLO sul computer di chi ha chiesto la ricerca:
 * per ogni servizio (GHL, poi Meta) controlla che il connettore ci sia, cerca in sola lettura (`AccountSearcher`),
 * ricalcola e ordina i candidati con `rankCandidates` (il punteggio finale lo decide il codice) e riporta fase e
 * risultati al DB con la sessione della persona. Se manca un connettore cerca solo l'altro e lo dice. Un annullamento
 * (o una nuova richiesta che ritira questa) ferma la ricerca entro `pollMs`.
 */

export interface AccountDiscoveryDeps {
  /** Lo store della persona di questo computer (le RLS valgono per lei). */
  store: Pick<HqStore, 'accountDiscoveries'>;
  searcher: AccountSearcher;
  /** Ogni quanto controllare se la ricerca è stata annullata (default 3 s). */
  pollMs?: number;
  log?: (line: string) => void;
}

class Stopped extends Error {}

export function createAccountDiscoveryHandler(deps: AccountDiscoveryDeps): JobHandler {
  return async (job, ctx): Promise<JsonValue> => {
    const id = typeof job.payload.discoveryId === 'string' ? job.payload.discoveryId : null;
    if (!id) throw new JobSkipped('job senza discoveryId');
    const row = await deps.store.accountDiscoveries.get(id);
    if (!row || row.workspaceId !== job.workspaceId) throw new JobSkipped('ricerca non trovata');
    if (row.requestedBy !== ctx.userId)
      throw new JobSkipped("la ricerca la fa solo il computer di chi l'ha chiesta");
    if (!isDiscoveryActive(row.phase)) throw new JobSkipped(`ricerca già ${row.phase}`);

    const stop = new AbortController();
    const onAbort = () => stop.abort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setInterval(() => {
      void deps.store.accountDiscoveries
        .get(id)
        .then((cur) => {
          if (!cur || !isDiscoveryActive(cur.phase) || cur.cancelRequestedAt) stop.abort();
        })
        .catch(() => undefined);
    }, deps.pollMs ?? 3000);
    const report = async (update: Parameters<HqStore['accountDiscoveries']['report']>[1]) => {
      if (stop.signal.aborted) throw new Stopped();
      try {
        await deps.store.accountDiscoveries.report(id, update);
      } catch {
        // già chiusa o annullata da un'altra richiesta: non c'è più nessuno ad aspettare il risultato
        throw new Stopped();
      }
    };
    try {
      let avail: Record<DiscoveryService, ConnectorAvailability>;
      try {
        avail = await deps.searcher.availability();
      } catch (e) {
        const message =
          e instanceof DiscoveryUnavailableError
            ? e.message
            : 'Non riesco a controllare i connettori di Claude Code su questo computer.';
        await report({ phase: 'errore', error: message });
        return { esito: 'non disponibile' };
      }
      const results: Record<DiscoveryService, DiscoveryServiceResult | null> = { ghl: null, meta: null };
      for (const service of DISCOVERY_SERVICES) {
        const a = avail[service];
        await report({
          phase: service === 'ghl' ? 'cerco_ghl' : 'cerco_meta',
          ghl: results.ghl,
          meta: results.meta,
        });
        let raw: RawServiceResult;
        if (a.state !== 'connected') raw = { status: a.state, candidates: [] };
        else {
          try {
            raw = await deps.searcher.search(service, row.hints, stop.signal);
          } catch (e) {
            if (stop.signal.aborted) throw new Stopped();
            deps.log?.(`[rilevamento ${id.slice(0, 8)}] ${service}: ${(e as Error).message}`);
            raw = { status: 'error', detail: 'Claude Code non ha risposto.', candidates: [] };
          }
          if (raw.blocked)
            deps.log?.(
              `[rilevamento ${id.slice(0, 8)}] ${service}: ${raw.blocked} chiamate negate dalla guardia`,
            );
        }
        results[service] = finalizeServiceResult(service, row.hints, raw);
      }
      await report({ phase: 'fatto', ghl: results.ghl, meta: results.meta });
      const summary: Record<string, JsonValue> = {
        ghl: results.ghl?.status ?? 'error',
        meta: results.meta?.status ?? 'error',
        trovati: (results.ghl?.candidates.length ?? 0) + (results.meta?.candidates.length ?? 0),
      };
      return summary;
    } catch (e) {
      if (e instanceof Stopped) throw new JobSkipped('ricerca annullata');
      throw e;
    } finally {
      clearInterval(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  };
}
