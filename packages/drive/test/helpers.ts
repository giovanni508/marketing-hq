import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { LocalFsDrive, type LocalFsDriveOptions } from '../src/index.ts';

const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

export function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'hq-drive-'));
  dirs.push(d);
  return d;
}

export function makeDrive(options: Partial<LocalFsDriveOptions> = {}): LocalFsDrive {
  return new LocalFsDrive({
    rootDir: tmpDir(),
    userName: 'Giovanni',
    userEmail: 'giovanni@example.com',
    ...options,
  });
}
