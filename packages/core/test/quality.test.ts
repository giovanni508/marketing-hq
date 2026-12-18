import { describe, expect, it } from 'vitest';
import type { ModelsSpec, RubricCriterion } from '../src/index.ts';
import { modelForAttempt, parseCritique, runQualityCycle } from '../src/index.ts';

const rubric: RubricCriterion[] = [
  { id: 'tono', label: 'Tono', description: '', weight: 1 },
  { id: 'cta', label: 'CTA', description: '', weight: 1 },
];
const models: ModelsSpec = {
  default: 'sonnet',
  draft: 'sonnet',
  critique: 'opus',
  escalation: 'opus',
  light: 'haiku',
};

const verdict = (tono: number, cta: number) =>
  JSON.stringify({
    scores: { tono, cta },
    issues: tono < 4.5 ? ['rendi il tono più caldo'] : [],
    summary: 's',
  });

function harness(verdicts: string[], overrides: Partial<ModelsSpec> = {}) {
  const drafts: Array<{ attempt: number; phase: string; model: string; revision: boolean }> = [];
  const critiques: Array<{ attempt: number; model: string }> = [];
  let c = 0;
  const params = {
    rubric,
    minScore: 4.5,
    maxAttempts: 3,
    models: { ...models, ...overrides },
    async draft(i: { attempt: number; phase: string; model: string; revision?: unknown }) {
      drafts.push({ attempt: i.attempt, phase: i.phase, model: i.model, revision: Boolean(i.revision) });
      return `bozza ${i.attempt}`;
    },
    async critique(i: { attempt: number; model: string }) {
      critiques.push({ attempt: i.attempt, model: i.model });
      return verdicts[c++] ?? verdict(1, 1);
    },
  };
  return { params, drafts, critiques };
}

describe('ciclo di qualità', () => {
  it('passa al primo tentativo solo con almeno 4,5 su ogni criterio', async () => {
    const h = harness([verdict(4.5, 5)]);
    const r = await runQualityCycle(h.params as never);
    expect(r.passed).toBe(true);
    expect(r.attempts).toHaveLength(1);
    expect(r.scores).toEqual({ tono: 4.5, cta: 5 });
    expect(h.drafts[0]).toMatchObject({ phase: 'draft', model: 'sonnet' });
    expect(h.critiques[0]?.model).toBe('opus');
  });

  it('un manifest con soglia più bassa o più tentativi non abbassa lo standard: 4,5 e massimo 3', async () => {
    const h = harness([verdict(4, 5), verdict(4, 5), verdict(4, 5), verdict(5, 5), verdict(5, 5)]);
    const r = await runQualityCycle({ ...h.params, minScore: 3, maxAttempts: 5 } as never);
    expect(r.passed).toBe(false);
    expect(r.attempts).toHaveLength(3);
    expect(r.failedCriteria).toEqual(['tono']);
    expect(h.drafts.map((d) => d.phase)).toEqual(['draft', 'draft', 'escalation']);
  });

  it('una consegna "accettabile ma non abbastanza buona" (4,4) viene bocciata e rivista', async () => {
    const h = harness([verdict(4.4, 5), verdict(4.6, 4.8)]);
    const r = await runQualityCycle(h.params as never);
    expect(r.passed).toBe(true);
    expect(r.attempts.map((a) => a.passed)).toEqual([false, true]);
    expect(r.attempts[0]?.failed).toEqual(['tono']);
    expect(h.drafts[1]?.revision).toBe(true);
    expect(h.drafts.map((d) => d.model)).toEqual(['sonnet', 'sonnet']);
  });

  it('dopo due bocciature il terzo tentativo passa al modello di escalation', async () => {
    const h = harness([verdict(3, 5), verdict(4, 5), verdict(4.7, 4.9)]);
    const r = await runQualityCycle(h.params as never);
    expect(r.passed).toBe(true);
    expect(h.drafts.map((d) => [d.phase, d.model])).toEqual([
      ['draft', 'sonnet'],
      ['draft', 'sonnet'],
      ['escalation', 'opus'],
    ]);
  });

  it('dopo 3 tentativi falliti segnala il problema e non consegna', async () => {
    const h = harness([verdict(3, 5), verdict(3.5, 5), verdict(4, 4)]);
    const r = await runQualityCycle(h.params as never);
    expect(r.passed).toBe(false);
    expect(r.attempts).toHaveLength(3);
    expect(r.failedCriteria).toEqual(['tono', 'cta']);
  });

  it('una risposta del revisore non valida non fa passare la consegna', async () => {
    const h = harness(['boh, mi sembra ok', verdict(5, 5)]);
    const r = await runQualityCycle(h.params as never);
    expect(r.attempts[0]).toMatchObject({ passed: false, scores: null });
    expect(r.passed).toBe(true);
  });

  it("senza modello di critica (health-check meccanici) non c'è autocritica", async () => {
    const h = harness([], { critique: null } as never);
    const r = await runQualityCycle({ ...h.params, models: { ...models, critique: null } } as never);
    expect(r).toMatchObject({ passed: true, scores: null });
    expect(h.critiques).toHaveLength(0);
  });
});

describe('parseCritique e modelForAttempt', () => {
  it('legge JSON anche dentro un blocco di codice e rifiuta punteggi fuori scala o mancanti', () => {
    expect(
      parseCritique('```json\n{"scores":{"tono":5,"cta":4.5},"issues":[]}\n```', rubric)?.scores,
    ).toEqual({ tono: 5, cta: 4.5 });
    expect(parseCritique('{"scores":{"tono":5}}', rubric)).toBeNull();
    expect(parseCritique('{"scores":{"tono":7,"cta":5}}', rubric)).toBeNull();
    expect(parseCritique('niente json', rubric)).toBeNull();
  });
  it('scelta del modello', () => {
    expect(modelForAttempt(1, models)).toEqual({ phase: 'draft', model: 'sonnet' });
    expect(modelForAttempt(2, models)).toEqual({ phase: 'draft', model: 'sonnet' });
    expect(modelForAttempt(3, models)).toEqual({ phase: 'escalation', model: 'opus' });
  });
});
