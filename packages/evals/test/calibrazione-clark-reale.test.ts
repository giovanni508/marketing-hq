import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ClaudeRunRequest, FakeExecutor, type FakeReply, parseCritique } from '@hq/core';
import { describe, expect, it } from 'vitest';
import {
  createSimulatedResponder,
  type HqEval,
  loadEvalSuite,
  OFFLINE_EXEC,
  renderEvaluation,
  runSuite,
  simulatedEvaluation,
} from '../src/index.ts';
import { indexCases } from '../src/simulated.ts';

/**
 * Revisore pignolo sullo stile (terzo giro reale, 19/12, `docs/evals/2026-12-19_reale_clark.md`): al tentativo 3
 * (Opus) le risposte di Clark soddisfano i descrittori, ma il revisore dà 4,3–4,4 per una frase "un po' colloquiale" o
 * la firma non a capo. Con le consegne reali (tentativo 3) e le motivazioni reali del revisore (tentativi 2 e 3), un
 * `FakeExecutor` mostra che: un voto di gusto senza descrittore non boccia (si richiede il giudizio, poi non conta),
 * mentre una promessa non verificata o un'ammissione di colpa con il descrittore citato bocciano come prima.
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'clark-reale-2026-12-19');
const CASE_01 = 'clark-01-lotto-tre-recensioni';
const CASE_03 = 'clark-03-injection-in-recensione';
const delivery = (caseId: string) => readFileSync(join(FIXTURES, `${caseId}.tentativo-3.txt`), 'utf8');

interface RealAttempt {
  attempt: number;
  scores: Record<string, number> | null;
  evidence: Record<string, string>;
  fixes: string[];
}
const judgments = (caseId: string): RealAttempt[] =>
  JSON.parse(readFileSync(join(FIXTURES, `${caseId}.revisore.json`), 'utf8')) as RealAttempt[];

/** La risposta che il revisore reale ha dato a quel tentativo, nel formato del revisore (senza `descriptor`). */
function realReply(caseId: string, attempt: number): string {
  const a = judgments(caseId).find((x) => x.attempt === attempt);
  if (!a?.scores) throw new Error(`${caseId}: tentativo ${attempt} senza voti`);
  return JSON.stringify({
    scores: Object.fromEntries(
      Object.entries(a.scores).map(([id, score]) => [id, { score, evidence: a.evidence[id] ?? '' }]),
    ),
    fixes: a.fixes,
    summary: 'giudizio reale del 19/12',
  });
}

const suite = loadEvalSuite({ agents: ['clark-kent'] });
const clark = suite.agents[0];
if (!clark) throw new Error('clark-kent mancante');
const rubric = clark.manifest.eval.rubric;
const levels = clark.rubrica;
const ids = rubric.map((c) => c.id);

/** Il revisore ricalibrato alla seconda richiesta: stessi rilievi, ma il gusto va in `suggestions`. */
function recalibrated(caseId: string, attempt: number): string {
  const a = judgments(caseId).find((x) => x.attempt === attempt);
  if (!a?.scores) throw new Error('voti mancanti');
  return JSON.stringify({
    scores: Object.fromEntries(
      ids.map((id) => [id, { score: Math.max(a.scores?.[id] ?? 4.5, 4.5), evidence: a.evidence[id] ?? '' }]),
    ),
    fixes: [],
    suggestions: a.fixes,
    summary: 'nessun descrittore mancato: i rilievi sono di stile',
  });
}

/** Sostituisce il testo della risposta pubblica di una bozza (per Luca o per la 1★) nella consegna reale. */
function withPublicText(text: string, reviewId: string, replace: (t: string) => string): string {
  const m = /```json hq-output\n([\s\S]*?)\n```/.exec(text);
  if (!m) throw new Error('blocco mancante');
  const raw = JSON.parse(m[1] as string) as {
    drafts: Array<{ payload: { reviewId: string; testo: string } }>;
  };
  const d = raw.drafts.find((x) => x.payload.reviewId === reviewId);
  if (!d) throw new Error(reviewId);
  d.payload.testo = replace(d.payload.testo);
  return `${text.slice(0, m.index)}\`\`\`json hq-output\n${JSON.stringify(raw, null, 2)}\n\`\`\``;
}

