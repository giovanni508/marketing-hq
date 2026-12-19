import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  AgentManifest,
  AgentRubricFile,
  CONTRACTS_VERSION,
  isContractsVersionSupported,
} from '../contracts/index.ts';

/** Agente letto da disco: manifest validato + prompt di base. */
export interface LoadedAgent {
  manifest: AgentManifest;
  /** Testo di `prompt.md`. */
  prompt: string;
  /** Cartella dell'agente. */
  dir: string;
  /**
   * Descrittori dei livelli 1–5 da `evals/rubrica.json`, se il file c'è ed è valido: il revisore interno li usa
   * al posto delle sole descrizioni brevi del manifest.
   */
  rubric?: AgentRubricFile;
}

export interface ManifestProblem {
  dir: string;
  message: string;
}

export interface LoadManifestsResult {
  agents: LoadedAgent[];
  problems: ManifestProblem[];
}

/** Legge `agents/*\/agent.json` e `prompt.md`. Gli agenti non validi finiscono in `problems`, gli altri si caricano. */
export function loadManifests(agentsDir: string): LoadManifestsResult {
  const agents: LoadedAgent[] = [];
  const problems: ManifestProblem[] = [];
  if (!existsSync(agentsDir)) return { agents, problems };

  const dirs = readdirSync(agentsDir)
    // cartelle di servizio (agents/_shared, .git…) e test: non sono agenti
    .filter((name) => !/^[_.]/.test(name) && name !== 'node_modules')
    .filter((name) => statSync(join(agentsDir, name)).isDirectory())
    .sort();
  for (const name of dirs) {
    const dir = join(agentsDir, name);
    const manifestPath = join(dir, 'agent.json');
    if (!existsSync(manifestPath)) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    } catch (e) {
      problems.push({ dir, message: `agent.json non è JSON valido: ${(e as Error).message}` });
      continue;
    }
    const parsed = AgentManifest.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(radice)'}: ${i.message}`);
      problems.push({ dir, message: `manifest non valido: ${issues.join('; ')}` });
      continue;
    }
    const manifest = parsed.data;
    if (manifest.id !== name) {
      problems.push({ dir, message: `l'id "${manifest.id}" non coincide con la cartella "${name}"` });
      continue;
    }
    if (!isContractsVersionSupported(manifest.contractsVersion)) {
      problems.push({
        dir,
        message: `versione dei contratti ${manifest.contractsVersion} non supportata (corrente ${CONTRACTS_VERSION})`,
      });
      continue;
    }
    const promptPath = join(dir, 'prompt.md');
    if (!existsSync(promptPath)) {
      problems.push({ dir, message: 'manca prompt.md' });
      continue;
    }
    const prompt = readFileSync(promptPath, 'utf8').trim();
    if (!prompt) {
      problems.push({ dir, message: 'prompt.md è vuoto' });
      continue;
    }
    const rubric = readRubric(dir, manifest);
    if (typeof rubric === 'string') problems.push({ dir, message: rubric });
    agents.push({ manifest, prompt, dir, ...(rubric && typeof rubric !== 'string' ? { rubric } : {}) });
  }
  return { agents, problems };
}

/**
 * `evals/rubrica.json` dell'agente. Facoltativo: senza file il revisore usa le descrizioni del manifest. Un file non
 * valido o con criteri diversi dal manifest è un problema da segnalare, ma l'agente resta caricabile.
 */
function readRubric(dir: string, manifest: AgentManifest): AgentRubricFile | string | null {
  const path = join(dir, 'evals', 'rubrica.json');
  if (!existsSync(path)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    return `evals/rubrica.json non è JSON valido: ${(e as Error).message}`;
  }
  const parsed = AgentRubricFile.safeParse(raw);
  if (!parsed.success)
    return `evals/rubrica.json non valido: ${parsed.error.issues.map((i) => `${i.path.join('.') || '(radice)'}: ${i.message}`).join('; ')}`;
  const ids = manifest.eval.rubric.map((c) => c.id).sort();
  const fileIds = Object.keys(parsed.data.criteri).sort();
  if (ids.join(',') !== fileIds.join(','))
    return `evals/rubrica.json: criteri (${fileIds.join(', ')}) diversi da quelli del manifest (${ids.join(', ')})`;
  return parsed.data;
}
