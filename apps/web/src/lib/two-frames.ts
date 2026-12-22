/**
 * Due riquadri che si danno il cambio: davanti l'ultima pagina già disegnata, dietro quella che si sta preparando.
 * Così una pagina che si compone non lampeggia.
 */
export type FrameIndex = 0 | 1;
export interface TwoFrames {
  docs: readonly [string, string];
  /** Il riquadro ha finito di disegnare la sua pagina. */
  drawn: readonly [boolean, boolean];
  front: FrameIndex;
}

export const firstFrames = (doc: string): TwoFrames => ({
  docs: [doc, ''],
  drawn: [false, false],
  front: 0,
});

const withAt = <T>(pair: readonly [T, T], i: FrameIndex, v: T): readonly [T, T] =>
  i === 0 ? [v, pair[1]] : [pair[0], v];

/**
 * Ora si vuole vedere `doc`. Se è già pronta dietro viene avanti subito (per esempio spegnendo le immagini: il
 * riquadro non ricarica niente, quindi non avviserebbe). Restituisce `f` stesso se non c'è niente da cambiare.
 */
export function showDoc(f: TwoFrames, doc: string): TwoFrames {
  if (f.docs[f.front] === doc) return f;
  const back: FrameIndex = f.front === 0 ? 1 : 0;
  if (f.docs[back] === doc) return f.drawn[back] ? { ...f, front: back } : f;
  return { ...f, docs: withAt(f.docs, back, doc), drawn: withAt(f.drawn, back, false) };
}

/** Il riquadro `i` ha finito di disegnare: se è la pagina che si vuole vedere (`doc`), viene avanti. */
export function frameDrawn(f: TwoFrames, i: FrameIndex, doc: string): TwoFrames {
  const front = f.docs[i] === doc ? i : f.front;
  if (f.drawn[i] && front === f.front) return f;
  return { ...f, drawn: withAt(f.drawn, i, true), front };
}
