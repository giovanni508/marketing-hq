import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeExecutor, MemoryDriveClient } from '@hq/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalRuntime } from '../src/index.ts';

/** L'avvio del runtime pulisce le cartelle temporanee delle run rimaste (decisione 136), senza bloccare nulla. */
let base: string | null = null;
afterEach(() => {
  if (base) rmSync(base, { recursive: true, force: true });
  base = null;
});

describe('createLocalRuntime: pulizia all’avvio', () => {
  it('cancella le cartelle hq-run-* abbandonate e lascia quelle recenti', async () => {
    base = mkdtempSync(join(tmpdir(), 'hq-test-avvio-'));
    const old = join(base, 'hq-run-0ld0ld');
    const fresh = join(base, 'hq-run-Fr3sh0');
    mkdirSync(old);
    mkdirSync(fresh);
    const t = new Date(Date.now() - 48 * 3600_000);
    utimesSync(old, t, t);
    const rt = createLocalRuntime({
      store: {} as never,
      drive: new MemoryDriveClient(),
      agents: { get: () => undefined },
      executor: new FakeExecutor(),
      skipCliCheck: true,
      chatNarrator: false,
      cleanupTempDirs: { baseDir: base },
    });
    const report = await rt.tempCleanup;
    expect(report?.removed).toEqual([old]);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  it('disattivabile (test, evals)', async () => {
    const rt = createLocalRuntime({
      store: {} as never,
      drive: new MemoryDriveClient(),
      agents: { get: () => undefined },
      executor: new FakeExecutor(),
      skipCliCheck: true,
      chatNarrator: false,
      cleanupTempDirs: false,
    });
    expect(await rt.tempCleanup).toBeNull();
  });
});
