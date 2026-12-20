import { join } from 'node:path';
import type { ComputerPaths } from '@hq/runtime/computer';

/** Dove stanno le risorse di sola lettura che il computer legge: nel pacchetto (`resources/hq`) o nel repository. */
export function resourcePaths(options: { resourcesPath: string | null; repoRoot: string }): ComputerPaths {
  if (options.resourcesPath) {
    const base = join(options.resourcesPath, 'hq');
    return {
      agentsDir: join(base, 'agents'),
      playbooksDir: join(base, 'playbooks'),
      projectSkillsDir: join(base, 'skills'),
    };
  }
  return {
    agentsDir: join(options.repoRoot, 'agents'),
    playbooksDir: join(options.repoRoot, 'playbooks'),
    projectSkillsDir: join(options.repoRoot, '.claude', 'skills'),
  };
}

/**
 * Opzioni dell'esecutore delle run per l'app impacchettata. La guardia delle azioni e il browser sono script Node che
 * Claude Code lancia con `process.execPath`: nell'app quello è l'eseguibile di Electron, che si comporta da Node solo
 * con `ELECTRON_RUN_AS_NODE=1` (la variabile va ai processi figli, mai al processo principale). Lo script della guardia
 * è quello compilato (`guard.mjs`), perché Electron non legge i `.ts`.
 */
export function packagedExecutorOptions(options: { execPath: string; guardScript: string }): {
  env: Record<string, string>;
  guardCommand: { command: string; args: string[] };
} {
  return {
    env: { ELECTRON_RUN_AS_NODE: '1' },
    guardCommand: { command: options.execPath, args: [options.guardScript] },
  };
}
