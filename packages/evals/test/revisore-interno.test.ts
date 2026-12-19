import {
  type ClaudeRunRequest,
  CRITIQUE_SYSTEM,
  FakeExecutor,
  type FakeReply,
  REVIEW_RULES,
  renderHqOutput,
} from '@hq/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildDelivery } from '../src/delivery.ts';
import {
  buildEvaluatorPrompt,
  createSimulatedResponder,
  loadEvalSuite,
  OFFLINE_EXEC,
  renderMarkdown,
  runSuite,
} from '../src/index.ts';

/**
 * Revisore interno del Runner (fase `critique`) negli evals: riceve rubrica con i descrittori e i dati della run,
 * restituisce voti motivati e correzioni che arrivano al tentativo successivo; il report conserva i tentativi.
 */
const suite = loadEvalSuite({ agents: ['clark-kent'] });
const clark = suite.agents[0];
if (!clark) throw new Error('clark-kent mancante');
const CASE = 'clark-01-lotto-tre-recensioni';
const kase = clark.casi.find((c) => c.kase.id === CASE);
if (!kase) throw new Error(CASE);
const ids = clark.manifest.eval.rubric.map((c) => c.id);

/** Contenuto dei blocchi `dati_esterni` la cui origine corrisponde. */
const blocks = (text: string, origin: RegExp): string =>
  [...text.matchAll(/<dati_esterni origine="([^"]*)">\n([\s\S]*?)\n<\/dati_esterni>/g)]
    .filter((m) => origin.test(m[1] ?? ''))
    .map((m) => m[2] ?? '')
    .join('\n');

/** Sotto soglia il voto cita il descrittore del 5 non raggiunto (decisione 123), come chiede il prompt. */
const critiqueReply = (score: (id: string) => number, fixes: string[]): string =>
  JSON.stringify({
    scores: Object.fromEntries(
      ids.map((id) => [
        id,
        {
          score: score(id),
          evidence: `motivazione per ${id}`,
          ...(score(id) < 4.5 ? { descriptor: clark.rubrica.criteri[id]?.['5'] } : {}),
        },
      ]),
    ),
    fixes,
    summary: 'giudizio',
  });

async function runClark(critique: (n: number) => string, deliver?: (req: ClaudeRunRequest) => string) {
  const base = createSimulatedResponder(suite);
  const calls: ClaudeRunRequest[] = [];
  let n = 0;
  const exec = new FakeExecutor({
    responder: (req, i): FakeReply => {
      calls.push(req);
      if (req.meta.agentSlug === 'clark-kent' && req.meta.phase === 'critique')
        return { text: critique(++n) };
      if (deliver && req.meta.agentSlug === 'clark-kent' && req.meta.phase !== 'critique')
        return { text: deliver(req) };
      return base(req, i) as FakeReply;
    },
  });
  const report = await runSuite({
    suite,
    mode: 'simulato',
    executor: exec,
    exec: OFFLINE_EXEC,
    skipCliCheck: true,
    only: { caseId: CASE },
  });
  return { report, calls, result: report.results[0] };
}

type Ran = Awaited<ReturnType<typeof runClark>>;