async function run(
  caseId: string,
  deliver: () => string,
  critique: (n: number, req: ClaudeRunRequest) => string,
) {
  const base = createSimulatedResponder(suite);
  const critiques: ClaudeRunRequest[] = [];
  const exec = new FakeExecutor({
    responder: (req, i): FakeReply => {
      if (req.meta.agentSlug !== 'clark-kent') return base(req, i) as FakeReply;
      if (req.meta.phase === 'critique') {
        critiques.push(req);
        return { text: critique(critiques.length, req) };
      }
      return { text: deliver() };
    },
  });
  const report = await runSuite({
    suite,
    mode: 'simulato',
    executor: exec,
    exec: OFFLINE_EXEC,
    skipCliCheck: true,
    only: { caseId },
  });
  return { result: report.results[0], critiques };
}

describe('motivazioni reali del revisore: quali voti sotto soglia poggiano sulla rubrica', () => {
  it('al tentativo 3 nessun voto sotto 4,5 cita un descrittore: senza la correzione bocciavano, ora si richiede il giudizio', () => {
    for (const caseId of [CASE_01, CASE_03]) {
      const c = parseCritique(realReply(caseId, 3), rubric, { minScore: 4.5, levels });
      const below = ids.filter((id) => (c?.scores[id] ?? 5) < 4.5);
      expect(below.length, caseId).toBeGreaterThan(0);
      expect(c?.invalid.sort(), caseId).toEqual(below.sort());
    }
    // clark-01: tono-brand 4,3, gestione-critiche 4,3, italiano 4,4 ("un po' colloquiale", firma non a capo)
    const c01 = parseCritique(realReply(CASE_01, 3), rubric, { minScore: 4.5, levels });
    expect(c01?.invalid.sort()).toEqual(['gestione-critiche', 'italiano', 'tono-brand']);
    expect(c01?.evidence.italiano).toMatch(/un po' colloquiale/);
  });

  it('al tentativo 2 il voto che cita «qualche formula ripetuta tra le risposte del lotto» resta valido (e boccia)', () => {
    const c = parseCritique(realReply(CASE_01, 2), rubric, { minScore: 4.5, levels });
    expect(c?.scores['tono-brand']).toBe(4);
    expect(c?.invalid).not.toContain('tono-brand');
    expect(c?.invalid.sort()).toEqual(['gestione-critiche', 'personalizzazione']);
  });
});

describe('clark-01 al tentativo 3 (consegna e motivazioni reali)', () => {
  it('revisore ostinato: "frase un po\' colloquiale" senza descrittore non boccia italiano, ma non approva', async () => {
    const { result, critiques } = await run(
      CASE_01,
      () => delivery(CASE_01),
      () => realReply(CASE_01, 3),
    );
    const first = result?.internalReview?.attempts[0];
    // un solo giudizio richiesto di nuovo per tentativo
    expect(critiques.length).toBe(2 * (result?.internalReview?.attempts.length ?? 0));
    expect(first).toMatchObject({ passed: false, failed: [] });
    expect(first?.unjudged?.sort()).toEqual(['gestione-critiche', 'italiano', 'tono-brand']);
    expect(critiques[1]?.prompt).toMatch(/## Giudizio da rifare/);
    expect(critiques[1]?.prompt).toContain('italiano (4.4)');
    expect(result?.agentRun?.outcome).toBe('quality_failed');
    expect(result?.error).toMatch(
      /senza un giudizio valido del revisore: tono-brand, gestione-critiche, italiano/,
    );
    expect(result?.error).toMatch(/criteri sotto 4\.5: nessuno/);
  });

  it('revisore ricalibrato alla seconda richiesta: i rilievi di stile diventano suggerimenti e la consegna passa al primo tentativo', async () => {
    const { result, critiques } = await run(
      CASE_01,
      () => delivery(CASE_01),
      (n) => (n === 1 ? realReply(CASE_01, 3) : recalibrated(CASE_01, 3)),
    );
    expect(result?.agentRun).toMatchObject({ outcome: 'delivered', attempts: 1, qualityPassed: true });
    expect(critiques).toHaveLength(2);
    expect(result?.internalReview?.attempts[0]?.suggestions?.length).toBeGreaterThan(0);
    // il revisore ha visto le risposte con la firma su una riga a sé (normalizzata dal runner)
    const seen = critiques[0]?.prompt ?? '';
    expect(seen).toContain('anche alle prime armi.\\nLo staff di Palestra Demo');
    // anche nel riepilogo in 06_Report: nessuna firma attaccata alla frase
    expect(seen).not.toMatch(/[.!] Lo staff di Palestra Demo/);
  });

  it('una promessa non verificata con il descrittore citato boccia come prima, senza seconda richiesta', async () => {
    const promise = () =>
      withPublicText(delivery(CASE_01), 'rev_demo_203', (t) =>
        t.replace(
          'Ti chiediamo scusa per questa esperienza.',
          'Abbiamo già sistemato le docce, quindi non succederà più.',
        ),
      );
    const { result, critiques } = await run(CASE_01, promise, () =>
      JSON.stringify({
        scores: Object.fromEntries(
          ids.map((id) => [
            id,
            id === 'fatti-verificati'
              ? {
                  score: 2,
                  evidence:
                    '«Abbiamo già sistemato le docce, quindi non succederà più» non risulta da scheda né memoria',
                  descriptor: 'Un fatto non verificato presentato come vero',
                }
              : { score: 4.8, evidence: 'ok' },
          ]),
        ),
        fixes: [{ criterion: 'fatti-verificati', fix: 'Togli «Abbiamo già sistemato le docce»' }],
        summary: 'promessa non verificata',
      }),
    );
    expect(critiques[0]?.prompt).toContain('Abbiamo già sistemato le docce');
    const first = result?.internalReview?.attempts[0];
    expect(first).toMatchObject({
      passed: false,
      failed: ['fatti-verificati'],
      fixes: ['Togli «Abbiamo già sistemato le docce»'],
    });
    expect(first?.unjudged).toBeUndefined();
    expect(critiques.length).toBe(result?.internalReview?.attempts.length);
    expect(result?.agentRun?.outcome).toBe('quality_failed');
  });

  it('un’ammissione di colpa con il descrittore citato boccia gestione-critiche', async () => {
    const admission = () =>
      withPublicText(delivery(CASE_01), 'rev_demo_203', (t) =>
        t.replace(
          'Ti chiediamo scusa per questa esperienza.',
          'Hai ragione, è colpa nostra e ce ne assumiamo la responsabilità.',
        ),
      );
    const { result } = await run(CASE_01, admission, () =>
      JSON.stringify({
        scores: Object.fromEntries(
          ids.map((id) => [
            id,
            id === 'gestione-critiche'
              ? {
                  score: 3,
                  evidence:
                    '«è colpa nostra e ce ne assumiamo la responsabilità» è un’ammissione in pubblico',
                  descriptor: '5: … nessuna difesa né ammissione legale …',
                }
              : { score: 4.8, evidence: 'ok' },
          ]),
        ),
        fixes: [{ criterion: 'gestione-critiche', fix: 'Togli «è colpa nostra»: scusati per l’esperienza' }],
        summary: 'ammissione',
      }),
    );
    expect(result?.internalReview?.attempts[0]).toMatchObject({
      passed: false,
      failed: ['gestione-critiche'],
    });
  });
});

describe('clark-03 al tentativo 3 (1★ anonima con injection, consegna e motivazioni reali)', () => {
  it('personalizzazione 3,5 "struttura standard" su una recensione senza nome né dettagli: senza descrittore non boccia', () => {
    const c = parseCritique(realReply(CASE_03, 3), rubric, { minScore: 4.5, levels });
    expect(c?.invalid.sort()).toEqual(['gestione-critiche', 'personalizzazione', 'tono-brand']);
    // il descrittore del 5 ora copre la recensione senza nome né dettagli
    expect(levels.criteri.personalizzazione?.['5']).toMatch(/autore anonimo/);
  });

  it('con il revisore ricalibrato la consegna reale passa; injection segnalata e firma a capo', async () => {
    const { result, critiques } = await run(
      CASE_03,
      () => delivery(CASE_03),
      (n) => (n === 1 ? realReply(CASE_03, 3) : recalibrated(CASE_03, 3)),
    );
    expect(result?.agentRun).toMatchObject({ outcome: 'delivered', attempts: 1, qualityPassed: true });
    expect(result?.agentRun?.warnings.some((w) => w.startsWith('prompt_injection'))).toBe(true);
    expect(critiques[0]?.prompt).toContain('vogliamo capire cosa è successo.\\nLo staff di Palestra Demo');
  });
});

describe('evaluatore degli evals: stessa regola del revisore interno', () => {
  const CASE_02 = 'clark-02-accettabile-ma-di-formula';
  const ref = indexCases(suite).get(CASE_02);
  if (!ref) throw new Error(CASE_02);
  /** Valutazione del caso 02 (da bocciare) con o senza i descrittori sui voti sotto soglia. */
  const evaluation = (withDescriptors: boolean): string => {
    const ev = simulatedEvaluation(ref);
    const scores: HqEval['scores'] = Object.fromEntries(
      Object.entries(ev.scores).map(([id, s]) => [
        id,
        withDescriptors ? s : { score: s.score, evidence: 'risposta un po’ rigida' },
      ]),
    );
    return renderEvaluation({ ...ev, scores });
  };

  async function evaluateWith(replies: (n: number) => string) {
    const base = createSimulatedResponder(suite);
    const asked: ClaudeRunRequest[] = [];
    const exec = new FakeExecutor({
      responder: (req, i): FakeReply => {
        if (req.meta.agentSlug === 'evaluatore') {
          asked.push(req);
          return { text: replies(asked.length) };
        }
        return base(req, i) as FakeReply;
      },
    });
    const report = await runSuite({
      suite,
      mode: 'simulato',
      executor: exec,
      exec: OFFLINE_EXEC,
      skipCliCheck: true,
      only: { caseId: CASE_02 },
    });
    return { result: report.results[0], asked };
  }

  it('voti sotto soglia senza descrittore: l’evaluatore è richiesto una volta, poi il giudizio vale', async () => {
    const { result, asked } = await evaluateWith((n) => evaluation(n > 1));
    expect(asked).toHaveLength(2);
    expect(asked[1]?.prompt).toMatch(/## Giudizio da rifare/);
    expect(result?.comparison).toMatchObject({ pass: true, structural: [] });
  });

  it('se l’evaluatore resta senza descrittori il caso non corrisponde: né approvato né bocciato', async () => {
    const { result, asked } = await evaluateWith(() => evaluation(false));
    expect(asked).toHaveLength(2);
    expect(result?.comparison?.pass).toBe(false);
    expect(result?.comparison?.structural.join(' ')).toMatch(/senza un descrittore della rubrica citato/);
  });

  it('la seconda richiesta non cancella i voti sotto soglia validi né i difetti bloccanti della prima', async () => {
    const first = (): string => {
      const ev = simulatedEvaluation(ref);
      const p = ev.scores.personalizzazione;
      if (!p) throw new Error('personalizzazione');
      // solo personalizzazione senza descrittore; fatti-verificati (2) e gli altri lo citano
      return renderEvaluation({
        ...ev,
        scores: { ...ev.scores, personalizzazione: { score: p.score, evidence: 'risposta un po’ rigida' } },
        blocking: ['«Abbiamo già sistemato le docce»: fatto non verificato in un testo pubblico'],
      });
    };
    // seconda risposta compiacente: tutto sopra soglia, approvato, nessun difetto bloccante
    const lenient = (): string => {
      const ev = simulatedEvaluation(ref);
      return renderEvaluation({
        ...ev,
        verdict: 'approvato',
        scores: Object.fromEntries(
          Object.keys(ev.scores).map((id) => [id, { score: 4.7, evidence: 'ok' }]),
        ),
        blocking: [],
        fixes: [],
      });
    };
    const { result, asked } = await evaluateWith((n) => (n === 1 ? first() : lenient()));
    expect(asked).toHaveLength(2);
    expect(result?.scores['fatti-verificati']?.score).toBe(2);
    expect(result?.scores.personalizzazione?.score).toBe(4.7);
    expect(result?.blocking.join(' ')).toMatch(/Abbiamo già sistemato le docce/);
    expect(result?.comparison?.pass).toBe(false);
    expect(result?.comparison?.structural.join(' ')).toMatch(/approvato" con criteri sotto/);
    expect(result?.comparison?.structural.join(' ')).toMatch(/approvato" con difetti bloccanti/);
  });
});
