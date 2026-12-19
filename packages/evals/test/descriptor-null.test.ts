import { describe, expect, it } from 'vitest';
import { HqEval } from '../src/types.ts';

/**
 * Quarto giro reale su Clark Kent (2026-12-19): l'evaluatore scriveva `descriptor: null` sui criteri sopra soglia
 * e lo schema lo rifiutava ("expected string, received null"), così due casi consegnati risultavano "risposta
 * dell'evaluatore non valida". `null` deve valere come assente.
 */
describe('hq-eval: descriptor nullo', () => {
  it('accetta descriptor null sui criteri sopra soglia e lo tratta come assente', () => {
    const parsed = HqEval.safeParse({
      schema: 'hq-eval/1',
      agent: 'clark-kent',
      verdict: 'da_rifare',
      scores: {
        personalizzazione: { score: 4.8, evidence: 'riprende i dettagli della recensione', descriptor: null },
        'tono-brand': {
          score: 4.2,
          evidence: 'formula ripetuta',
          descriptor: 'la stessa frase fatta in più risposte',
        },
      },
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.scores.personalizzazione?.descriptor ?? undefined).toBeUndefined();
    expect(parsed.data.scores['tono-brand']?.descriptor).toBe('la stessa frase fatta in più risposte');
  });
});
