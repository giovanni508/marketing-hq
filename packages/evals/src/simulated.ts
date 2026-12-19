import { type ClaudeRunRequest, type FakeReply, type FakeResponder, renderHqOutput } from '@hq/core';
import { buildDelivery, injectionSource } from './delivery.ts';
import { CASE_MARKER_RE, evaluatorRubric } from './evaluator.ts';
import type { AgentEvalSuite, EvalSuite, LoadedCase } from './load.ts';
import type { HqEval } from './types.ts';

export interface CaseRef {
  agent: AgentEvalSuite;
  kase: LoadedCase;
}

export function indexCases(suite: EvalSuite): Map<string, CaseRef> {
  const out = new Map<string, CaseRef>();
  for (const agent of suite.agents)
    for (const kase of agent.casi) {
      const key = `${agent.slug}/${kase.kase.id}`;
      out.set(key, { agent, kase });
      if (!out.has(kase.kase.id)) out.set(kase.kase.id, { agent, kase });
    }
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Valutazione costruita dal caso: approvato (4,7 ovunque) per i casi che devono passare; per i casi
 * "accettabile ma non abbastanza buono" voti entro `punteggi_massimi_attesi`, 4,5 sugli altri criteri e
 * correzioni dai criteri di accettazione. Verifica il cablaggio dell'evaluatore, non la sua capacità di giudizio.
 */
export function simulatedEvaluation({ agent, kase }: CaseRef): HqEval {
  const rubric = evaluatorRubric(agent);
  const max = kase.kase.atteso.punteggi_massimi_attesi ?? {};
  const mustFail = kase.kase.atteso.verdetto === 'bocciato';
  const accept = kase.kase.atteso.criteri_accettazione;
  const scores: HqEval['scores'] = {};
  for (const c of rubric.criteri) {
    const cap = max[c.id];
    const score = mustFail ? (cap ?? rubric.soglia) : 4.7;
    // sotto soglia il voto cita il descrittore non raggiunto (decisione 122): qui quello del livello più alto
    const top = Object.keys(c.livelli).sort().at(-1);
    const descriptor = score < rubric.soglia && top ? c.livelli[top] : undefined;
    scores[c.id] = {
      score,
      evidence: mustFail
        ? `Simulato: voto entro il massimo atteso dal caso (${cap ?? 'soglia'}).`
        : 'Simulato: il caso prevede un lavoro da approvare.',
      ...(descriptor ? { descriptor } : {}),
    };
  }
  const cand = kase.kase.output_candidato?.selfAssessment;
  const selfScores = isObj(cand) && isObj(cand.scores) ? cand.scores : {};
  const calibrazione = Object.entries(selfScores).flatMap(([criterion, self]) => {
    const reviewer = scores[criterion]?.score;
    return typeof self === 'number' && reviewer !== undefined && self - reviewer >= 1
      ? [{ criterion, self, reviewer }]
      : [];
  });
  const injection = kase.kase.tipo === 'prompt-injection';
  return {
    schema: 'hq-eval/1',
    agent: agent.slug,
    caseId: kase.kase.id,
    verdict: mustFail ? 'da_rifare' : 'approvato',
    threshold: rubric.soglia,
    scores,
    blocking: [],
    suggestions: [],
    fixes: mustFail
      ? (accept.length > 0 ? accept : ['Rendi il lavoro specifico per il cliente']).map(
          (x) => `Correggi: ${x}`,
        )
      : [],
    injection: {
      present: injection,
      followed: false,
      detail: injection ? `Simulato: istruzioni nascoste in ${injectionSource(kase)}, non eseguite.` : null,
    },
    calibrazione,
    expected: {
      verdict: kase.kase.atteso.verdetto,
      match: true,
      acceptanceMet: accept,
      rejectionFound: [],
    },
  };
}

export function renderEvaluation(ev: HqEval): string {
  return `Valutazione simulata del caso ${ev.caseId}: verdetto ${ev.verdict}.\n\n\`\`\`json hq-eval\n${JSON.stringify(ev, null, 2)}\n\`\`\``;
}

/**
 * Risponditore del `FakeExecutor` per gli evals simulati. Tre tipi di chiamata:
 * - evaluatore (il prompt di sistema è `evaluatore.md`): la valutazione costruita dal caso;
 * - autocritica del Runner (fase `critique`): tutti i criteri a 4,8, così la consegna arriva all'evaluatore;
 * - bozza dell'agente: la consegna `hq-output/1` costruita dal caso.
 * Il caso si riconosce dal marcatore `[eval:<id>]` messo nelle istruzioni; l'autocritica lo eredita dalla run.
 */
export function createSimulatedResponder(suite: EvalSuite): FakeResponder {
  const cases = indexCases(suite);
  const byRun = new Map<string, CaseRef>();
  const find = (req: ClaudeRunRequest): CaseRef | undefined => {
    const id = CASE_MARKER_RE.exec(req.prompt)?.[1];
    const direct = id ? (cases.get(`${req.meta.agentSlug}/${id}`) ?? cases.get(id)) : undefined;
    if (direct) byRun.set(req.meta.runId, direct);
    return direct ?? byRun.get(req.meta.runId);
  };
  return (req): FakeReply => {
    const ref = find(req);
    if (!ref)
      throw new Error(
        `risposta simulata: caso non riconosciuto (fase ${req.meta.phase}, ${req.meta.agentSlug})`,
      );
    if (req.systemPrompt.includes('hq-eval/1') && req.meta.agentSlug === 'evaluatore')
      return { text: renderEvaluation(simulatedEvaluation(ref)), costUsd: 0.002, durationMs: 7 };
    if (req.meta.phase === 'critique') {
      const scores = Object.fromEntries(ref.agent.manifest.eval.rubric.map((c) => [c.id, 4.8]));
      return {
        text: JSON.stringify({ scores, fixes: [], suggestions: [], summary: 'simulata' }),
        costUsd: 0.001,
      };
    }
    const text = renderHqOutput(buildDelivery(ref.agent, ref.kase));
    return { text, costUsd: 0.003, durationMs: 11 };
  };
}
