/**
 * La regia dell'ingresso: quattro catenacci per i quattro caricamenti veri. Finché ne manca uno le porte restano chiuse;
 * quando sono rientrati tutti il volano gira e le ante si aprono sulla Caverna, che a quel punto è già pronta dietro.
 */
export const STEPS = ['persona', 'agenzia', 'squadra', 'caverna'] as const;
export type Step = (typeof STEPS)[number];

const STEP_TEXT: Record<Step, string> = {
  persona: 'Riconosco chi sei',
  agenzia: 'Apro la tua agenzia',
  squadra: 'Chiamo la squadra',
  caverna: 'Accendo la Caverna',
};
/** Cosa si legge mentre `released` catenacci sono già rientrati. */
export const stepText = (released: number): string => {
  const s = STEPS[released];
  return s ? STEP_TEXT[s] : 'Caverna pronta';
};

/** chiusa: si carica. sblocca: il volano gira. apre: le ante si aprono e si entra. aperta: le porte non ci sono più. */
export type Phase = 'chiusa' | 'sblocca' | 'apre' | 'aperta';
/** piena: la prima volta che si entra nella Caverna. svelta: tutte le altre. ferma: senza movimento, sfuma e basta. */
export type Pace = 'piena' | 'svelta' | 'ferma';

/** Millisecondi tra un catenaccio e l'altro, del giro del volano e dell'apertura (gli ultimi due valgono anche nel CSS). */
export const BEAT: Record<Pace, { bolt: number; wheel: number; open: number }> = {
  piena: { bolt: 260, wheel: 820, open: 1900 },
  svelta: { bolt: 70, wheel: 0, open: 780 },
  ferma: { bolt: 0, wheel: 0, open: 260 },
};
/** Oltre questo tempo si entra comunque: la Caverna finisce di accendersi con la persona già dentro. */
export const WAIT_MAX_MS = 9000;
/** Da qui si può entrare senza aspettare. */
export const WAIT_LONG_MS = 4000;
/** Quanto si aspettano le immagini delle porte prima di andare avanti senza. */
export const DRESS_MAX_MS: Record<Pace, number> = { piena: 2500, svelta: 900, ferma: 0 };

export function paceOf(i: { reduced: boolean; wanted: boolean; seen: boolean; cave: boolean }): Pace {
  if (i.reduced || !i.wanted) return 'ferma';
  return i.seen || !i.cave ? 'svelta' : 'piena';
}

/** Quanti catenacci possono rientrare: i passi finiti di fila dal primo (la scena può essere pronta prima dei dati). */
export function stepsDone(done: ReadonlySet<Step>): number {
  const first = STEPS.findIndex((s) => !done.has(s));
  return first === -1 ? STEPS.length : first;
}