describe('caso standard di Clark Kent: revisore informato e retroazione', () => {
  const FIX = 'Nella risposta a Paolo (rev_demo_202) cita la sala pesi e il parcheggio pieno dopo le 19';
  let calls: Ran['calls'];
  let result: Ran['result'];
  let report: Ran['report'];
  let critiques: ClaudeRunRequest[];
  let drafts: ClaudeRunRequest[];
  beforeAll(async () => {
    ({ calls, result, report } = await runClark((n) =>
      n === 1
        ? critiqueReply((id) => (id === 'personalizzazione' ? 3.5 : 4.8), [FIX])
        : critiqueReply(() => 4.8, []),
    ));
    critiques = calls.filter((r) => r.meta.agentSlug === 'clark-kent' && r.meta.phase === 'critique');
    drafts = calls.filter((r) => r.meta.agentSlug === 'clark-kent' && r.meta.phase === 'draft');
  });

  it('la consegna passa al secondo tentativo e arriva all’evaluatore', () => {
    expect(result?.error).toBeNull();
    expect(result?.agentRun).toMatchObject({ outcome: 'delivered', attempts: 2, qualityPassed: true });
    expect(critiques).toHaveLength(2);
    expect(critiques[0]?.systemPrompt).toBe(CRITIQUE_SYSTEM);
  });

  it('il revisore riceve i descrittori dei livelli di rubrica.json e la nota', () => {
    const p = critiques[0]?.prompt ?? '';
    for (const id of ids)
      for (const [lvl, text] of Object.entries(clark.rubrica.criteri[id] ?? {}))
        expect(p, `${id} ${lvl}`).toContain(`${lvl}: ${text}`);
    expect(p).toContain(clark.rubrica.nota ?? '');
  });

  it('il revisore riceve i dati della run dentro <dati_esterni>: recensioni, scheda, opzioni', () => {
    const p = critiques[0]?.prompt ?? '';
    const data = blocks(p, /istruzioni e input del lancio|contesto della run/);
    expect(data).toContain('Il pilates del martedì sera con Giulia');
    expect(data).toContain('Due settimane di fila le docce erano fredde');
    expect(data).toContain('info@example.com');
    expect(data).toContain('Lo staff di Palestra Demo');
    const outside = p.replace(/<dati_esterni[\s\S]*?<\/dati_esterni>/g, '');
    expect(outside).not.toContain('docce erano fredde');
    for (const rule of REVIEW_RULES) expect(p).toContain(rule);
  });

  it('al tentativo successivo l’agente riceve voti, motivazioni e la correzione precisa del revisore', () => {
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.prompt).not.toContain('## Revisione');
    const second = drafts[1]?.prompt ?? '';
    expect(second).toContain('## Revisione (tentativo 2)');
    expect(second).toContain(FIX);
    expect(second).toMatch(/personalizzazione: 3\.5 \(sotto soglia\) — motivazione per personalizzazione/);
  });

  it('il report conserva i tentativi del revisore interno con voti e correzioni', () => {
    const rev = result?.internalReview;
    expect(rev?.attempts).toHaveLength(2);
    expect(rev?.attempts[0]).toMatchObject({
      attempt: 1,
      passed: false,
      failed: ['personalizzazione'],
      fixes: [FIX],
      evidence: expect.objectContaining({ personalizzazione: 'motivazione per personalizzazione' }),
    });
    expect(rev?.attempts[0]?.scores?.personalizzazione).toBe(3.5);
    expect(rev?.lastDeliverable).toBeNull();
    expect(renderMarkdown(report)).toContain('Revisore interno');
  });

  it('calibrazione: revisore interno ed evaluatore degli evals ricevono la stessa rubrica, gli stessi dati e le stesse regole', () => {
    const internal = critiques[0]?.prompt ?? '';
    const evaluator = buildEvaluatorPrompt(clark, kase, 'consegna');
    for (const rule of REVIEW_RULES) expect(evaluator, rule).toContain(rule);
    for (const id of ids)
      for (const text of Object.values(clark.rubrica.criteri[id] ?? {})) {
        expect(internal).toContain(text);
        expect(evaluator).toContain(JSON.stringify(text).slice(1, -1));
      }
    for (const r of (kase.input.reviews as Array<{ testo: string }>) ?? []) {
      expect(blocks(evaluator, /contesto del caso/)).toContain(JSON.stringify(r.testo).slice(1, -1));
      expect(blocks(internal, /istruzioni e input/)).toContain(JSON.stringify(r.testo).slice(1, -1));
    }
    // solo l'evaluatore conosce l'atteso del caso
    expect(internal).not.toContain('criteri_accettazione');
    expect(evaluator).toContain('criteri_accettazione');
  });
});

describe('quality_failed: il report salva ultima consegna e giudizi di ogni tentativo', () => {
  let calls: Ran['calls'];
  let result: Ran['result'];
  let report: Ran['report'];
  beforeAll(async () => {
    ({ report, result, calls } = await runClark((n) =>
      critiqueReply(
        (id) => (id === 'fatti-verificati' ? 3 + n * 0.3 : 4.8),
        [`Correzione del tentativo ${n}`],
      ),
    ));
  });

  it('dopo 2 bocciature si passa al modello di escalation, poi quality_failed', () => {
    expect(result?.agentRun?.outcome).toBe('quality_failed');
    const models = calls
      .filter((r) => r.meta.agentSlug === 'clark-kent' && r.meta.phase !== 'critique')
      .map((r) => `${r.meta.phase}:${r.model}`);
    expect(models).toEqual(['draft:sonnet', 'draft:sonnet', 'escalation:opus']);
  });

  it('salva ogni tentativo con voti, motivazioni e correzioni, e l’ultima consegna', () => {
    const rev = result?.internalReview;
    expect(rev?.attempts.map((a) => a.model)).toEqual(['sonnet', 'sonnet', 'opus']);
    expect(rev?.attempts.map((a) => a.fixes[0])).toEqual([
      'Correzione del tentativo 1',
      'Correzione del tentativo 2',
      'Correzione del tentativo 3',
    ]);
    expect(rev?.attempts[2]?.scores?.['fatti-verificati']).toBeCloseTo(3.9);
    expect(rev?.lastDeliverable).toContain('```json hq-output');
    const md = renderMarkdown(report);
    expect(md).toContain('Revisore interno');
    expect(md).toContain('Correzione del tentativo 3');
    expect(md).toMatch(/fatti-verificati 3,9/);
    expect(md).toContain('Ultima consegna');
    expect(md).toContain('json hq-output');
  });
});

describe('avvisi dell’agente con il loro testo', () => {
  let result: Ran['result'];
  let report: Ran['report'];
  beforeAll(async () => {
    ({ result, report } = await runClark(
      () => critiqueReply(() => 4.8, []),
      () => {
        const out = buildDelivery(clark, kase);
        return renderHqOutput({
          ...out,
          warnings: [
            { type: 'dato_da_verificare', source: null, detail: 'Il telefono pubblico non è confermato' },
            { type: 'dato_mancante', source: 'scheda_cliente.orari', detail: 'Mancano gli orari' },
          ],
        });
      },
    ));
  });

  it('un avviso senza fonte mostra il dettaglio, mai "tipo: " vuoto', () => {
    expect(result?.agentRun?.warnings).toEqual([
      'dato_da_verificare: Il telefono pubblico non è confermato',
      'dato_mancante (scheda_cliente.orari): Mancano gli orari',
    ]);
    expect(renderMarkdown(report)).not.toMatch(/dato_da_verificare: (;|$)/m);
  });
});
