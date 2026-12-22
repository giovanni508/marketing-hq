import type {
  DiscoveryHints,
  DiscoveryService,
  DiscoveryServiceResult,
  DiscoveryServiceStatus,
} from '../contracts/account-discovery.ts';
import { type RawCandidate, rankCandidates } from './match.ts';

/** Risultato grezzo di una ricerca su un servizio: i candidati li ricalcola e ordina `finalizeServiceResult`. */
export interface RawServiceResult {
  status: DiscoveryServiceStatus;
  /** Dettaglio di un errore, già ripulito e breve (mai mostrato per gli esiti riusciti). */
  detail?: string | null;
  candidates: RawCandidate[];
  /** Chiamate di strumento negate dalla guardia durante la ricerca (solo per il registro). */
  blocked?: number;
}

export const DISCOVERY_SERVICE_NAME: Record<DiscoveryService, string> = {
  ghl: 'GoHighLevel',
  meta: 'Meta Ads',
};
const THING: Record<DiscoveryService, string> = {
  ghl: 'le Location',
  meta: 'gli account pubblicitari',
};

/** Cosa dire (e cosa fare) per ogni esito di un servizio. Testi pensati per la persona. */
export function discoveryMessage(
  service: DiscoveryService,
  status: DiscoveryServiceStatus,
  count: number,
  detail?: string | null,
): string {
  const name = DISCOVERY_SERVICE_NAME[service];
  switch (status) {
    case 'ok':
      return count > 0
        ? `Ho trovato ${count === 1 ? '1 candidato' : `${count} candidati`} tra ${THING[service]} a cui hai accesso.`
        : `Non ho trovato nessuna corrispondenza tra ${THING[service]} a cui hai accesso: puoi scrivere il codice a mano.`;
    case 'not_connected':
      return `${name} non è collegato al tuo Claude: in claude.ai apri Impostazioni, Connettori, collega ${name} e riprova. Intanto puoi scrivere il codice a mano.`;
    case 'needs_auth':
      return `Il connettore ${name} chiede di nuovo l’accesso: in claude.ai apri Impostazioni, Connettori, ricollega ${name} e riprova.`;
    case 'error':
      return `Non sono riuscito a leggere gli account di ${name}${detail ? `: ${detail.replace(/[.\s]+$/, '')}` : ''}. Riprova tra poco o scrivi il codice a mano.`;
  }
}

/** Dal grezzo al risultato da salvare: candidati ricalcolati e ordinati dal codice, messaggio leggibile. */
export function finalizeServiceResult(
  service: DiscoveryService,
  hints: Pick<DiscoveryHints, 'name' | 'website' | 'keywords'>,
  raw: RawServiceResult,
): DiscoveryServiceResult {
  const candidates = raw.status === 'ok' ? rankCandidates(hints, raw.candidates, { service }) : [];
  return {
    status: raw.status,
    message: discoveryMessage(service, raw.status, candidates.length, raw.detail),
    candidates,
  };
}
