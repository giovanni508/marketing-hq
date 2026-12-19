import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ACTIVE_RUN_DIRS,
  cleanupStaleRunDirs,
  createActionGuard,
  markRunDirActive,
  markRunDirDone,
} from '../src/index.ts';

/**
 * Pulizia all'avvio delle cartelle temporanee delle run (decisione 136): solo `hq-run-*` / `hq-guard-*` con il nome
 * di `mkdtemp`, più vecchie della soglia, mai di run in corso, mai altro.
 */
let base: string;
const NOW = new Date('2026-12-19T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);

function makeDir(name: string, ageHours: number, files: Array<{ name: string; ageHours?: number }> = []) {
  const dir = join(base, name);
  mkdirSync(dir);
  for (const f of files) {
    const p = join(dir, f.name);
    writeFileSync(p, 'dati del cliente', { mode: 0o400 });
    chmodSync(p, 0o400);
    const t = hoursAgo(f.ageHours ?? ageHours);
    utimesSync(p, t, t);
  }
  const t = hoursAgo(ageHours);
  utimesSync(dir, t, t);
  return dir;
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'hq-test-pulizia-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

describe('pulizia delle cartelle temporanee delle run', () => {
  it('cancella solo le cartelle delle run abbandonate da più di N ore, anche con file in sola lettura', async () => {
    const oldRun = makeDir('hq-run-Ab12Cd', 30, [{ name: 'system-prompt.txt' }, { name: 'settings.json' }]);
    const oldGuard = makeDir('hq-guard-Zz9Yy8', 10, [{ name: 'policy.json' }]);
    const recent = makeDir('hq-run-Rec3nt', 1, [{ name: 'system-prompt.txt' }]);
    // cartella vecchia ma con un log scritto da poco (guardia ancora viva): resta
    const liveLog = makeDir('hq-guard-L1veLo', 20, [
      { name: 'policy.json' },
      { name: 'guard.log', ageHours: 0.1 },
    ]);
    const other = makeDir('hq-runner-altro', 50);
    const notMkdtemp = makeDir('hq-run-troppolungo', 50);
    writeFileSync(join(base, 'hq-run-F1le00'), 'un file, non una cartella');
    const r = await cleanupStaleRunDirs({ baseDir: base, maxAgeHours: 6, now: NOW });
    expect(r.errors).toEqual([]);
    expect(r.removed.sort()).toEqual([oldGuard, oldRun].sort());
    expect(existsSync(oldRun)).toBe(false);
    expect(existsSync(oldGuard)).toBe(false);
    for (const kept of [recent, liveLog, other, notMkdtemp]) expect(existsSync(kept), kept).toBe(true);
    expect(existsSync(join(base, 'hq-run-F1le00'))).toBe(true);
  });

  it('mai le cartelle di una run in corso (registro del processo o indicate da chi chiama)', async () => {
    const running = makeDir('hq-run-Runn1n', 40, [{ name: 'system-prompt.txt' }]);
    const passed = makeDir('hq-run-Pass3d', 40);
    markRunDirActive(running);
    try {
      const r = await cleanupStaleRunDirs({ baseDir: base, maxAgeHours: 6, now: NOW, activeDirs: [passed] });
      expect(r.removed).toEqual([]);
      expect(r.kept.sort()).toEqual([passed, running].sort());
    } finally {
      markRunDirDone(running);
    }
    expect((await cleanupStaleRunDirs({ baseDir: base, maxAgeHours: 6, now: NOW })).removed).toContain(
      running,
    );
  });

  it('la guardia registra la sua cartella mentre la run è in corso e la toglie alla fine', async () => {
    const g = await createActionGuard(
      { version: 1, draftId: null, mcpReadTools: [], write: null, nonMcpTools: null },
      base,
    );
    expect([...ACTIVE_RUN_DIRS].some((d) => d.endsWith(g.dir.split(/[\\/]/).pop() as string))).toBe(true);
    const r = await cleanupStaleRunDirs({
      baseDir: base,
      maxAgeHours: 0,
      now: new Date(Date.now() + 3600_000),
    });
    expect(r.removed).toEqual([]);
    await g.cleanup();
    expect([...ACTIVE_RUN_DIRS].some((d) => d.includes('hq-guard-'))).toBe(false);
  });

  it('una cartella base illeggibile non fa fallire l’avvio: solo un errore nel resoconto', async () => {
    const r = await cleanupStaleRunDirs({ baseDir: join(base, 'non-esiste') });
    expect(r.removed).toEqual([]);
    expect(r.errors).toHaveLength(1);
  });
});
