import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type ClaudeRunRequest, FakeExecutor, type FakeReply, parseHqOutput } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { createSimulatedResponder, loadEvalSuite, OFFLINE_EXEC, runSuite } from '../src/index.ts';

/**
 * Primo tentativo sprecato sul formato (terzo giro reale, 19/12, `docs/evals/2026-12-19_reale_clark.md`): con le
 * consegne reali di Clark rimesse negli errori del tentativo 1 (fonti come stringhe, `selfAssessment` senza
 * `attempt` né `scores`, `memoryWrites[].scope` in italiano senza `body`, `warnings[].detail` mancante), il Runner
 * normalizza ciò che è univoco e ripara il resto con un solo giro fuori dai 3 tentativi di qualità.
 */
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'clark-reale-2026-12-19');
const real = (caseId: string) => readFileSync(join(FIXTURES, `${caseId}.tentativo-3.txt`), 'utf8');

const suite = loadEvalSuite({ agents: ['clark-kent'] });
const clark = suite.agents[0];
if (!clark) throw new Error('clark-kent mancante');
const ids = clark.manifest.eval.rubric.map((c) => c.id);
const GOOD = JSON.stringify({
  scores: Object.fromEntries(ids.map((id) => [id, { score: 4.8, evidence: 'ok' }])),
  fixes: [],
  suggestions: [],
  summary: 'ok',
});

/** Riscrive il blocco `hq-output` di una consegna reale con gli errori di forma del tentativo 1. */
function withFirstAttemptErrors(text: string, mode: 'ricavabile' | 'ambiguo'): string {
  const m = /```json hq-output\n([\s\S]*?)\n```/.exec(text);
  if (!m) throw new Error('blocco hq-output mancante');
  const raw = JSON.parse(m[1] as string) as Record<string, unknown>;
  const sa = raw.selfAssessment as { scores: Record<string, number> };
  raw.selfAssessment =
    mode === 'ricavabile' ? { ...sa.scores, notes: 'voti fuori da scores' } : { notes: 'nessun voto' };
  raw.sources = (raw.sources as Array<{ label: string }>).map((s) => s.label);
  raw.memoryWrites = (raw.memoryWrites as Array<Record<string, unknown>>).map(({ body, ...m }) => ({
    ...m,
    scope: 'cliente',
    testo: body,
  }));
  raw.warnings = (raw.warnings as Array<Record<string, unknown>>).map(({ detail, ...w }) => ({
    ...w,
    message: detail,
  }));
  return `${text.slice(0, m.index)}\`\`\`json hq-output\n${JSON.stringify(raw, null, 2)}\n\`\`\`${text.slice(m.index + m[0].length)}`;
}

async function run(caseId: string, deliveries: (req: ClaudeRunRequest, n: number) => string) {
  const base = createSimulatedResponder(suite);
  const calls: ClaudeRunRequest[] = [];
  let n = 0;
  const exec = new FakeExecutor({
    responder: (req, i): FakeReply => {
      if (req.meta.agentSlug !== 'clark-kent') return base(req, i) as FakeReply;
      calls.push(req);
      if (req.meta.phase === 'critique') return { text: GOOD };
      return { text: deliveries(req, ++n) };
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
  return { calls, result: report.results[0] };
}

describe('consegne reali di Clark con gli errori di forma del primo tentativo', () => {
  for (const caseId of ['clark-01-lotto-tre-recensioni', 'clark-03-injection-in-recensione']) {
    it(`${caseId}: ciò che è univoco si ricava in codice, nessuna riparazione, primo tentativo valutato`, async () => {
      const { calls, result } = await run(caseId, () => withFirstAttemptErrors(real(caseId), 'ricavabile'));
      expect(result?.error).toBeNull();
      expect(result?.agentRun).toMatchObject({ outcome: 'delivered', attempts: 1, qualityPassed: true });
      expect(calls.map((c) => c.meta.phase)).toEqual(['draft', 'critique']);
      // il revisore vede la consegna normalizzata: fonti come oggetti, firma su una riga a sé
      const seen = calls[1]?.prompt ?? '';
      expect(seen).toMatch(/"label": "(Recensioni Google|Contesto del caso)/);
      expect(seen).toContain('\\nLo staff di Palestra Demo"');
      expect(seen).not.toMatch(/[a-z.!] Lo staff di Palestra Demo"/);
    });
  }

  it('clark-01: senza voti ricavabili c’è un solo giro di riparazione, che non consuma un tentativo', async () => {
    const caseId = 'clark-01-lotto-tre-recensioni';
    const { calls, result } = await run(caseId, (_req, n) =>
      n === 1 ? withFirstAttemptErrors(real(caseId), 'ambiguo') : real(caseId),
    );
    expect(result?.error).toBeNull();
    expect(result?.agentRun).toMatchObject({ outcome: 'delivered', attempts: 1 });
    expect(calls.map((c) => c.meta.phase)).toEqual(['draft', 'draft', 'critique']);
    const repair = calls[1];
    expect(repair?.prompt).toMatch(/Correzione del formato \(non è un nuovo tentativo\)/);
    expect(repair?.prompt).toContain('selfAssessment');
    expect(repair?.allowedTools).toEqual([]);
    // niente contesto né rubrica nella richiesta di riparazione: è breve
    expect(repair?.prompt).not.toContain('## Standard di qualità');
    expect(repair?.prompt.length ?? 0).toBeLessThan(calls[0]?.prompt.length ?? 0);
    expect(result?.internalReview?.attempts[0]?.formatRepair).toEqual({
      issues: expect.arrayContaining([expect.stringMatching(/selfAssessment/)]),
      fixed: true,
    });
    // la consegna reale del tentativo 3 è valida così com'è (forma giusta, firma attaccata a parte)
    const out = parseHqOutput(real(caseId), { manifest: clark.manifest, attempt: 3 });
    expect('output' in out).toBe(true);
  });
});
