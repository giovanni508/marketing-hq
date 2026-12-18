import { CLASSIFICATION_AUTO_APPLY_THRESHOLD, type SectorNode } from '@hq/core';
import { DEFAULT_KEYWORDS, FIELD_WEIGHTS } from './keywords.ts';
import { countPhrase, normalize } from './text.ts';
import type { ClientProfile, SectorClassification, SectorClassifier, SectorScore } from './types.ts';

/** Parametri di calibrazione (documentati qui perché determinano la soglia dell'80%). */
export const HEURISTIC = {
  /** confidenza = punteggio / (punteggio + K): con K = 3, un punteggio di 12 vale 0.80. */
  saturation: 3,
  /** Un settore secondario deve avere almeno questa quota del punteggio del principale... */
  secondaryMinRatio: 0.4,
  /** ...e almeno questa confidenza. */
  secondaryMinConfidence: 0.3,
  maxSecondary: 2,
  /** Ambiguità: la confidenza del principale scende fino al 35% in proporzione al rapporto con il secondo. */
  ambiguityPenalty: 0.35,
  /** Ripetizioni dello stesso indizio: 1, poi +0.5, poi +0.25 (non di più). */
  repeatFactors: [1, 0.5, 0.25],
} as const;

const STOP_WORDS = new Set([
  'di',
  'del',
  'della',
  'dei',
  'delle',
  'e',
  'ed',
  'per',
  'con',
  'the',
  'and',
  'servizi',
  'altro',
  'altri',
]);

function customKeywords(node: SectorNode): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (text: string, weight: number) => {
    for (const w of normalize(text).trim().split(' '))
      if (w.length >= 4 && !STOP_WORDS.has(w)) out[w] = Math.max(out[w] ?? 0, weight);
  };
  add(node.name, 2);
  if (node.description) add(node.description, 1);
  return out;
}

type Field = keyof typeof FIELD_WEIGHTS;

function fieldTexts(p: ClientProfile): Array<{ field: Field; text: string }> {
  const raw: Array<[Field, string]> = [
    ['name', p.name],
    ['services', (p.services ?? []).join(' . ')],
    ['description', p.description ?? ''],
    ['adTexts', (p.adTexts ?? []).join(' . ')],
    ['websiteText', [p.website ?? '', p.websiteText ?? ''].join(' . ')],
  ];
  return raw.map(([field, text]) => ({ field, text: normalize(text) }));
}

export interface HeuristicOptions {
  /** Parole chiave aggiuntive o sostitutive per slug (es. dai playbook di settore). */
  keywords?: Record<string, Record<string, number>>;
}

/** Classificatore locale a parole chiave: gratuito e istantaneo, serve da prima stima e da controllo del classificatore LLM. */
export class HeuristicClassifier implements SectorClassifier {
  private readonly keywords: Record<string, Record<string, number>>;

  constructor(options: HeuristicOptions = {}) {
    this.keywords = { ...DEFAULT_KEYWORDS, ...(options.keywords ?? {}) };
  }

  async classify(profile: ClientProfile, taxonomy: SectorNode[]): Promise<SectorClassification> {
    return this.classifySync(profile, taxonomy);
  }

  classifySync(profile: ClientProfile, taxonomy: SectorNode[]): SectorClassification {
    const fields = fieldTexts(profile);
    const scored: Array<{ node: SectorNode; score: number; hits: string[] }> = [];
    for (const node of taxonomy) {
      const kw = this.keywords[node.slug] ?? customKeywords(node);
      let score = 0;
      const hits: string[] = [];
      for (const [phrase, weight] of Object.entries(kw)) {
        const needle = normalize(phrase);
        let best = 0;
        for (const { field, text } of fields) {
          const n = countPhrase(text, needle);
          if (n === 0) continue;
          let s = 0;
          for (let i = 0; i < n && i < HEURISTIC.repeatFactors.length; i++)
            s += HEURISTIC.repeatFactors[i] as number;
          best += s * weight * FIELD_WEIGHTS[field];
        }
        if (best > 0) {
          score += best;
          hits.push(phrase.trim());
        }
      }
      if (score > 0) scored.push({ node, score, hits });
    }
    scored.sort((a, b) => b.score - a.score || a.node.slug.localeCompare(b.node.slug));

    // un settore "padre" non si somma ai suoi figli: se un figlio è tra i candidati, il padre è implicito
    const present = new Set(scored.map((s) => s.node.id));
    const candidates = scored.filter(
      (s) => !taxonomy.some((n) => n.parentId === s.node.id && present.has(n.id)),
    );

    const top = candidates[0];
    if (!top)
      return { sectors: [], rationale: 'nessun indizio riconosciuto nel profilo', source: 'heuristic' };

    const conf = (s: number) => s / (s + HEURISTIC.saturation);
    const second = candidates[1];
    const ratio = second ? second.score / top.score : 0;
    const primaryConfidence = round(conf(top.score) * (1 - HEURISTIC.ambiguityPenalty * ratio));
    const sectors: SectorScore[] = [{ slug: top.node.slug, confidence: primaryConfidence, isPrimary: true }];
    for (const c of candidates.slice(1)) {
      if (sectors.length - 1 >= HEURISTIC.maxSecondary) break;
      const cc = round(conf(c.score));
      if (c.score / top.score >= HEURISTIC.secondaryMinRatio && cc >= HEURISTIC.secondaryMinConfidence)
        sectors.push({ slug: c.node.slug, confidence: cc, isPrimary: false });
    }
    const why = candidates
      .slice(0, sectors.length)
      .map((c) => `${c.node.name}: ${c.hits.slice(0, 6).join(', ')}`)
      .join('; ');
    return { sectors, rationale: `parole chiave trovate, ${why}`, source: 'heuristic' };
  }
}

const round = (v: number) => Math.round(v * 100) / 100;

export { CLASSIFICATION_AUTO_APPLY_THRESHOLD };
