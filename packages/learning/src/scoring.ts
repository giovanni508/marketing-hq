import type { Feedback } from '@hq/core';

/**
 * Punteggio di una run da 1 a 5 (come la rubrica di autovalutazione e `runs.score`).
 *
 * Tre componenti, ognuna già su scala 1-5:
 * - `explicit` (peso 0.5): ciò che hanno detto le persone: voto (valore del voto), rifiuto (1),
 *   approvata al primo colpo (5), modificata (4.5 se ritocco leggero, scende fino a 2.5 se riscritta).
 *   Ogni segnale pesa: voto 1, rifiuto 1, modifica 0.8, primo colpo 0.8.
 * - `kpi` (peso 0.3): risultati reali rispetto a un valore di riferimento (benchmark del settore o storico):
 *   rapporto 1 = 3 (in linea), 1.5 o più = 5, 0.5 o meno = 1, lineare in mezzo. Senza riferimento il KPI non conta.
 * - `selfEval` (peso 0.2): media della rubrica di autovalutazione dell'agente.
 *
 * Se manca una componente, i pesi delle altre vengono riscalati. Poi:
 * - penalità di processo (fino a -1): errori dei tool (-0.1 l'uno, max -0.4), tentativi oltre il primo
 *   (-0.2 l'uno, max -0.4), costo sopra il tetto della run (-0.2);
 * - un rifiuto limita il punteggio a 2.0 (il Capo ha detto no: nessuna autovalutazione lo compensa).
 */
export const SCORE_WEIGHTS = { explicit: 0.5, kpi: 0.3, selfEval: 0.2 } as const;
export type ScoreWeights = { explicit: number; kpi: number; selfEval: number };

export const SIGNAL_WEIGHTS = { vote: 1, rejected: 1, edited: 0.8, approved_first_try: 0.8 } as const;
export const PENALTY = {
  perToolError: 0.1,
  maxToolErrors: 0.4,
  perExtraAttempt: 0.2,
  maxAttempts: 0.4,
  overBudget: 0.2,
  maxTotal: 1,
} as const;
export const REJECTION_CAP = 2;

export interface KpiSignal {
  name: string;
  value: number;
  /** Valore di riferimento (benchmark del settore o media storica del cliente). */
  baseline: number | null;
  higherIsBetter: boolean;
}

export interface RunScoreInput {
  /** Punteggi dei criteri della rubrica (1-5) o direttamente la media. */
  selfEval?: number[] | number | null;
  /** Feedback delle persone sulla run e sulle sue bozze. */
  feedback?: Array<Pick<Feedback, 'type' | 'value' | 'diff'>>;
  kpis?: KpiSignal[];
  process?: {
    toolErrors?: number;
    attempts?: number;
    costEur?: number;
    maxCostEur?: number | null;
  };
  weights?: ScoreWeights;
}

export type ScoreComponentKind = 'explicit' | 'kpi' | 'selfEval';

export interface ScoreComponent {
  kind: ScoreComponentKind;
  /** Valore 1-5 della componente. */
  value: number;
  weight: number;
  /** Peso dopo il riscalamento sulle componenti presenti. */
  effectiveWeight: number;
}

