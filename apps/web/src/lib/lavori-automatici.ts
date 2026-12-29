import { AGENT_CATALOG, HQ_EVENT_TYPES, PLAN_AUTOMATION, REEL_AUTOMATION } from '@hq/core/browser';
import type { AutomationsOverview, DraftFollowUp } from '../data/types.ts';

export const heroOf = (slug: string): string => AGENT_CATALOG.find((a) => a.slug === slug)?.hero.name ?? slug;
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** Cosa manca al cliente, con l'articolo: «al cliente manca …». */
export function missingAccountText(service: string): string {
  if (service === 'ghl') return 'la Location di GoHighLevel';
  if (service === 'meta-ads') return 'l’account Meta';
  return service ? `l’account di ${service}` : 'un account';
}

/** Cosa parte da solo dopo l'ok, detto prima di premere. Vuoto se non parte niente. */
export function followUpText(list: readonly DraftFollowUp[] | undefined): string {
  const go = (list ?? []).filter((f) => !f.missing);
  const stuck = (list ?? []).filter((f) => f.missing);
  const out: string[] = [];
  // dopo il sì del cliente i lavori sono sempre quelli del mese di social: si dicono con parole di tutti i giorni
  if (go.length > 0 && go.every((f) => f.afterClient)) {
    const jobs = go.map(
      (f) =>
        `${heroOf(f.agentSlug)} prepara ${f.automationId === REEL_AUTOMATION ? 'i reel' : 'immagini e testi'}`,
    );
    out.push(`Quando il cliente dice sì, ${jobs.join(' e ')}.`);
    go.length = 0;
  }
  const [one] = go;
  const when = go.some((f) => f.afterClient)
    ? 'Quando il cliente dice sì'
    : go.some((f) => f.afterFiles)
      ? 'Quando i file sono pronti'
      : 'Subito dopo';
  if (go.length === 1 && one) out.push(`${when} parte ${heroOf(one.agentSlug)}: ${lower(one.name)}.`);
  else if (go.length > 1)
    out.push(`${when} partono ${go.map((f) => `${heroOf(f.agentSlug)} (${lower(f.name)})`).join(' e ')}.`);
  for (const f of stuck)
    out.push(
      `Dopo toccherebbe a ${heroOf(f.agentSlug)} (${lower(f.name)}), ma al cliente manca ${missingAccountText(f.missing as string)}.`,
    );
  return out.join(' ');
}

const rounded = (n: number): number => (n > 0 && n < 1 ? 1 : Math.round(n));

/** Quanto lavoro fanno in una settimana gli orari di adesso. */
export function loadText(o: Pick<AutomationsOverview, 'perWeek' | 'items' | 'onSince'>): string {
  if (o.items.length === 0)
    return o.onSince
      ? 'Per ora non parte niente: nessun agente acceso ha un lavoro a orario.'
      : 'Nessun agente acceso ha un lavoro a orario: accendendoli non parte ancora niente.';
  const n = rounded(o.perWeek);
  const jobs = n === 1 ? 'circa 1 lavoro' : `circa ${n} lavori`;
  return o.onSince
    ? `Con gli agenti accesi adesso fanno ${jobs} a settimana.`
    : `Con gli agenti accesi adesso farebbero ${jobs} a settimana.`;
}

/** Quante volte, detto come lo direbbe una persona: «5 a settimana», «1 al mese». */
export function frequencyText(perWeek: number): string {
  if (perWeek >= 0.9) return `${Math.round(perWeek)} a settimana`;
  const perMonth = Math.max(1, Math.round(perWeek * 4));
  return `${perMonth} al mese`;
}

type Trigger = { type: string; event?: string };

/**
 * Il lavoro ha un avvio vero. Certi eventi HQ non li riceve ancora (un annuncio che cala, un appuntamento finito): lì
 * parte solo se qualcuno lo lancia, e non si promette altro.
 */
export const startsAlone = (t: Trigger): boolean =>
  t.type === 'event'
    ? (HQ_EVENT_TYPES as readonly string[]).includes(t.event ?? '')
    : t.type === 'schedule' || t.type === 'after_approval';

/** Accanto a un lavoro da lanciare: se parte anche da solo, quando. Vuoto se parte solo a richiesta. */
export function aloneText(a: { when: string; trigger: Trigger }): string {
  if (!startsAlone(a.trigger)) return '';
  return a.trigger.type === 'after_approval'
    ? 'Parte da solo quando approvi la bozza che lo precede'
    : `Può partire da solo: ${lower(a.when)}`;
}

/** Quando parte la prossima volta un lavoro, per la pagina dell'agente. */
export function nextText(
  a: { nextRunAt: string | null; automation: { id: string; trigger: Trigger } },
  on: { automations: boolean; clientPlans: boolean },
  format: (iso: string) => string,
): string {
  if (a.automation.id === PLAN_AUTOMATION)
    return on.clientPlans
      ? 'da sola, appena a un cliente manca il piano'
      : 'quando accendi i piani automatici';
  if (a.nextRunAt) return format(a.nextRunAt);
  switch (a.automation.trigger.type) {
    case 'schedule':
      return on.automations ? 'non pianificata' : 'quando accendi i lavori a orario';
    case 'event':
      return startsAlone(a.automation.trigger) ? 'quando succede' : 'per ora solo a richiesta';
    case 'after_approval':
      return 'subito dopo l’ok alla bozza che la precede';
    default:
      return 'a richiesta';
  }
}

/**
 * Un lavoro che aspetta l'interruttore dei lavori a orario: attivo, non fatto dal computer per conto suo, e non il piano
 * editoriale, che ha il suo (decisione 585).
 */
export const waitsForSwitch = (a: {
  automation: { id: string; trigger: { type: string }; phase1: string; builtin?: boolean };
}): boolean =>
  a.automation.trigger.type === 'schedule' &&
  a.automation.phase1 === 'active' &&
  a.automation.id !== PLAN_AUTOMATION &&
  !a.automation.builtin;
