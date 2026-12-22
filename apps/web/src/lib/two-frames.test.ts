import { describe, expect, it } from 'vitest';
import { firstFrames, frameDrawn, showDoc } from './two-frames';

const seen = (f: ReturnType<typeof firstFrames>) => f.docs[f.front];

describe('due riquadri', () => {
  it('la pagina nuova si prepara dietro e viene avanti quando è pronta', () => {
    let f = frameDrawn(firstFrames('uno'), 0, 'uno');
    f = showDoc(f, 'due');
    expect(seen(f)).toBe('uno');
    f = frameDrawn(f, 1, 'due');
    expect(seen(f)).toBe('due');
    expect(showDoc(f, 'due')).toBe(f);
  });

  it('spegnendo le immagini torna subito la pagina senza: è già pronta dietro e non ricarica', () => {
    let f = frameDrawn(firstFrames('senza'), 0, 'senza');
    f = frameDrawn(showDoc(f, 'con immagini'), 1, 'con immagini');
    expect(seen(f)).toBe('con immagini');
    f = showDoc(f, 'senza');
    expect(seen(f)).toBe('senza');
  });

  it('se si cambia idea mentre la pagina si prepara, aspetta che sia disegnata', () => {
    let f = frameDrawn(firstFrames('uno'), 0, 'uno');
    f = showDoc(f, 'due');
    expect(showDoc(f, 'due')).toBe(f);
    // si torna alla prima: è già davanti, e la seconda che finisce dopo non la copre
    expect(showDoc(f, 'uno')).toBe(f);
    f = frameDrawn(f, 1, 'uno');
    expect(seen(f)).toBe('uno');
    // adesso la seconda è pronta: richiesta di nuovo, viene avanti subito
    expect(seen(showDoc(f, 'due'))).toBe('due');
  });

  it('una pagina sostituita prima di essere disegnata non viene avanti per sbaglio', () => {
    let f = frameDrawn(firstFrames('uno'), 0, 'uno');
    f = showDoc(showDoc(f, 'due'), 'tre');
    expect(f.docs).toEqual(['uno', 'tre']);
    expect(f.drawn).toEqual([true, false]);
    expect(seen(f)).toBe('uno');
  });
});
