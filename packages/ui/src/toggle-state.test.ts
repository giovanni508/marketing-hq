import { describe, expect, it } from 'vitest';
import {
  bounceAnimation,
  isPromiseLike,
  shownChecked,
  TOGGLE_GRACE_MS,
  TOGGLE_IDLE,
  type ToggleAction,
  type ToggleState,
  toggleReducer,
} from './toggle-state.ts';

const run = (actions: ToggleAction[], from: ToggleState = TOGGLE_IDLE) => actions.reduce(toggleReducer, from);

/** Interruttore ottimistico (decisione 441). */
describe('toggleReducer', () => {
  it('al clic si sposta subito e resta lì mentre salva', () => {
    const s = run([{ type: 'click', value: true }]);
    expect(s.saving).toBe(true);
    expect(shownChecked(s, false)).toBe(true);
  });

  it('mentre salva altri clic non contano', () => {
    const s = run([
      { type: 'click', value: true },
      { type: 'click', value: false },
    ]);
    expect(shownChecked(s, false)).toBe(true);
  });

  it('i dati arrivati mentre salva non lo spostano: si decide a salvataggio finito', () => {
    const s = run([
      { type: 'click', value: true },
      { type: 'sync', checked: false },
    ]);
    expect(shownChecked(s, false)).toBe(true);
    expect(s.optimistic).toBe(true);
  });

  it('salvataggio riuscito: resta acceso finché i dati veri non dicono lo stesso, poi li segue', () => {
    let s = run([
      { type: 'click', value: true },
      { type: 'saved', at: 1000 },
    ]);
    expect(s.saving).toBe(false);
    expect(s.settledAt).toBe(1000);
    // la rilettura non è ancora arrivata: niente salto indietro
    s = toggleReducer(s, { type: 'sync', checked: false });
    expect(shownChecked(s, false)).toBe(true);
    // arrivata: lo stato ottimistico cade e da qui comanda il dato vero
    s = toggleReducer(s, { type: 'sync', checked: true });
    expect(s).toEqual({ ...TOGGLE_IDLE, settledAt: null });
    expect(shownChecked(s, true)).toBe(true);
    // un'altra persona lo spegne (tempo reale): si sposta da solo
    expect(shownChecked(s, false)).toBe(false);
  });

  it('salvataggio fallito: torna indietro e conta lo scatto', () => {
    const s = run([{ type: 'click', value: true }, { type: 'failed' }]);
    expect(shownChecked(s, false)).toBe(false);
    expect(s.saving).toBe(false);
    expect(s.bounce).toBe(1);
    const again = run([{ type: 'click', value: true }, { type: 'failed' }], s);
    expect(again.bounce).toBe(2);
  });

  it('se dopo il salvataggio i dati non arrivano, dopo un po’ vince il server', () => {
    const s = run([
      { type: 'click', value: true },
      { type: 'saved', at: 1000 },
    ]);
    expect(toggleReducer(s, { type: 'expire', at: 1000 + TOGGLE_GRACE_MS - 1 })).toBe(s);
    const late = toggleReducer(s, { type: 'expire', at: 1000 + TOGGLE_GRACE_MS });
    expect(late.optimistic).toBeNull();
    expect(shownChecked(late, false)).toBe(false);
  });

  it('il controllo a tempo non tocca un salvataggio in corso', () => {
    const s = run([{ type: 'click', value: true }]);
    expect(toggleReducer(s, { type: 'expire', at: 1e12 })).toBe(s);
  });

  it('risposte senza un salvataggio in corso si ignorano', () => {
    expect(toggleReducer(TOGGLE_IDLE, { type: 'saved', at: 1 })).toBe(TOGGLE_IDLE);
    expect(toggleReducer(TOGGLE_IDLE, { type: 'failed' })).toBe(TOGGLE_IDLE);
    expect(toggleReducer(TOGGLE_IDLE, { type: 'sync', checked: true })).toBe(TOGGLE_IDLE);
  });

  it('un nuovo clic dopo il salvataggio (in attesa dei dati) riparte da dove si vede', () => {
    const s = run([
      { type: 'click', value: true },
      { type: 'saved', at: 1000 },
      { type: 'click', value: false },
    ]);
    expect(s.saving).toBe(true);
    expect(s.settledAt).toBeNull();
    expect(shownChecked(s, true)).toBe(false);
  });
});

describe('aiuti', () => {
  it('lo scatto alterna due animazioni e non parte al primo disegno', () => {
    expect(bounceAnimation(0)).toBeNull();
    expect(bounceAnimation(1)).toBe('a');
    expect(bounceAnimation(2)).toBe('b');
    expect(bounceAnimation(3)).toBe('a');
  });

  it('riconosce una promessa', () => {
    expect(isPromiseLike(Promise.resolve())).toBe(true);
    expect(isPromiseLike(undefined)).toBe(false);
    expect(isPromiseLike(false)).toBe(false);
    expect(isPromiseLike({})).toBe(false);
  });
});
