import type { Draft } from '@hq/core/browser';
import type { DraftView, Id } from '@/data/types';
import { followUpText } from '@/lib/lavori-automatici';
import { isZenoPlan } from '@/lib/zeno-plan';

export type DraftTab = 'attesa' | 'fare' | 'decise' | 'tutte';

/** Approvata, ma nessuno strumento può farla: manca ancora il passo a mano di chi guarda. */
export const toDoByHand = (v: Pick<DraftView, 'canMarkDone'>): boolean => v.canMarkDone === true;

const IN_TAB: Record<DraftTab, (v: DraftView) => boolean> = {
  attesa: (v) => v.draft.status === 'pending',
  fare: toDoByHand,
  decise: (v) => v.draft.status !== 'pending',
  tutte: () => true,
};

export const isInTab = (v: DraftView, tab: DraftTab): boolean => IN_TAB[tab](v);

/** In quale scheda si apre una bozza a cui si arriva da un collegamento. */
export const tabOf = (v: DraftView): DraftTab =>
  v.draft.status === 'pending' ? 'attesa' : toDoByHand(v) ? 'fare' : 'decise';

/** Le bozze di una scheda e, se in alto è scelto un cliente, quante ne restano fuori perché sono di altri. */
export function draftsOf(
  all: readonly DraftView[],
  tab: DraftTab,
  clientId: Id | null,
): { list: DraftView[]; elsewhere: number } {
  const inTab = all.filter(IN_TAB[tab]);
  if (!clientId) return { list: inTab, elsewhere: 0 };
  const list = inTab.filter((v) => v.draft.clientId === clientId);
  return { list, elsewhere: inTab.length - list.length };
}

/** Quale bozza aprire quando questa esce dall'elenco: quella dopo; se era l'ultima, quella prima. */
export function nextAfter(list: readonly DraftView[], id: Id): Id | null {
  const i = list.findIndex((v) => v.draft.id === id);
  if (i < 0) return list[0]?.draft.id ?? null;
  return (list[i + 1] ?? list[i - 1])?.draft.id ?? null;
}

/** Perché una bozza non si può approvare insieme ad altre; null = si può. Spese e piani si guardano uno per uno. */
export function bulkBlock(v: DraftView): string | null {
  if (v.draft.status !== 'pending') return 'Già decisa.';
  if (!v.canDecide) return v.cannotDecideReason ?? 'Non puoi deciderla tu.';
  if (v.lockedByOther) return `${v.lockedByName ?? 'Qualcuno'} la sta modificando.`;
  if (v.draft.level === 'spend' || v.draft.estimatedCostEur) return 'Le spese si approvano una per una.';
  if (v.messageCost) return 'Gli SMS si pagano: si approvano uno per uno.';
  if (isZenoPlan(v.draft)) return 'I piani si approvano uno per uno: fanno partire altri agenti.';
  return null;
}

/** Cosa succede premendo «Approva», detto prima di premerlo: la bozza, e poi ciò che parte da solo (decisione 551). */
export function whatHappens(v: DraftView): string {
  const next = followUpText(v.followUps);
  const own = ownEffect(v);
  // «non parte niente» sarebbe falso, se dopo parte qualcuno
  if (next && own === ONLY_SAVED) return next;
  return next ? `${own} ${next}` : own;
}

/** I passi per chi esegue a mano, se l'agente li ha scritti. */
export function manualSteps(d: Pick<Draft, 'payload'>): string[] {
  const steps = (d.payload as Record<string, unknown> | null)?.istruzioni_operatore;
  return Array.isArray(steps) ? steps.map(String) : [];
}

const ONLY_SAVED = 'Con il tuo ok resta salvata: non parte niente verso l’esterno.';

function ownEffect(v: DraftView): string {
  if (isZenoPlan(v.draft))
    return 'I passi partono da soli, uno dopo l’altro. Pubblicazioni e spese tornano qui.';
  switch (v.executionMode) {
    case 'mcp':
      return 'Con il tuo ok parte da sola dal tuo computer, una volta sola.';
    case 'browser':
      return 'Con il tuo ok l’agente lo fa nel browser del tuo computer, una volta sola.';
    case 'manual':
      return manualSteps(v.draft).length > 0
        ? 'Dopo l’ok va fatto a mano: i passi sono scritti qui sopra.'
        : 'Dopo l’ok va fatto a mano: HQ non lo fa ancora da solo.';
    case 'simulated':
      return v.draft.level === 'spend'
        ? 'Con il tuo ok parte la generazione e la spesa entra nel registro.'
        : 'Con il tuo ok parte subito.';
    default:
      return ONLY_SAVED;
  }
}

const DO_IT = 'Ora va fatta a mano: la trovi in «Da fare».';

/** Il messaggio dopo la decisione: se resta un passo a mano lo dice, e dice dove trovarlo. */
export function decidedText(
  kind: 'approve' | 'edit' | 'reject',
  v: Pick<DraftView, 'executionMode' | 'followUps'>,
): string {
  if (kind === 'reject') return 'Rifiutata, con il tuo motivo.';
  const next = [v.executionMode === 'manual' ? DO_IT : '', followUpText(v.followUps)].filter(Boolean);
  if (kind === 'edit') return ['Modifica salvata e approvata.', ...next].join(' ');
  return ['Approvata.', ...(next.length > 0 ? next : ['Alfred ne prende nota.'])].join(' ');
}

const consegne = (n: number) => (n === 1 ? '1 consegna' : `${n} consegne`);

/** La domanda prima di approvarne più di una: dice quante e che cosa si muove davvero. */
export function confirmApproveText(views: readonly DraftView[]): string {
  const real = views.filter((v) => v.executionMode === 'mcp' || v.executionMode === 'browser').length;
  const hand = views.filter((v) => v.executionMode === 'manual').length;
  const parts = [
    real ? (real === 1 ? '1 parte da sola' : `${real} partono da sole`) : null,
    hand ? (hand === 1 ? '1 va fatta a mano' : `${hand} vanno fatte a mano`) : null,
  ].filter(Boolean);
  return `Approvi ${consegne(views.length)}?${parts.length ? ` ${parts.join(', ')}.` : ''}`;
}

/** Com'è andata: quante approvate e quante no, con il primo motivo; `hand` = quante di quelle passate vanno fatte a mano. */
export function approveOutcomeText(ok: number, failed: readonly string[], hand = 0): string {
  if (failed.length === 0) {
    const done = ok === 1 ? '1 consegna approvata.' : `${ok} consegne approvate.`;
    if (!hand) return done;
    return ok === 1 ? `${done} ${DO_IT}` : `${done} A mano: ${hand}, in «Da fare».`;
  }
  const no = failed.length === 1 ? '1 non è passata' : `${failed.length} non sono passate`;
  return ok === 0
    ? `${no}: ${failed[0]}`
    : `${ok === 1 ? '1 approvata' : `${ok} approvate`}, ${no}: ${failed[0]}`;
}
