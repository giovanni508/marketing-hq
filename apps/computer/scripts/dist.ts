import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `node scripts/dist.ts --win nsis|dir`: bundle, stage ed electron-builder. Senza firma del codice (nessuna spesa): su
 * Windows comparirà SmartScreen. Non pubblica nulla: l'installer resta in `dist/release/`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, '..');
const args = process.argv.slice(2);
const target = args[args.indexOf('--win') + 1] ?? 'nsis';
if (!['nsis', 'dir'].includes(target)) throw new Error('uso: dist.ts --win nsis|dir');

function run(file: string, fileArgs: string[], env: NodeJS.ProcessEnv = process.env): void {
  const r = spawnSync(file, fileArgs, { cwd: appDir, stdio: 'inherit', env });
  if (r.status !== 0) throw new Error(`${file} ${fileArgs.join(' ')} è uscito con ${r.status}`);
}

run(process.execPath, [join(here, 'bundle.ts')]);
run(process.execPath, [join(here, 'stage.ts')]);
const cli = createRequire(join(appDir, 'package.json')).resolve('electron-builder/cli.js');
run(process.execPath, [cli, '--config', 'electron-builder.yml', '--win', target, '--publish', 'never'], {
  ...process.env,
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
});
