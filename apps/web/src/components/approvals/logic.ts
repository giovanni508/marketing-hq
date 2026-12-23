import {
  type Draft,
  EDITORIAL_PLAN_ACTION,
  isSocialPostPayload,
  mediaPlanOf,
  mediaPlanText,
  socialDateText,
  socialPostIsLate,
} from '@hq/core/browser';
import type { DraftExecution, DraftView, Id } from '@/data/types';
import { runsByItself } from '@/lib/esecuzione';
import { followUpText } from '@/lib/lavori-automatici';
import { localParts } from '@/lib/social-mese';
import { isZenoPlan } from '@/lib/zeno-plan';

export type DraftTab = 'attesa' | 'fare' | 'decise' | 'tutte';

/** Approvata, ma serve ancora chi guarda: va fatta a mano, non è riuscita, o non si sa com'è andata. */
export const waitsForMe = (v: Pick<DraftView, 'canMarkDone' | 'canRetry' | 'canConfirmOutcome'>): boolean =>
  v.canMarkDone === true || v.canRetry === true || v.canConfirmOutcome === true;

/** Cosa si sta aspettando, in due o tre parole per la riga dell'elenco. */
export function waitingLabel(v: DraftView): { text: string; tone: 'signal' | 'info' } | null {
  if (v.canConfirmOutcome) return { text: 'Da controllare', tone: 'signal' };
  if (v.canRetry) return { text: 'Da riprovare', tone: 'signal' };
  if (v.canMarkDone) return { text: 'Da fare a mano', tone: 'signal' };
  if (v.execution?.state === 'running') return { text: 'Al lavoro', tone: 'info' };
  if (v.execution?.state === 'queued')
    return { text: v.startsWhen ? `Parte ${v.startsWhen}` : 'In coda', tone: 'info' };
  return null;
}

const IN_TAB: Record<DraftTab, (v: DraftView) => boolean> = {
  attesa: (v) => v.draft.status === 'pending',
  fare: waitsForMe,
  decise: (v) => v.draft.status !== 'pending',
  tutte: () => true,
};

export const isInTab = (v: DraftView, tab: DraftTab): boolean => IN_TAB[tab](v);

/** In quale scheda si apre una bozza a cui si arriva da un collegamento. */
export const tabOf = (v: DraftView): DraftTab =>
  v.draft.status === 'pending' ? 'attesa' : waitsForMe(v) ? 'fare' : 'decise';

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

const planOf = (v: Pick<DraftView, 'draft'>) => mediaPlanOf(v.draft.actionId, v.draft.payload);
/** «le immagini», «i video», «il reel»: di cosa si parla quando il computer prepara i file. */
const madeOf = (v: Pick<DraftView, 'draft'>): string => {
  const plan = planOf(v);
  if (plan?.montage) return 'il reel';
  return plan?.items.some((i) => i.kind === 'video') ? 'i video' : 'le immagini';
};
/** Fa parte del mese di social di un cliente: piano, immagini, reel o post. */
export const isSocialDraft = (d: Pick<Draft, 'actionId' | 'payload'>): boolean =>
  d.actionId === EDITORIAL_PLAN_ACTION ||
  typeof (d.payload as { socialPlanId?: unknown } | null)?.socialPlanId === 'string';

/** Il mese intero, nella scheda del cliente: da lì si vede cosa manca e qual è il passo dopo. */
export function socialMonthHref(v: Pick<DraftView, 'draft' | 'client'>): string | null {
  if (!v.client || !isSocialDraft(v.draft)) return null;
  const p = v.draft.payload as { mese?: unknown; data_pubblicazione?: unknown; contenuti?: unknown } | null;
  const first = Array.isArray(p?.contenuti) ? (p.contenuti[0] as { data_ora?: unknown } | null) : null;
  const at = [isSocialPostPayload(p) ? p.scheduledAt : null, p?.data_pubblicazione, first?.data_ora].find(
    (x): x is string => typeof x === 'string' && !Number.isNaN(Date.parse(x)),
  );
  const month = typeof p?.mese === 'string' ? p.mese : at ? localParts(at).day.slice(0, 7) : null;
  return `/clienti/${v.client.slug}?scheda=social${month ? `&mese=${month}` : ''}`;
}

/** Solo foto e video del cliente: niente da generare, niente da pagare. */
const fromClient = (v: Pick<DraftView, 'draft'>): boolean => planOf(v)?.items.length === 0;

