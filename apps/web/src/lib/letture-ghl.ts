import type { AutomationView } from '../data/agent-manifests.ts';

/** Come si chiamano, per chi legge, i gruppi di letture del manifest (`GHL_READ_GROUPS` nel core). */
const NAMES: Record<string, string> = {
  leads: 'i nuovi contatti',
  deals: 'le trattative',
  appointments: 'gli appuntamenti',
  payments: 'gli incassi',
  conversations: 'le conversazioni',
  contact: 'la scheda di chi scrive',
  posts: 'i post programmati',
};
const ORDER = Object.keys(NAMES);

const list = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`;

/**
 * Cosa legge un agente da GoHighLevel, in una frase (decisione 548). Conta solo i lavori che si possono lanciare.
 * `null` se nessuno usa GoHighLevel.
 */
export function ghlReadsText(
  automations: readonly Pick<AutomationView, 'tools' | 'phase1' | 'ghlReads'>[],
): string | null {
  const using = automations.filter((a) => a.phase1 === 'active' && a.tools.includes('ghl'));
  if (using.length === 0) return null;
  const reads = using.flatMap((a) => (a.ghlReads ? [a.ghlReads] : []));
  const groups = ORDER.filter((g) => reads.some((r) => r.groups.includes(g)));
  if (groups.length === 0)
    return 'Legge solo come è configurato l’account (campi, tag, pipeline, calendari, moduli), nessun dato delle persone.';
  const names = reads.some((r) => r.names);
  return `Legge ${list(groups.map((g) => NAMES[g] as string))}. ${
    names ? 'Vede i nomi delle persone, mai' : 'Non vede nomi,'
  } telefoni, email, indirizzi o dati delle carte.`;
}
