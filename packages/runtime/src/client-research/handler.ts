import {
  type ClientResearchReport,
  finalizeGhlLocations,
  finalizeGhlWork,
  finalizeServiceResult,
  finalizeWebResearch,
  type GhlLocationFacts,
  ghlWorkMemory,
  type HqStore,
  isResearchActive,
  type JobHandler,
  JobSkipped,
  type JsonValue,
  locationFacts,
  type ResearchGhl,
  saveResearchMemory,
} from '@hq/core';
import { type ConnectorAvailability, DiscoveryUnavailableError } from '../account-discovery/types.ts';
import type { ClientResearcher } from './types.ts';

/**
 * Handler del job `client_research` (decisione 582). Gira SOLO sul computer di chi ha chiesto la ricerca, con i suoi
 * permessi. Prima GoHighLevel, perché il sito e la città scritti lì aiutano a trovare l'azienda giusta sul web:
 *   * con la Location collegata legge il lavoro già fatto e lo mette da solo nella memoria del cliente (è un fatto, non
 *     una proposta); senza, propone quelle che gli somigliano;
 *   * poi i dati pubblici dal web, che restano da confermare a una persona.
 * Un connettore che manca o un errore di un pezzo non ferma l'altro.
 */

export interface ClientResearchDeps {
  /** Lo store della persona di questo computer (le RLS valgono per lei). */
  store: HqStore;
  researcher: ClientResearcher;
  /** Ogni quanto controllare se la ricerca è stata fermata (default 3 s). */
  pollMs?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

class Stopped extends Error {}

export function createClientResearchHandler(deps: ClientResearchDeps): JobHandler {
  const { store, researcher } = deps;
  const repo = store.clientResearches;
  return async (job, ctx): Promise<JsonValue> => {
    const requestId = typeof job.payload.requestId === 'string' ? job.payload.requestId : null;
    const clientId = job.clientId;
    if (!requestId || !clientId) throw new JobSkipped('job senza cliente o senza richiesta');
    const row = await repo.get(clientId);
    if (!row || row.workspaceId !== job.workspaceId || row.requestId !== requestId)
      throw new JobSkipped('ricerca non trovata o già rifatta');
    if (row.requestedBy !== ctx.userId)
      throw new JobSkipped("la ricerca la fa solo il computer di chi l'ha chiesta");
    if (!isResearchActive(row.phase)) throw new JobSkipped(`ricerca già ${row.phase}`);

    const stop = new AbortController();
    const onAbort = () => stop.abort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setInterval(() => {
      void repo
        .get(clientId)
        .then((cur) => {
          if (!cur || cur.requestId !== requestId || !isResearchActive(cur.phase)) stop.abort();
        })
        .catch(() => undefined);
    }, deps.pollMs ?? 3000);
    const log = (line: string) => deps.log?.(`[ricerca ${requestId.slice(0, 8)}] ${line}`);
    const report = async (update: ClientResearchReport) => {
      if (stop.signal.aborted) throw new Stopped();
      try {
        await repo.report(clientId, requestId, update);
      } catch (e) {
        // fermata o rifatta mentre lavorava: non c'è più nessuno ad aspettare questo risultato
        const cur = await repo.get(clientId).catch(() => null);
        if (!cur || cur.requestId !== requestId || !isResearchActive(cur.phase)) throw new Stopped();
        throw e;
      }
    };
    /** Un pezzo che fallisce diventa un esito da leggere; una ricerca fermata si ferma. */
    const attempt = async <T>(what: string, run: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await run();
      } catch (e) {
        if (stop.signal.aborted) throw new Stopped();
        log(`${what}: ${(e as Error).message}`);
        return fallback;
      }
    };
    const silent = { status: 'error' as const, detail: 'Claude Code non ha risposto' };

    try {
      await report({ phase: 'leggo_ghl' });
      const [client, accounts] = await Promise.all([
        store.clients.get(clientId),
        store.clientExtras.listAccounts(clientId),
      ]);
      if (!client) throw new JobSkipped('cliente non trovato');
      const locationId = accounts.find((a) => a.service === 'ghl' && a.kind === 'location')?.externalId;

      let avail: ConnectorAvailability;
      try {
        avail = await researcher.ghlAvailability();
      } catch (e) {
        const error =
          e instanceof DiscoveryUnavailableError
            ? e.message
            : 'Non riesco a controllare Claude Code su questo computer.';
        await report({ phase: 'errore', error });
        return { esito: 'non disponibile' };
      }

      let ghl: ResearchGhl;
      let facts: GhlLocationFacts | null = null;
      if (locationId) {
        const raw =
          avail.state === 'connected'
            ? await attempt('GoHighLevel', () => researcher.readGhl({ locationId }, stop.signal), {
                ...silent,
                calls: [],
              })
            : { status: avail.state, calls: [] };
        if (raw.blocked) log(`GoHighLevel: ${raw.blocked} chiamate negate dalla guardia`);
        ghl = finalizeGhlWork(locationId, raw, (deps.now?.() ?? new Date()).toISOString());
        facts = locationFacts(raw.calls);
        const work = ghl.work;
        if (work && !stop.signal.aborted)
          // se la memoria non si scrive il lavoro si vede lo stesso nella scheda
          await attempt(
            'memoria',
            async () => {
              await saveResearchMemory(
                store.memory,
                'ghl',
                { workspaceId: row.workspaceId, clientId, author: { type: 'agent', agentSlug: 'alfred' } },
                ghlWorkMemory(client.name, work),
              );
            },
            undefined,
          );
      } else {
        const hints = { name: client.name.slice(0, 120), website: client.website, keywords: [] };
        const raw =
          avail.state === 'connected'
            ? await attempt('Location', () => researcher.searchLocations(hints, stop.signal), {
                ...silent,
                candidates: [],
              })
            : { status: avail.state, candidates: [] };
        ghl = finalizeGhlLocations(finalizeServiceResult('ghl', hints, raw));
      }
      if (row.scope === 'ghl') {
        await report({ phase: 'fatto', ghl });
        return { ghl: ghl.status };
      }

      await report({ phase: 'cerco_web', ghl });
      const raw = await attempt(
        'web',
        () =>
          researcher.searchWeb(
            {
              name: client.name,
              // il sito scritto in GoHighLevel è un buon indizio, ma resta da confermare come gli altri
              website: client.website,
              city: facts?.city ?? null,
              hint: [row.hint, client.website ? null : facts?.website].filter(Boolean).join(', ') || null,
              services: client.services,
            },
            stop.signal,
          ),
        { ...silent, findings: [], companies: [], pages: [] },
      );
      if (raw.blocked) log(`web: ${raw.blocked} chiamate negate dalla guardia`);
      const web = finalizeWebResearch(raw, client);
      await report({ phase: 'fatto', web });
      return { ghl: ghl.status, web: web.status, trovati: web.findings.length };
    } catch (e) {
      if (e instanceof Stopped) throw new JobSkipped('ricerca fermata');
      throw e;
    } finally {
      clearInterval(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  };
}
