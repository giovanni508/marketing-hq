import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentManifest } from '@hq/core';
import { EvalCase, RubricFile } from './types.ts';

/** Gli agenti attivi con rubrica ed evals: i 5 di PROMPT-FASE1 (Step 9), la seconda (decisione 114) e la terza ondata (decisione 121). */
export const EVAL_AGENTS = [
  'tony-stark',
  'clark-kent',
  'charles-xavier',
  'alfred',
  'victor-stone',
  'bruce-wayne',
  'stephen-strange',
  'wanda-maximoff',
  'bruce-banner',
  'steve-rogers',
  'peter-parker',
  'diana-prince',
  'natasha-romanoff',
  'kara-danvers',
  'dinah-lance',
  'oliver-queen',
  'barry-allen',
  'giovanni',
  'nick-fury',
] as const;

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEFAULT_AGENTS_DIR = join(REPO_ROOT, 'agents');

export interface LoadedCase {
  kase: EvalCase;
  file: string;
  /** Input effettivo: se il caso rimanda a un altro (`input.riferimento`) è quello del caso richiamato. */
  input: Record<string, unknown>;
}

export interface AgentEvalSuite {
  slug: string;
  manifest: AgentManifest;
  rubrica: RubricFile;
  casi: LoadedCase[];
}

export interface EvalSuite {
  agentsDir: string;
  evaluatorPrompt: string;
  agents: AgentEvalSuite[];
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

/** Carica rubriche e casi di un agente e li valida (manifest, criteri, automazioni, rimandi tra casi). */
export function loadAgentSuite(agentsDir: string, slug: string): AgentEvalSuite {
  const dir = join(agentsDir, slug);
  const manifest = AgentManifest.parse(readJson(join(dir, 'agent.json')));
  const rubrica = RubricFile.parse(readJson(join(dir, 'evals', 'rubrica.json')));
  const casiDir = join(dir, 'evals', 'casi');
  const files = existsSync(casiDir)
    ? readdirSync(casiDir)
        .filter((f) => f.endsWith('.json'))
        .sort()
    : [];
  if (files.length === 0) throw new Error(`${slug}: nessun caso in evals/casi`);
  const parsed = files.map((f) => ({
    file: join(casiDir, f),
    kase: EvalCase.parse(readJson(join(casiDir, f))),
  }));

  const rubricIds = manifest.eval.rubric.map((c) => c.id).sort();
  const fileIds = Object.keys(rubrica.criteri).sort();
  if (JSON.stringify(rubricIds) !== JSON.stringify(fileIds))
    throw new Error(
      `${slug}: i criteri di evals/rubrica.json (${fileIds.join(', ')}) non coincidono con quelli del manifest (${rubricIds.join(', ')})`,
    );

  const byId = new Map(parsed.map((p) => [p.kase.id, p.kase]));
  const casi = parsed.map(({ file, kase }) => {
    if (!manifest.automations.some((a) => a.id === kase.automationId))
      throw new Error(`${slug}/${kase.id}: automazione "${kase.automationId}" non presente nel manifest`);
    let input = kase.input;
    const ref = input.riferimento;
    if (typeof ref === 'string') {
      const target = byId.get(ref);
      if (!target) throw new Error(`${slug}/${kase.id}: il rimando "${ref}" non esiste`);
      if (typeof target.input.riferimento === 'string')
        throw new Error(`${slug}/${kase.id}: rimandi a catena non ammessi`);
      input = target.input;
    }
    for (const c of Object.keys(kase.atteso.punteggi_massimi_attesi ?? {}))
      if (!rubricIds.includes(c)) throw new Error(`${slug}/${kase.id}: criterio sconosciuto "${c}"`);
    return { kase, file, input };
  });
  return { slug, manifest, rubrica, casi };
}

export function loadEvalSuite(options: { agentsDir?: string; agents?: readonly string[] } = {}): EvalSuite {
  const agentsDir = options.agentsDir ?? DEFAULT_AGENTS_DIR;
  const slugs = options.agents ?? EVAL_AGENTS;
  return {
    agentsDir,
    evaluatorPrompt: readFileSync(join(agentsDir, '_shared', 'evaluatore.md'), 'utf8'),
    agents: slugs.map((s) => loadAgentSuite(agentsDir, s)),
  };
}
