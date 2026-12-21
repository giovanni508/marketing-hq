import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mcpToolPolicies } from '@hq/connectors';
import {
  AgentManifest,
  buildClaudeArgs,
  commandLineLength,
  runSettings,
  toolsForRun,
  WINDOWS_COMMAND_LINE_MAX,
} from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * «spawn ENAMETOOLONG» (decisione 445): la run di Nick Fury per un cliente falliva in 2 s sul PC di Giovanni perché gli
 * elenchi degli strumenti (ogni scrittura e spesa del registro negata con tutti i nomi del suo server) finivano sulla
 * riga di comando: 55.000-100.000 caratteri, oltre il limite di Windows. Ora stanno nel file `--settings`.
 */
const agentsDir = join(dirname(fileURLToPath(import.meta.url)), '../../../agents');
const manifests = readdirSync(agentsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) => {
    try {
      return [AgentManifest.parse(JSON.parse(readFileSync(join(agentsDir, d.name, 'agent.json'), 'utf8')))];
    } catch {
      return [];
    }
  });

// nomi come li riporta `claude mcp list` sul PC di Giovanni (aggiungono varianti agli elenchi)
const REAL = [
  'claude.ai CRM',
  'claude.ai Meta Ads',
  'claude.ai Higgsfield',
  'claude.ai ElevenLabs',
  'hq-memory',
];
const FILES = {
  systemPromptFile: 'C:\\Users\\persona\\AppData\\Local\\Temp\\hq-run-00000000\\system-prompt.txt',
  settingsFile: 'C:\\Users\\persona\\AppData\\Local\\Temp\\hq-run-00000000\\settings.json',
};
const CLAUDE =
  'C:\\Users\\persona\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';

function runOf(slug: string) {
  const manifest = manifests.find((m) => m.id === slug);
  if (!manifest) throw new Error(`manca il manifest di ${slug}`);
  const tools = toolsForRun(manifest, mcpToolPolicies(), {
    realServerNames: REAL,
    guardedReads: { ghl: ['execute_operation'] },
  });
  return {
    tools,
    request: {
      prompt: 'x',
      systemPrompt: 'Sei un agente.',
      model: 'opus',
      allowedTools: tools.allowed,
      disallowedTools: tools.disallowed,
      actionGuard: { policyFile: 'C:\\tmp\\policy.json', logFile: 'C:\\tmp\\guard.log' },
      cwd: 'C:\\Users\\persona\\hq-lab',
      meta: { runId: '00000000-0000-4000-8000-000000000001', agentSlug: slug, phase: 'draft' as const },
    },
  };
}

describe('riga di comando delle run sotto il limite di Windows', () => {
  it('ci sono i manifest veri', () => {
    expect(manifests.map((m) => m.id)).toEqual(expect.arrayContaining(['nick-fury', 'charles-xavier']));
  });

  it('per ogni agente, con gli strumenti veri del registro, la riga resta corta (prima superava il limite)', () => {
    for (const m of manifests) {
      const { request } = runOf(m.id);
      const withFiles = commandLineLength(CLAUDE, buildClaudeArgs(request, {}, null, FILES));
      expect(withFiles, m.id).toBeLessThan(4_000);
      // la prova che il test misura davvero il problema: in linea gli stessi elenchi superano il limite
      const inline = commandLineLength(CLAUDE, buildClaudeArgs(request, {}, null, { systemPromptFile: 'x' }));
      expect(inline, m.id).toBeGreaterThan(WINDOWS_COMMAND_LINE_MAX);
    }
  });

  it('le regole non si perdono: il file delle impostazioni ha tutti i concessi e tutti i negati, e la guardia', () => {
    const { tools, request } = runOf('charles-xavier');
    const args = buildClaudeArgs(request, {}, null, FILES);
    expect(args).not.toContain('--allowedTools');
    // sulla riga restano solo i divieti di base, come seconda difesa
    const denyOnLine = args[args.indexOf('--disallowedTools') + 1] ?? '';
    expect(denyOnLine).toContain('Bash');
    expect(denyOnLine.length).toBeLessThan(400);
    const settings = runSettings(
      request,
      {},
      { syncClaudeAiPlugins: false, enabledPlugins: { 'x@y': false } },
    ) as {
      permissions: { allow: string[]; deny: string[] };
      hooks: Record<string, unknown>;
      enabledPlugins: Record<string, boolean>;
    };
    expect(settings.permissions.allow).toEqual(tools.allowed);
    expect(settings.permissions.deny).toEqual(expect.arrayContaining([...tools.disallowed, 'Bash', 'Write']));
    expect(Object.keys(settings.hooks)).toEqual(['PreToolUse', 'PostToolUse', 'SessionStart']);
    expect(settings.enabledPlugins).toEqual({ 'x@y': false });
    // nessun concesso è anche negato
    for (const t of settings.permissions.allow) expect(settings.permissions.deny).not.toContain(t);
  });

  it('una risposta senza strumenti non concede nulla, nega i divieti di base', () => {
    const { request } = runOf('nick-fury');
    const settings = runSettings({ ...request, noTools: true }) as {
      permissions: { allow?: string[]; deny: string[] };
    };
    expect(settings.permissions.allow).toBeUndefined();
    expect(settings.permissions.deny).toEqual(
      expect.arrayContaining(['Bash', 'PowerShell', 'Write', 'Edit']),
    );
  });
});
