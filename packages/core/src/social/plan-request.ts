/**
 * Il piano editoriale lo scrive sempre e solo Sole (decisione 586). Qui si riconosce quando una persona lo chiede a
 * parole, per proporre Sole al posto di un altro agente. È un suggerimento, mai uno scambio di nascosto: chi lancia
 * vede il nome nuovo e può tornare indietro.
 */
import { heroNameOf } from '../catalog/agents.ts';
import { romeMonth } from '../defaults/time.ts';
import { nextMonth } from './flow.ts';

/** L'agente che ha l'azione `piano-editoriale` nel manifest (una prova controlla che resti l'unico). */
export const PLAN_AGENT = 'wanda-maximoff';
export const PLAN_AGENT_HERO = heroNameOf(PLAN_AGENT);

const PLAN = String.raw`(?:piano|piani|calendario|calendari)\s+(?:editorial[ei]|social)`;
/** Parole che stanno tra «prepara» e «piano» senza cambiare la richiesta. */
const FILLER = String.raw`(?:(?:mi|ci|me|un|uno|il|i|lo|dei|anche|subito|pure|nuovo|nuovi|prossimo|bel|per favore|tu)\s+){0,4}`;
const VERB = [
  'f(?:ai|a|ammi|acci|ate|are|atemi)',
  'prepar(?:a|ami|aci|ate|are|armi|i|iamo)',
  'scriv(?:i|imi|ici|ete|ere|ermi|iamo)',
  'cre(?:a|ami|aci|ate|are|armi|iamo)',
  'gener(?:a|ami|aci|ate|are|i|iamo)',
  'realizz(?:a|ami|aci|ate|are|iamo)',
  '(?:pens|stend|defin|imposta|pianifica)(?:a|i|ami|imi|are|ere|ire)?',
  'serve|servono|servirebbe|voglio|vorrei|vogliamo|manca',
].join('|');
/** «prepara il piano editoriale», non «prepara i post del piano editoriale» né «segui il piano editoriale approvato». */
const ASKED = new RegExp(
  String.raw`(\bnon\s+(?:\S+\s+)?)?\b(?:${VERB})\s+${FILLER}${PLAN}(?!\s+(?:gia|approvat|che))`,
  'g',
);
/** «Piano editoriale di gennaio», e basta. */
const BARE = new RegExp(String.raw`^(?:nuovo\s+|il\s+)?${PLAN}(?!\s+(?:gia|approvat|che|e\s))`);

/** La persona sta chiedendo di scrivere un piano editoriale? */
export function asksForPlan(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/@\S+/g, ' ')
    .replace(/[^\p{L}\p{N}.!?;\n]+/gu, ' ')
    .trim();
  if (BARE.test(t)) return true;
  for (const m of t.matchAll(ASKED)) if (!m[1]) return true;
  return false;
}

const MONTHS =
  'gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre'.split(' ');

/**
 * Il mese scritto a parole («di marzo», «marzo 2027», «il mese prossimo»), come AAAA-MM. Senza anno è il primo che
 * viene, compreso quello in corso. Null se non c'è, se è passato o se i mesi nominati sono più di uno.
 */
export function monthFromText(text: string | null | undefined, now: Date): string | null {
  if (!text) return null;
  const t = text.toLowerCase();
  const current = romeMonth(now);
  const named = [...t.matchAll(new RegExp(String.raw`\b(${MONTHS.join('|')})\b(?:\s+(20\d\d))?`, 'g'))];
  if (new Set(named.map((m) => m[1])).size > 1) return null;
  const m = named[0];
  if (!m)
    return /\b(?:mese prossimo|prossimo mese|mese successivo)\b/.test(t)
      ? nextMonth(current)
      : /\b(?:questo mese|mese corrente|mese in corso)\b/.test(t)
        ? current
        : null;
  const month = String(MONTHS.indexOf(m[1] as string) + 1).padStart(2, '0');
  const year = Number(current.slice(0, 4));
  const period = m[2]
    ? `${m[2]}-${month}`
    : `${year}-${month}` < current
      ? `${year + 1}-${month}`
      : `${year}-${month}`;
  return period < current ? null : period;
}

/** Un piano è di un cliente solo (585): senza cliente non si lancia. */
export const PLAN_NEEDS_CLIENT =
  'Il piano editoriale è di un cliente solo: scegli prima il cliente, poi lancia.';

/** Il lavoro va dato a un altro: la richiesta è un piano editoriale e l'agente scelto non è chi lo scrive. */
export const planGoesElsewhere = (agentSlug: string, text: string | null | undefined): boolean =>
  agentSlug !== PLAN_AGENT && asksForPlan(text);
