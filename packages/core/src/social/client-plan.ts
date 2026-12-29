/**
 * A che punto è il piano editoriale di un cliente (decisione 585): il mese che conta adesso, e se il piano parte da
 * solo o cosa lo ferma. Lo leggono l'elenco dei clienti e la pagina di ognuno, con le stesse parole.
 */
import type { SocialPlanStatus } from '../contracts/index.ts';
import { editorialItems } from './month.ts';
import { AGREED_PLAN } from './month-view.ts';

export type ClientPlanState =
  /** Lo scrive Sole da sé, appena un computer è acceso. */
  | 'soon'
  /** Di lui si sa solo il nome: prima si completano i suoi dati. */
  | 'unknown'
  /** Sole è spenta per questo cliente. */
  | 'agent_off'
  /** I piani automatici sono spenti per l'agenzia, o per questo cliente. */
  | 'by_hand'
  /** Si è fermato e da solo non riparte: rifiutato, annullato o finito male. Decide una persona. */
  | 'stopped'
  /** In coda: nessun computer l'ha ancora preso. */
  | 'queued'
  | 'writing'
  /** La proposta aspetta un ok. */
  | 'approve'
  /** Il cliente deve rispondere. */
  | 'client'
  /** Il cliente ha detto sì: immagini, reel e post. */
  | 'working'
  | 'done'
  | 'cancelled';

export interface ClientPlan {
  /** AAAA-MM: il mese in corso o, dal giorno 20, il prossimo. */
  period: string;
  state: ClientPlanState;
  /** Quante uscite ha il piano; 0 finché non è scritto. */
  items: number;
}

export interface ClientPlanInput {
  period: string;
  /** Lo stato del piano salvato, se c'è. */
  status: SocialPlanStatus | null;
  /** Uscite dell'ultima versione salvata. */
  saved: number;
  /** Il contenuto della proposta che aspetta un ok. */
  proposal: unknown;
  /** Il lavoro che scrive questo mese: in coda, o preso da un computer. */
  job: 'queued' | 'working' | null;
  /** Per questo mese Sole ha già lavorato, o una persona l'ha fermata. */
  tried: boolean;
  agentOn: boolean;
  known: boolean;
  /** «Un piano per ogni cliente» è acceso per l'agenzia. */
  automatic: boolean;
  timeZone?: string;
}

function stateOf(i: ClientPlanInput): ClientPlanState {
  if (i.status === 'cancelled') return 'cancelled';
  if (i.status === 'published') return 'done';
  if (i.status && AGREED_PLAN.includes(i.status)) return 'working';
  if (i.proposal) return 'approve';
  if (i.status === 'client_review') return 'client';
  if (i.job) return i.job === 'queued' ? 'queued' : 'writing';
  // chi non si conosce viene prima di Sole spenta: accenderla farebbe scrivere un piano inventato
  if (!i.tried && !i.known) return 'unknown';
  if (!i.agentOn) return 'agent_off';
  if (i.tried) return 'stopped';
  return i.automatic ? 'soon' : 'by_hand';
}

export function clientPlan(i: ClientPlanInput): ClientPlan {
  const state = stateOf(i);
  const items = state === 'approve' ? editorialItems(i.proposal, i.timeZone).items.length : i.saved;
  return { period: i.period, state, items };
}

/** Il piano di quel mese non c'è e nessuno lo sta scrivendo. */
export const planIsMissing = (p: Pick<ClientPlan, 'state'>): boolean =>
  ['soon', 'unknown', 'agent_off', 'by_hand', 'stopped'].includes(p.state);
