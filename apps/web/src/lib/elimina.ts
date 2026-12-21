import { canDecideDraft, type Draft, type MemberRole, type Run } from '@hq/core/browser';
import type { DraftView, RunView, SkippedItem } from '../data/types.ts';

/**
 * Eliminare approvazioni e processi (richiesta di Giovanni, decisioni 470-476). Logica pura, la stessa per i dati
 * dimostrativi, la simulazione e il servizio: i controlli veri li rifà il DB (`delete_drafts`, `hide_runs`).
 */

/** Bozze per chiamata (lo stesso tetto di `delete_drafts`): «Elimina tutte» manda più chiamate. */
export const DRAFT_DELETE_MAX = 200;
/** Run per chiamata (lo stesso tetto di `hide_runs`). */
export const RUN_REMOVE_MAX = 100;

export const EXECUTING_REASON = 'È in esecuzione adesso: aspetta che finisca, poi potrai eliminarla.';
export const VIEWER_REASON = 'Il ruolo Viewer è di sola lettura.';

/** La bozza è in esecuzione: la presa in carico (`executionLeaseUntil`) non è ancora scaduta. */
export function isDraftExecuting(d: Pick<Draft, 'executionLeaseUntil'>, now: Date): boolean {
  return !!d.executionLeaseUntil && new Date(d.executionLeaseUntil).getTime() > now.getTime();
}

/** Chi può eliminare una bozza: chi può deciderla (Capo; Manager sui clienti assegnati, non spese e pubblicazioni). */
export function draftDeleteCheck(
  role: MemberRole,
  d: Pick<Draft, 'requiresCapo' | 'level' | 'executionLeaseUntil'>,
  assigned: boolean,
  now: Date,
): { canDelete: boolean; cannotDeleteReason: string | null } {
  if (!canDecideDraft(role, d, assigned)) {
    const reason =
      role === 'viewer'
        ? VIEWER_REASON
        : role === 'operatore'
          ? 'Gli Operatori non eliminano le bozze: chiedi al Capo o a un Manager.'
          : d.requiresCapo
            ? d.level === 'spend'
              ? 'Le spese le elimina solo il Capo.'
              : 'Le pubblicazioni le elimina solo il Capo.'
            : 'Il cliente non è assegnato a te.';
    return { canDelete: false, cannotDeleteReason: reason };
  }
  if (isDraftExecuting(d, now)) return { canDelete: false, cannotDeleteReason: EXECUTING_REASON };
  return { canDelete: true, cannotDeleteReason: null };
}

/** Una run che sta girando o aspetta un computer. */
export const isRunActive = (run: Pick<Run, 'status'>): boolean =>
  run.status === 'running' || run.status === 'queued';

/**
 * Chi ferma e chi toglie una run (come `stopRun` e `private.can_operate`): il Capo tutte; Manager e Operatore le
 * proprie e quelle dei clienti assegnati (o senza cliente); il Viewer nessuna.
 */
export function runControl(
  role: MemberRole,
  run: Pick<Run, 'status' | 'launchedBy' | 'clientId'>,
  assigned: boolean,
  me: string | null,
): { canStop: boolean; canRemove: boolean } {
  const allowed =
    role === 'capo' || (role !== 'viewer' && (assigned || (me != null && run.launchedBy === me)));
  return { canStop: allowed && isRunActive(run), canRemove: allowed };
}

export interface DraftFilter {
  /** `''` = tutti. */
  clientId: string;
  /** `''` = tutti. */
  agentSlug: string;
}

/** «Elimina tutte»: le bozze della vista che rispettano il filtro (cliente e agente) e che posso eliminare. */
export function deleteTargets(
  views: readonly DraftView[],
  filter: DraftFilter,
): { targets: DraftView[]; blocked: DraftView[] } {
  const matching = views.filter(
    (v) =>
      (!filter.clientId || v.draft.clientId === filter.clientId) &&
      (!filter.agentSlug || v.draft.agentSlug === filter.agentSlug),
  );
  return {
    targets: matching.filter((v) => v.canDelete),
    blocked: matching.filter((v) => !v.canDelete),
  };
}

/** Clienti e agenti presenti nella vista, per i filtri di «Elimina tutte». */
export function filterOptions(views: readonly DraftView[]): {
  clients: { id: string; name: string }[];
  agents: { slug: string; name: string }[];
} {
  const clients = new Map<string, string>();
  const agents = new Map<string, string>();
  for (const v of views) {
    if (v.client) clients.set(v.client.id, v.client.name);
    agents.set(v.agent.slug, v.agent.name);
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'it');
  return {
    clients: [...clients].map(([id, name]) => ({ id, name })).sort(byName),
    agents: [...agents].map(([slug, name]) => ({ slug, name })).sort(byName),
  };
}

/** Divide una lista in pezzi da al massimo `size` (le chiamate hanno un tetto). */
export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const bozze = (n: number) => (n === 1 ? '1 bozza' : `${n} bozze`);
const runs = (n: number) => (n === 1 ? '1 run' : `${n} run`);

/** Testo della conferma prima di eliminare. */
export function confirmDeleteText(n: number): string {
  return `Elimini ${bozze(n)}? Non si torna indietro. I file su Drive restano.`;
}

/** Riga del toast dopo l'eliminazione. */
export function deleteOutcomeText(res: { deleted: number; skipped: readonly SkippedItem[] }): string {
  const head = res.deleted === 0 ? 'Nessuna bozza eliminata.' : `Eliminate: ${bozze(res.deleted)}.`;
  if (res.skipped.length === 0) return head;
  const first = res.skipped[0] as SkippedItem;
  const more = res.skipped.length > 1 ? ` (e altre ${res.skipped.length - 1})` : '';
  return `${head} Non eliminata «${first.label}»: ${first.reason}${more}`;
}

/** Testo della conferma prima di «Ferma tutto». */
export function confirmStopAllText(n: number): string {
  return `Fermo ${runs(n)}? I computer smettono subito e il lavoro non riparte da solo.`;
}

/** Riga del toast dopo «Ferma tutto» o «Ferma ed elimina». */
export function stopOutcomeText(res: {
  stopped: number;
  removed?: number;
  skipped: readonly SkippedItem[];
}): string {
  const parts: string[] = [];
  if (res.stopped) parts.push(`Fermate: ${runs(res.stopped)}.`);
  if (res.removed) parts.push(`Tolte dalla lista: ${runs(res.removed)}.`);
  if (parts.length === 0) parts.push('Niente da fermare.');
  if (res.skipped.length) {
    const first = res.skipped[0] as SkippedItem;
    const more = res.skipped.length > 1 ? ` (e altre ${res.skipped.length - 1})` : '';
    parts.push(`Non toccata ${first.label}: ${first.reason}${more}`);
  }
  return parts.join(' ');
}

/** Le run attive che posso fermare (per «Ferma tutto», anche per un solo cliente). */
export function stoppableRuns(views: readonly RunView[], clientId?: string | null): RunView[] {
  return views.filter(
    (v) => v.canStop && isRunActive(v.run) && (clientId == null || v.run.clientId === clientId),
  );
}
