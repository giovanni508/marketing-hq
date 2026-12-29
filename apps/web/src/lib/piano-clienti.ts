/**
 * Il piano di ogni cliente detto a parole (decisione 585): la riga nell'elenco dei clienti, l'avviso su chi non ce l'ha
 * e la colonna del piano quando il mese è ancora vuoto. Logica senza React.
 */
import type { ClientPlan } from '@hq/core/browser';
import { monthName, type Tone } from './social-mese.ts';

/** «gennaio»: accanto al mese in corso o al prossimo l'anno non serve. */
export const shortMonth = (period: string): string => monthName(period).split(' ')[0] as string;

const outings = (n: number): string => (n === 1 ? 'un’uscita' : `${n} uscite`);

/**
 * «Piano di gennaio: da approvare, 12 uscite», con il colore di chi deve muoversi: ambra se tocca a chi guarda, acqua se
 * ci sta lavorando qualcun altro.
 */
export function planLine(p: ClientPlan, mine: boolean): { month: string; text: string; tone: Tone } {
  const you: Tone = mine ? 'signal' : 'info';
  const [text, tone] = ((): [string, Tone] => {
    switch (p.state) {
      case 'soon':
        return ['lo scrive Sole da sola', 'quiet'];
      case 'unknown':
        return ['mancano i dati del cliente', mine ? 'signal' : 'quiet'];
      case 'agent_off':
        return ['non parte, Sole è spenta', mine ? 'signal' : 'quiet'];
      case 'by_hand':
        return ['da far scrivere', mine ? 'signal' : 'quiet'];
      case 'stopped':
        return ['da riprendere', mine ? 'signal' : 'quiet'];
      case 'queued':
        return ['in coda', 'info'];
      case 'writing':
        return ['Sole lo sta scrivendo', 'info'];
      case 'approve':
        return ['da approvare', you];
      case 'client':
        return ['aspetta la risposta del cliente', you];
      case 'working':
        return ['approvato, in lavorazione', 'ok'];
      case 'done':
        return ['completato', 'ok'];
      case 'cancelled':
        return ['annullato', 'quiet'];
    }
  })();
  return {
    month: `Piano di ${shortMonth(p.period)}`,
    text: p.items > 0 && p.state !== 'cancelled' ? `${text}, ${outings(p.items)}` : text,
    tone,
  };
}

/** Un cliente e il suo piano: la riga dell'elenco dei clienti, o quella della pagina «Piani». */
export interface PlanOwner {
  client: { id: string; name: string };
  plan: ClientPlan | null;
  canStartPlan: boolean;
}

/** I clienti il cui piano non parte da solo, e che chi guarda può far partire. Chi non si conosce resta fuori. */
export const plansToStart = (list: readonly PlanOwner[]): PlanOwner[] =>
  list.filter((c) => c.canStartPlan && (c.plan?.state === 'agent_off' || c.plan?.state === 'by_hand'));

/** L'avviso sopra l'elenco: quanti sono, perché, e cosa dice il pulsante. */
export function startNotice(list: readonly PlanOwner[]): { text: string; why: string; label: string } | null {
  const [first] = list;
  if (!first?.plan) return null;
  const off = list.filter((c) => c.plan?.state === 'agent_off').length;
  const month = shortMonth(first.plan.period);
  return {
    text:
      list.length === 1
        ? `A ${first.client.name} manca il piano di ${month}.`
        : `A ${list.length} clienti manca il piano di ${month}.`,
    why:
      off === list.length
        ? list.length === 1
          ? 'Per questo cliente Sole è spenta.'
          : 'Per loro Sole è spenta.'
        : off === 0
          ? 'I piani automatici sono spenti per l’agenzia.'
          : 'Per qualcuno Sole è spenta, per gli altri lo sono i piani automatici.',
    label:
      off > 0
        ? list.length === 1
          ? 'Accendi Sole e falle scrivere il piano'
          : 'Accendi Sole e falle scrivere i piani'
        : list.length === 1
          ? 'Fai scrivere il piano'
          : 'Fai scrivere i piani',
  };
}

/** Com'è andata facendo partire più piani insieme. */
export function startedText(
  ok: number,
  failed: readonly { name: string; why: string }[],
): { ok: boolean; message: string } {
  const done =
    ok === 0 ? '' : ok === 1 ? 'Un piano è in coda per Sole.' : `${ok} piani sono in coda per Sole.`;
  const [first] = failed;
  if (!first) return { ok: true, message: done };
  const rest = failed.length > 1 ? ` E altri ${failed.length - 1}.` : '';
  return { ok: false, message: `${done ? `${done} ` : ''}${first.name} no: ${first.why}${rest}` };
}

/** La colonna del piano quando il mese che conta è ancora vuoto: perché, e cosa può fare chi guarda. */
export interface EmptyPlan {
  text: string;
  /** `write` = lo si fa scrivere da qui; `data` = prima si completano i dati del cliente. */
  act: 'write' | 'data' | null;
  /** È la prossima cosa da fare, non una comodità. */
  main: boolean;
}
export function emptyPlan(
  p: ClientPlan,
  o: { computerOn: boolean; canPrepare: boolean; canEditClient: boolean },
): EmptyPlan | null {
  const month = shortMonth(p.period);
  const write = (text: string, main: boolean, can = o.canPrepare): EmptyPlan => ({
    text,
    act: can ? 'write' : null,
    main: can && main,
  });
  switch (p.state) {
    case 'soon':
      return o.computerOn
        ? write(`Sole scrive da sola il piano di ${month}: tra poco lo trovi qui da approvare.`, false)
        : {
            text: `Sole scrive da sola il piano di ${month}, appena si accende il computer HQ. Poi lo trovi qui da approvare.`,
            act: null,
            main: false,
          };
    case 'unknown':
      return o.canEditClient
        ? {
            text: `Per scrivere il piano di ${month} Sole deve sapere chi è questo cliente. Basta una cosa: il sito, il settore o due righe su cosa fa.`,
            act: 'data',
            main: true,
          }
        : {
            text: `Per scrivere il piano di ${month} Sole deve sapere chi è questo cliente: il sito, il settore o due righe su cosa fa. Li aggiunge il Capo, o il Manager che lo segue.`,
            act: null,
            main: false,
          };
    case 'agent_off':
      return o.canEditClient
        ? write(`Sole è spenta per questo cliente, quindi il piano di ${month} non parte da solo.`, true)
        : {
            text: `Sole è spenta per questo cliente, quindi il piano di ${month} non parte da solo. La accende il Capo, o il Manager che lo segue.`,
            act: null,
            main: false,
          };
    case 'by_hand':
      return write(`Il piano di ${month} non c’è ancora, e qui non parte da solo.`, true);
    case 'stopped':
      return write(
        `Il piano di ${month} si è fermato: adesso non ce n’è uno da approvare, e da solo non riparte.`,
        true,
      );
    default:
      return null;
  }
}