export interface RunScore {
  /** 1-5, due decimali. null se non c'è nessun segnale. */
  score: number | null;
  components: ScoreComponent[];
  penalty: number;
  capped: boolean;
  /** low: solo autovalutazione o nessun segnale; medium: due componenti o solo segnali umani; high: segnali umani e KPI. */
  confidence: 'none' | 'low' | 'medium' | 'high';
  /** KPI scartati perché senza valore di riferimento. */
  ignoredKpis: string[];
  notes: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Punteggio 1-5 di un singolo feedback esplicito. */
export function feedbackValue(f: Pick<Feedback, 'type' | 'value' | 'diff'>): number | null {
  switch (f.type) {
    case 'approved_first_try':
      return 5;
    case 'rejected':
      return 1;
    case 'vote':
      return f.value == null ? null : clamp(f.value, 1, 5);
    case 'edited': {
      // se c'è il diff si misura quanto è stato riscritto; altrimenti modifica "media"
      if (!f.diff) return 3.5;
      const removed = f.diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
      const added = f.diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
      const changed = Math.max(added, removed);
      // 1 riga cambiata = ritocco (4.5); 10 o più righe cambiate = riscrittura (2.5)
      return round2(clamp(4.5 - ((changed - 1) / 9) * 2, 2.5, 4.5));
    }
    default:
      return null;
  }
}

/** Punteggio 1-5 di un KPI rispetto al riferimento; null senza riferimento. */
export function kpiValue(k: KpiSignal): number | null {
  if (k.baseline == null || k.baseline === 0 || !Number.isFinite(k.value)) return null;
  const ratio = k.higherIsBetter ? k.value / k.baseline : k.baseline / Math.max(k.value, Number.EPSILON);
  return round2(clamp(3 + ((ratio - 1) / 0.5) * 2, 1, 5));
}

function selfEvalAverage(s: number[] | number | null | undefined): number | null {
  if (s == null) return null;
  const list = Array.isArray(s) ? s : [s];
  if (list.length === 0) return null;
  return clamp(list.reduce((a, b) => a + b, 0) / list.length, 1, 5);
}

export function scoreRun(input: RunScoreInput): RunScore {
  const weights = input.weights ?? SCORE_WEIGHTS;
  const notes: string[] = [];
  const raw: Array<{ kind: ScoreComponentKind; value: number }> = [];

  // esplicito: media pesata dei segnali delle persone
  let num = 0;
  let den = 0;
  let rejected = false;
  for (const f of input.feedback ?? []) {
    const v = feedbackValue(f);
    if (v == null || !(f.type in SIGNAL_WEIGHTS)) continue;
    const w = SIGNAL_WEIGHTS[f.type as keyof typeof SIGNAL_WEIGHTS];
    num += v * w;
    den += w;
    if (f.type === 'rejected') rejected = true;
  }
  if (den > 0) raw.push({ kind: 'explicit', value: round2(num / den) });

  // KPI
  const kpiVals: number[] = [];
  const ignoredKpis: string[] = [];
  for (const k of input.kpis ?? []) {
    const v = kpiValue(k);
    if (v == null) ignoredKpis.push(k.name);
    else kpiVals.push(v);
  }
  if (kpiVals.length > 0)
    raw.push({ kind: 'kpi', value: round2(kpiVals.reduce((a, b) => a + b, 0) / kpiVals.length) });
  if (ignoredKpis.length > 0)
    notes.push(`KPI senza valore di riferimento, non contati: ${ignoredKpis.join(', ')}`);

  const self = selfEvalAverage(input.selfEval);
  if (self != null) raw.push({ kind: 'selfEval', value: round2(self) });

  if (raw.length === 0)
    return {
      score: null,
      components: [],
      penalty: 0,
      capped: false,
      confidence: 'none',
      ignoredKpis,
      notes: [...notes, 'nessun segnale disponibile'],
    };

  const totalWeight = raw.reduce((s, c) => s + weights[c.kind], 0);
  const components: ScoreComponent[] = raw.map((c) => ({
    ...c,
    weight: weights[c.kind],
    effectiveWeight: totalWeight > 0 ? round2(weights[c.kind] / totalWeight) : round2(1 / raw.length),
  }));
  let score =
    totalWeight > 0
      ? raw.reduce((s, c) => s + c.value * weights[c.kind], 0) / totalWeight
      : raw.reduce((s, c) => s + c.value, 0) / raw.length;

  // penalità di processo
  const p = input.process ?? {};
  let penalty = 0;
  if (p.toolErrors && p.toolErrors > 0)
    penalty += Math.min(PENALTY.maxToolErrors, p.toolErrors * PENALTY.perToolError);
  if (p.attempts && p.attempts > 1)
    penalty += Math.min(PENALTY.maxAttempts, (p.attempts - 1) * PENALTY.perExtraAttempt);
  if (p.maxCostEur != null && p.costEur != null && p.costEur > p.maxCostEur) penalty += PENALTY.overBudget;
  penalty = round2(Math.min(PENALTY.maxTotal, penalty));
  if (penalty > 0) notes.push(`penalità di processo: -${penalty}`);
  score -= penalty;

  let capped = false;
  if (rejected && score > REJECTION_CAP) {
    score = REJECTION_CAP;
    capped = true;
    notes.push(`rifiutata da una persona: punteggio limitato a ${REJECTION_CAP}`);
  }
  score = round2(clamp(score, 1, 5));

  const kinds = new Set(raw.map((c) => c.kind));
  const confidence: RunScore['confidence'] =
    kinds.has('explicit') && kinds.has('kpi')
      ? 'high'
      : kinds.has('explicit') || kinds.size >= 2
        ? 'medium'
        : 'low';
  if (confidence === 'low') notes.push('solo autovalutazione: poco affidabile');
  return { score, components, penalty, capped, confidence, ignoredKpis, notes };
}
