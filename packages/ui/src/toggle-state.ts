/**
 * Stato ottimistico dell'interruttore (decisione 441), in funzioni pure.
 *
 * Al clic l'interruttore si sposta subito e resta lì mentre salva. Se il salvataggio fallisce torna indietro (con un
 * piccolo scatto); se riesce resta dov'è finché i dati veri (la prop `checked`) non dicono la stessa cosa. Se i dati
 * non arrivano entro `TOGGLE_GRACE_MS` vince quello che dice il server: niente interruttori che mentono.
 */
export interface ToggleState {
  /** Valore mostrato in attesa dei dati veri; null = si mostra `checked`. */
  optimistic: boolean | null;
  /** Il salvataggio è in corso: altri clic non contano. */
  saving: boolean;
  /** Quante volte è tornato indietro: cambia a ogni fallimento e fa ripartire l'animazione dello scatto. */
  bounce: number;
  /** Quando il salvataggio è riuscito (ms), mentre si aspettano i dati veri; null se non si sta aspettando. */
  settledAt: number | null;
}

export type ToggleAction =
  /** Clic: `value` è dove deve andare l'interruttore. */
  | { type: 'click'; value: boolean }
  /** Salvataggio riuscito. */
  | { type: 'saved'; at: number }
  /** Salvataggio fallito (promessa rifiutata o risolta a `false`). */
  | { type: 'failed' }
  /** Sono arrivati i dati veri (la prop `checked`). */
  | { type: 'sync'; checked: boolean }
  /** Controllo a tempo: i dati veri non sono arrivati. */
  | { type: 'expire'; at: number };

/** Quanto si aspetta, dopo un salvataggio riuscito, che i dati veri diano ragione all'interruttore. */
export const TOGGLE_GRACE_MS = 4000;

export const TOGGLE_IDLE: ToggleState = { optimistic: null, saving: false, bounce: 0, settledAt: null };

const drop = (s: ToggleState): ToggleState => ({ ...s, optimistic: null, settledAt: null });

export function toggleReducer(s: ToggleState, a: ToggleAction): ToggleState {
  switch (a.type) {
    case 'click':
      if (s.saving) return s;
      return { ...s, optimistic: a.value, saving: true, settledAt: null };
    case 'saved':
      if (!s.saving) return s;
      return { ...s, saving: false, settledAt: s.optimistic === null ? null : a.at };
    case 'failed':
      if (!s.saving) return s;
      return { optimistic: null, saving: false, bounce: s.bounce + 1, settledAt: null };
    case 'sync':
      // mentre salva i dati possono arrivare in qualsiasi ordine: si decide a salvataggio finito
      if (s.saving || s.optimistic === null || a.checked !== s.optimistic) return s;
      return drop(s);
    case 'expire':
      if (s.saving || s.optimistic === null || s.settledAt === null) return s;
      return a.at - s.settledAt >= TOGGLE_GRACE_MS ? drop(s) : s;
  }
}

/** Dove sta l'interruttore: il valore ottimistico se c'è, altrimenti i dati veri. */
export function shownChecked(s: ToggleState, checked: boolean): boolean {
  return s.optimistic ?? checked;
}

/** Nome dell'animazione dello scatto: alterna tra due nomi così riparte a ogni fallimento (nessuna al primo disegno). */
export function bounceAnimation(bounce: number): 'a' | 'b' | null {
  if (bounce <= 0) return null;
  return bounce % 2 === 1 ? 'a' : 'b';
}

/** La risposta del gestore del clic: una promessa (si aspetta), `false` (rifiutato subito) o niente (fatto). */
export function isPromiseLike(v: unknown): v is PromiseLike<unknown> {
  return typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';
}
