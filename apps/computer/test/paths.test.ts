import { describe, expect, it } from 'vitest';
import { packagedExecutorOptions, resourcePaths } from '../src/paths.ts';

const norm = (p: string) => p.replace(/\\/g, '/');

describe('percorsi delle risorse e dell esecutore', () => {
  it('nel pacchetto: resources/hq/{agents,playbooks,skills}', () => {
    const p = resourcePaths({ resourcesPath: 'C:/App/resources', repoRoot: '/repo' });
    expect(norm(p.agentsDir)).toBe('C:/App/resources/hq/agents');
    expect(norm(p.playbooksDir)).toBe('C:/App/resources/hq/playbooks');
    expect(norm(p.projectSkillsDir)).toBe('C:/App/resources/hq/skills');
  });

  it('in sviluppo: le cartelle del repository', () => {
    const p = resourcePaths({ resourcesPath: null, repoRoot: '/repo' });
    expect(norm(p.agentsDir)).toBe('/repo/agents');
    expect(norm(p.projectSkillsDir)).toBe('/repo/.claude/skills');
  });

  it('la guardia gira con l eseguibile dell app in modalità Node, sullo script compilato', () => {
    const o = packagedExecutorOptions({
      execPath: 'C:/App/HQ Lab Computer.exe',
      guardScript: 'C:/App/guard.mjs',
    });
    expect(o.guardCommand).toEqual({ command: 'C:/App/HQ Lab Computer.exe', args: ['C:/App/guard.mjs'] });
    expect(o.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  });
});
