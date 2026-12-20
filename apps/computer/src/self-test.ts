import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface SelfTestResult {
  ok: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
}

export interface SelfTestDeps {
  execPath: string;
  guardScript: string;
  agentsDir: string;
  playbooksDir: string;
  /** Prova che il modulo nativo del portachiavi si carica e risponde (lettura di una voce che non esiste). */
  keyringProbe: () => Promise<string>;
}

/**
 * Prova dell'installazione, senza rete e senza account: i manifest degli agenti ci sono, il portachiavi nativo si
 * carica, la guardia delle azioni parte con l'eseguibile dell'app (`ELECTRON_RUN_AS_NODE=1`) e nega uno strumento
 * non concesso. Si lancia con `HQ Lab Computer.exe --self-test=<file>` (lo usa il workflow prima di consegnare).
 */
export async function runSelfTest(d: SelfTestDeps): Promise<SelfTestResult> {
  const checks: SelfTestResult['checks'] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  try {
    const agents = existsSync(d.agentsDir)
      ? readdirSync(d.agentsDir).filter((n) => existsSync(join(d.agentsDir, n, 'agent.json')))
      : [];
    add('agenti', agents.length > 0, `${agents.length} manifest in ${d.agentsDir}`);
    add('playbook', existsSync(d.playbooksDir), d.playbooksDir);
  } catch (e) {
    add('agenti', false, (e as Error).message);
  }

  try {
    add('portachiavi', true, await d.keyringProbe());
  } catch (e) {
    add('portachiavi', false, (e as Error).message);
  }

  const dir = mkdtempSync(join(tmpdir(), 'hq-selftest-'));
  try {
    const policyFile = join(dir, 'policy.json');
    writeFileSync(policyFile, JSON.stringify({ version: 1, draftId: null, mcpReadTools: [], write: null }));
    const event = {
      hook_event_name: 'PreToolUse',
      tool_name: 'mcp__server__qualcosa',
      tool_input: {},
      tool_use_id: 'selftest',
    };
    const r = spawnSync(d.execPath, [d.guardScript, 'pre', policyFile], {
      input: JSON.stringify(event),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
    });
    const denied = r.status === 0 && /"deny"/.test(r.stdout);
    add(
      'guardia',
      denied,
      denied ? 'nega lo strumento non concesso' : `uscita ${r.status}: ${r.stderr || r.stdout}`,
    );
  } catch (e) {
    add('guardia', false, (e as Error).message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { ok: checks.every((c) => c.ok), checks };
}
