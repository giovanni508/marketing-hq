import {
  type AccountDiscovery,
  announcePosts,
  DISCOVERY_SERVICES,
  type DiscoveryService,
  type DiscoveryServiceResult,
  type EventBus,
  finalizeServiceResult,
  type HqStore,
  isDiscoveryActive,
  type JobHandler,
  JobSkipped,
  type JsonValue,
  linkedSocial,
  pickSocialAccounts,
  relinkSocialPosts,
  SOCIAL_ACCOUNT_KINDS,
  type SocialAccountKind,
  socialDiscoveryOf,
} from '@hq/core';
import {
  type AccountSearcher,
  type ConnectorAvailability,
  DiscoveryUnavailableError,
  type RawServiceResult,
  type RawSocialResult,
} from './types.ts';

/**
 * Handler del job `account_discovery` (decisioni 390-397). Gira SOLO sul computer di chi ha chiesto la ricerca:
 * per ogni servizio (GHL, poi Meta) controlla che il connettore ci sia, cerca in sola lettura (`AccountSearcher`),
 * ricalcola e ordina i candidati con `rankCandidates` (il punteggio finale lo decide il codice) e riporta fase e
 * risultati al DB con la sessione della persona. Se manca un connettore cerca solo l'altro e lo dice. Un annullamento
 * (o una nuova richiesta che ritira questa) ferma la ricerca entro `pollMs`.
 *
 * Con `kind: 'social'` (decisione 563) cerca invece gli account del pianificatore e l'utente nella Location del cliente,
 * e aggancia da solo ciò che non lascia dubbi, con i permessi della persona. I post preparati prima di trovarli passano da
 * «a mano» ad automatici (decisione 571).
 */

export interface AccountDiscoveryDeps {
  /** Lo store della persona di questo computer (le RLS valgono per lei). */
  store: HqStore;
  searcher: AccountSearcher;
  /** Per annunciare i post rifatti; assente = nessun annuncio. */
  bus?: Pick<EventBus, 'publish'>;
  /** Ogni quanto controllare se la ricerca è stata annullata (default 3 s). */
  pollMs?: number;
  log?: (line: string) => void;
}

class Stopped extends Error {}

/** Il motivo per cui un account trovato non si è agganciato, con parole semplici. */
function linkFailure(e: unknown): string {
  const why = (e as Error).message ?? '';
  const known = /già collegat|prima collega la Location|permesso negato/i.test(why);
  return known
    ? `${why.charAt(0).toUpperCase()}${why.slice(1).replace(/[.\s]+$/, '')}.`
    : 'L’ho trovato ma non sono riuscito ad agganciarlo: riprova.';
}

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
    const social = async (
      row: AccountDiscovery,
      clientId: string,
      ghl: ConnectorAvailability,
    ): Promise<JsonValue> => {
      const accounts = await deps.store.clientExtras.listAccounts(clientId);
      const location = accounts.find((a) => a.service === 'ghl' && a.kind === 'location')?.externalId;
      if (!location || location !== row.locationId) {
        await report({ phase: 'errore', error: 'La Location di questo cliente è cambiata: riprova.' });
        return { esito: 'Location cambiata' };
      }
      let raw: RawSocialResult;
      if (ghl.state !== 'connected') raw = { status: ghl.state, accounts: null, users: null };
      else
        try {
          raw = await deps.searcher.searchSocial({ locationId: location }, stop.signal);
        } catch (e) {
          if (stop.signal.aborted) throw new Stopped();
          deps.log?.(`[rilevamento ${id.slice(0, 8)}] social: ${(e as Error).message}`);
          raw = { status: 'error', detail: 'Claude Code non ha risposto.', accounts: null, users: null };
        }
      if (raw.blocked)
        deps.log?.(`[rilevamento ${id.slice(0, 8)}] social: ${raw.blocked} chiamate negate dalla guardia`);
      const picks = pickSocialAccounts(raw, linkedSocial(accounts));
      const failed: Partial<Record<SocialAccountKind, string>> = {};
      for (const kind of SOCIAL_ACCOUNT_KINDS) {
        const link = picks[kind].link;
        if (!link) continue;
        // annullata mentre cercava: non si aggancia più nulla
        if (stop.signal.aborted) throw new Stopped();
        try {
          await deps.store.clientExtras.linkAccount(clientId, {
            service: 'ghl',
            kind,
            externalId: link.externalId,
            label: link.name.slice(0, 120).trim(),
          });
        } catch (e) {
          failed[kind] = linkFailure(e);
        }
      }
      const result = socialDiscoveryOf(picks, failed);
      await report({ phase: 'fatto', social: result });
      try {
        const made = await relinkSocialPosts(
          { store: deps.store, userId: row.requestedBy },
          row.workspaceId,
          clientId,
        );
        if (deps.bus) await announcePosts({ store: deps.store, bus: deps.bus }, made);
      } catch (e) {
        // la ricerca è riuscita: i post restano «a mano» e «Riprendi» li rifà
        deps.log?.(`[rilevamento ${id.slice(0, 8)}] post da rifare: ${(e as Error).message}`);
      }
      return Object.fromEntries(
        SOCIAL_ACCOUNT_KINDS.map((k) => [k, result[k].linkedId ? 'agganciato' : result[k].status]),
      );
    };
    try {
      if (row.kind === 'social') await report({ phase: 'cerco_social' });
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
      if (row.kind === 'social') {
        if (!row.clientId) throw new JobSkipped('ricerca senza cliente');
        return await social(row, row.clientId, avail.ghl);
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
