import { AGENT_CATALOG, AUTOMATION_CATALOG, type Draft } from '@hq/core/browser';
import type { PlanRunView, PlanStepState } from '../data/types.ts';

/**
 * Piano di Zeno (Nick Fury) in bozza: i passi che il Capo approva. All'approvazione partono da soli, uno dopo l'altro
 * (decisioni 463-469); le bozze dei passi tornano in Approvazioni.
 */
export const ZENO_SLUG = 'nick-fury';

export interface PlanStep {
  n: number;
  agentSlug: string;
  hero: string;
  automationId: string;
  automationName: string;
  level: string | null;
  input: string | null;
  output: string | null;
  start: string | null;
  condition: string | null;
  approval: string | null;
  costMaxEur: number | null;
  /** L'automazione esiste nel catalogo ed è attiva in Fase 1 (le sole che entrano in una catena e che si lanciano). */
  launchable: boolean;
  /** Perché non si lancia da qui (automazione in arrivo, sconosciuta o agente in arrivo). */
  notLaunchableWhy: string | null;
  /** Parte da sola dopo l'approvazione di un'altra bozza o a orario: il lancio a mano è l'eccezione. */
  automaticStart: boolean;
}

const asObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

const AUTOMATIONS = new Map(AUTOMATION_CATALOG.map((a) => [a.id, a]));
const AGENTS = new Map(AGENT_CATALOG.map((a) => [a.slug, a]));

/** Il piano è una bozza di Zeno con `passi[]` (catena) o `prime_analisi[]` (onboarding). */
export function isZenoPlan(draft: Pick<Draft, 'agentSlug' | 'payload'>): boolean {
  return draft.agentSlug === ZENO_SLUG && planSteps(draft.payload).length > 0;
}

/** Passi del piano, nell'ordine; quelli malformati (senza automazione o agente) si saltano. */
export function planSteps(payload: unknown): PlanStep[] {
  const p = asObj(payload);
  const raw = Array.isArray(p?.passi) ? p.passi : Array.isArray(p?.prime_analisi) ? p.prime_analisi : [];
  const out: PlanStep[] = [];
  raw.forEach((item, i) => {
    const s = asObj(item);
    const automationId = str(s?.automationId);
    if (!s || !automationId) return;
    const automation = AUTOMATIONS.get(automationId);
    const agentSlug = str(s.agente) ?? automation?.agentSlug ?? '';
    const agent = AGENTS.get(agentSlug);
    let why: string | null = null;
    if (!automation) why = 'Automazione non riconosciuta: non si lancia da qui.';
    else if (automation.agentSlug !== agentSlug) why = 'L’automazione non appartiene a questo agente.';
    else if (agent?.phase1 !== 'active') why = 'L’agente è in arrivo: non si lancia in Fase 1.';
    else if (automation.phase1 !== 'active') why = 'Automazione in arrivo: non è attiva in Fase 1.';
    const start = str(s.avvio);
    const cost = asObj(s.costo)?.eur_max;
    out.push({
      n: typeof s.n === 'number' ? s.n : i + 1,
      agentSlug,
      hero: str(s.eroe) ?? agent?.hero.name ?? agentSlug,
      automationId,
      automationName: automation?.name ?? automationId,
      level: str(s.livello),
      input: str(s.input),
      output: str(s.output_atteso),
      start,
      condition: str(s.condizione_di_avvio),
      approval: str(s.approvazione),
      costMaxEur: typeof cost === 'number' && Number.isFinite(cost) ? cost : null,
      launchable: why == null,
      notLaunchableWhy: why,
      automaticStart: !!start && /^(automatic|programmat)/i.test(start),
    });
  });
  // Il numero è il nome del passo ovunque (scheda, feed, «riprendi dal passo N»): ne deve indicare uno solo. Quelli
  // scritti nel piano restano se sono buoni; doppi, con la virgola o fuori da 1-99, si rinumera tutto dalla posizione.
  const good =
    out.every((s) => Number.isInteger(s.n) && s.n >= 1 && s.n <= 99) &&
    new Set(out.map((s) => s.n)).size === out.length;
  return good ? out : out.map((s, i) => ({ ...s, n: i + 1 }));
}

/** Titolo breve di un passo (eroe e automazione), come lo mostrano la scheda del piano e il feed. */
export function planStepTitle(step: Pick<PlanStep, 'hero' | 'automationName'>): string {
  return `${step.hero}: ${step.automationName}`.slice(0, 200);
}

/** Come si legge lo stato di un passo del piano in corso. */
export const STEP_STATE_LABEL: Record<PlanStepState, string> = {
  waiting: 'Aspetta il suo turno',
  queued: 'In coda',
  running: 'Al lavoro',
  done: 'Fatto',
  awaiting_approval: 'Bozza da approvare',
  skipped: 'Saltato',
  needs_input: 'Aspetta una risposta',
  failed: 'Non riuscito',
  stopped: 'Fermato',
};

/** Una riga sullo stato del piano intero. */
export function planStatusLine(run: Pick<PlanRunView, 'status' | 'error' | 'steps'>): string {
  const pending = run.steps.reduce((n, s) => n + s.drafts.filter((d) => d.status === 'pending').length, 0);
  switch (run.status) {
    case 'running': {
      const at = run.steps.find((s) => s.state === 'queued' || s.state === 'running');
      return at ? `Il piano è in corso: ora tocca al passo ${at.n}.` : 'Il piano è in corso.';
    }
    case 'awaiting_approval':
      return `Piano finito: ${pending === 1 ? '1 bozza aspetta' : `${pending} bozze aspettano`} la tua approvazione.`;
    case 'done':
      return 'Piano finito: niente da approvare.';
    case 'needs_input':
      return run.error ?? 'Il piano aspetta una risposta.';
    case 'failed':
      return run.error ?? 'Il piano si è fermato per un errore.';
    case 'stopped':
      return run.error ?? 'Il piano è fermo.';
  }
}

/** Istruzioni per il lancio di un passo: dicono all'agente da quale piano nasce, restano sotto il tetto dell'RPC (1000). */
export function stepInstructions(planTitle: string, step: PlanStep): string {
  const head = `Passo ${step.n} del piano "${planTitle}".`;
  const parts = [
    head,
    step.input ? `Input: ${step.input}.` : null,
    step.output ? `Atteso: ${step.output}.` : null,
  ];
  const text = parts.filter(Boolean).join(' ');
  return text.length > 1000 ? `${text.slice(0, 999)}…` : text;
}

/** Quando il lancio a mano di un passo (scorciatoia) è disponibile: solo a piano approvato, e solo a chi può lanciare. */
export function launchGate(
  status: Draft['status'],
  role: string | null,
): { ok: boolean; why: string | null } {
  if (role === 'viewer') return { ok: false, why: 'Il ruolo Viewer è di sola lettura.' };
  if (status === 'pending') return { ok: false, why: 'Si lancia dopo l’approvazione del piano.' };
  if (status === 'rejected') return { ok: false, why: 'Il piano è stato rifiutato: nessun passo parte.' };
  return { ok: true, why: null };
}
