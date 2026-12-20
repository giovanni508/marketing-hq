import { describe, expect, it } from 'vitest';
import { voiceFormAfterSend } from './voice-state';

describe('vocale finto del telefono simulato', () => {
  it('dopo l’invio la casella del testo è vuota, la spunta tolta, la durata resta', () => {
    expect(voiceFormAfterSend({ say: 'Prepara gli annunci', secs: '14', forwarded: true })).toEqual({
      say: '',
      secs: '14',
      forwarded: false,
    });
  });
});