/** A che punto è l'esecuzione e cosa può fare chi guarda; `yes` e `no` sono le risposte quando l'esito è incerto. */
export function executionText(
  v: DraftView,
  e: DraftExecution,
): { title: string; body: string; yes: string; no: string } {
  const gen = v.executionMode === 'generate';
  const how = gen
    ? fromClient(v)
      ? 'con i file del cliente'
      : 'con MuAPI'
    : v.executionMode === 'browser'
      ? 'con il browser'
      : 'con il connettore';
  const video = planOf(v)?.items.some((i) => i.kind === 'video') ?? false;
  const yes = gen ? (video ? 'Sono stati generati' : 'Sono state generate') : 'È andata a buon fine';
  const no = gen ? (video ? 'Non sono stati generati' : 'Non sono state generate') : 'Non è avvenuta';
  const say = (title: string, body: string) => ({ title, body, yes, no });
  switch (e.state) {
    case 'queued':
      if (v.startsWhen)
        return say(
          `Parte ${v.startsWhen}`,
          'L’SMS è approvato: lo manda il computer di chi l’ha approvata, se è acceso. Gli SMS partono tra le 9 e le 20, mai prima dell’ora scritta nella bozza.',
        );
      return say(
        'In coda',
        `La fa il computer di chi l’ha approvata, ${how}, appena è acceso. Se resta spento per 3 giorni la trovi qui, da far ripartire.`,
      );
    case 'running':
      return say('Al lavoro', `Il computer la sta facendo ${how}. L’esito arriva qui.`);
    case 'not_started':
      return say(
        'Non è partita',
        v.canRetry
          ? 'Non è successo niente: con «Riprova» torna in coda.'
          : 'Non è successo niente. La fa ripartire chi può approvarla.',
      );
    case 'failed':
      return say(
        'Non è riuscita',
        !v.canRetry
          ? v.canMarkDone
            ? 'I tentativi sono finiti: si può fare a mano, o chiedere una bozza nuova.'
            : 'La fa ripartire chi può approvarla.'
          : gen
            ? 'Con «Riprova» si generano solo i file che mancano: quelli già pronti non si pagano di nuovo.'
            : 'Con «Riprova» torna in coda.',
      );
    case 'unverified':
      return say(
        'Non si sa se è andata',
        gen
          ? `${v.canConfirmOutcome ? 'Guarda' : 'Il Capo guarda'} nella cronologia di MuAPI se ci sono quelli da controllare, per non pagarli due volte. Il resto riparte da dove era.`
          : `${v.canConfirmOutcome ? 'Controlla' : 'Il Capo controlla'} sul servizio prima di rifarla, per non farla due volte.`,
      );
  }
}

/** Com'è finita una bozza eseguita. */
export function doneText(v: Pick<DraftView, 'draft' | 'executionMode'>): string {
  const r = (v.draft.executionResult ?? {}) as { manuale?: unknown; conferma?: unknown };
  if (r.manuale) return 'Segnata come fatta a mano.';
  if (r.conferma) return 'Il Capo ha controllato: è andata a buon fine.';
  const plan = v.executionMode === 'generate' ? planOf(v) : null;
  if (plan)
    return fromClient(v) && !plan.montage ? 'I file sono su Drive.' : `Su Drive: ${mediaPlanText(plan)}.`;
  if (isSocialPostPayload(v.draft.payload))
    return `Programmato: esce ${socialDateText(v.draft.payload.scheduledAt)}.`;
  return 'Fatta, una volta sola.';
}

function ownEffect(v: DraftView): string {
  if (isZenoPlan(v.draft))
    return 'I passi partono da soli, uno dopo l’altro. Pubblicazioni e spese tornano qui.';
  if (v.draft.actionId === EDITORIAL_PLAN_ACTION)
    return 'Con il tuo ok il piano è pronto da mostrare al cliente: il messaggio è nella sua scheda «Social».';
  const post = isSocialPostPayload(v.draft.payload) ? v.draft.payload : null;
  if (post && socialPostIsLate(post, new Date()))
    return 'La data è già passata: scegline una nuova dalla scheda «Social» del cliente.';
  if (post && v.executionMode !== 'manual')
    return `Con il tuo ok si programma da solo ed esce ${socialDateText(post.scheduledAt)}.`;
  switch (v.executionMode) {
    case 'mcp':
      return 'Con il tuo ok parte da sola dal tuo computer, una volta sola.';
    case 'browser':
      return 'Con il tuo ok l’agente lo fa nel browser del tuo computer, una volta sola.';
    case 'generate': {
      const made = madeOf(v);
      const plan = planOf(v);
      // immagini e reel del mese: con i file pronti HQ compone i post da sé
      const posts = isSocialDraft(v.draft) ? ' Poi trovi i post da approvare.' : '';
      if (v.needsMuapi)
        return `Con il tuo ok ${made} ${made === 'il reel' ? 'resta' : 'restano'} in coda: su nessun tuo computer MuAPI è collegato.`;
      if (!plan || fromClient(v))
        return `Con il tuo ok il tuo computer prepara ${made} con i file del cliente, senza spendere niente.${posts}`;
      return `Con il tuo ok il tuo computer genera ${mediaPlanText(plan)} con MuAPI, una volta sola. I file vanno su Drive.${posts}`;
    }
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
  v: Pick<DraftView, 'draft' | 'executionMode' | 'followUps'>,
): string {
  if (kind === 'reject') return 'Rifiutata, con il tuo motivo.';
  const own =
    v.executionMode === 'manual'
      ? DO_IT
      : v.executionMode === 'generate'
        ? `Ora il tuo computer ${fromClient(v) ? 'prepara' : 'genera'} ${madeOf(v)}.`
        : '';
  const next = [own, followUpText(v.followUps)].filter(Boolean);
  if (kind === 'edit') return ['Modifica salvata e approvata.', ...next].join(' ');
  return ['Approvata.', ...(next.length > 0 ? next : ['Alfred ne prende nota.'])].join(' ');
}

const consegne = (n: number) => (n === 1 ? '1 consegna' : `${n} consegne`);

/** La domanda prima di approvarne più di una: dice quante e che cosa si muove davvero. */
export function confirmApproveText(views: readonly DraftView[]): string {
  const real = views.filter((v) => runsByItself(v.executionMode)).length;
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
