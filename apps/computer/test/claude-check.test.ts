import { describe, expect, it } from 'vitest';
import { candidateClaudePaths, checkClaude, claudeCandidates, type ExecLike } from '../src/claude-check.ts';

type Reply = { stdout: string } | Error;
function fakeExec(replies: Record<string, Reply>, calls: string[] = []): ExecLike {
  return async (file, args) => {
    const key = `${file} ${args.join(' ')}`;
    calls.push(key);
    const r = replies[key];
    if (!r) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    if (r instanceof Error) throw r;
    return { stdout: r.stdout, stderr: '' };
  };
}

const base = {
  env: {} as Record<string, string | undefined>,
  platform: 'win32' as const,
  home: 'C:\\Users\\Anna',
  exists: () => false,
};

describe('verifica di Claude Code', () => {
  it('pronto: installato, versione sufficiente, collegato al piano', async () => {
    const calls: string[] = [];
    const r = await checkClaude({
      ...base,
      exec: fakeExec(
        {
          'claude --version': { stdout: '2.1.332 (Claude Code)\n' },
          'claude auth status': { stdout: '{"loggedIn":true,"authMethod":"claude.ai"}' },
        },
        calls,
      ),
    });
    expect(r).toMatchObject({ state: 'ok', version: '2.1.332', binary: 'claude' });
    // solo versione e stato di accesso: nessun comando che legga credenziali
    expect(calls).toEqual(['claude --version', 'claude auth status']);
  });

  it('non installato: nessun candidato risponde', async () => {
    const r = await checkClaude({ ...base, exec: fakeExec({}) });
    expect(r.state).toBe('missing');
    expect(r.binary).toBeNull();
  });

  it('troppo vecchio: dice quale versione serve', async () => {
    const r = await checkClaude({ ...base, exec: fakeExec({ 'claude --version': { stdout: '2.0.5' } }) });
    expect(r.state).toBe('too_old');
    expect(r.message).toMatch(/2\.1\.295/);
  });

  it('versione illeggibile', async () => {
    const r = await checkClaude({ ...base, exec: fakeExec({ 'claude --version': { stdout: 'boh' } }) });
    expect(r.state).toBe('unreadable');
  });

  it('non collegato al piano: anche se il comando esce con errore ma stampa il JSON', async () => {
    const err = Object.assign(new Error('exit 1'), { stdout: '{"loggedIn":false}' });
    const r = await checkClaude({
      ...base,
      exec: fakeExec({ 'claude --version': { stdout: '2.1.332' }, 'claude auth status': err }),
    });
    expect(r.state).toBe('not_logged_in');
  });

  it('stato di accesso illeggibile = non collegato (si fallisce chiusi)', async () => {
    const r = await checkClaude({
      ...base,
      exec: fakeExec({ 'claude --version': { stdout: '2.1.332' }, 'claude auth status': { stdout: 'x' } }),
    });
    expect(r.state).toBe('not_logged_in');
  });

  it('HQ_CLAUDE_BIN, se impostato, è l unico eseguibile provato', async () => {
    const calls: string[] = [];
    const r = await checkClaude({
      ...base,
      env: { HQ_CLAUDE_BIN: 'D:\\strumenti\\claude.exe' },
      exists: () => true,
      exec: fakeExec({}, calls),
    });
    expect(r.state).toBe('missing');
    expect(calls).toEqual(['D:\\strumenti\\claude.exe --version']);
  });

  it('se il PATH non lo conosce ancora prova i percorsi abituali che esistono', async () => {
    const found = 'C:\\Users\\Anna\\.local\\bin\\claude.exe';
    const r = await checkClaude({
      ...base,
      exists: (p) => p === found,
      exec: fakeExec({
        [`${found} --version`]: { stdout: '2.1.400' },
        [`${found} auth status`]: { stdout: '{"loggedIn":true}' },
      }),
    });
    expect(r).toMatchObject({ state: 'ok', binary: found });
  });

  it('i percorsi abituali dipendono dalla piattaforma', () => {
    expect(
      candidateClaudePaths({ APPDATA: 'C:\\A' }, 'win32', 'C:\\H').some((p) => /claude\.cmd$/.test(p)),
    ).toBe(true);
    expect(candidateClaudePaths({}, 'darwin', '/Users/a')).toContain('/opt/homebrew/bin/claude');
    expect(claudeCandidates({ ...base, exists: () => false })).toEqual(['claude']);
  });
});
