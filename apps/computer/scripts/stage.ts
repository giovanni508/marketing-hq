import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appConfigFromEnv, serializeAppConfig } from '../src/build-config.ts';
import { pngToIco, renderIcon } from '../src/icons.ts';

/**
 * Prepara la cartella da dare a electron-builder (`dist/stage/`):
 *   app/        main.mjs, guard.mjs, preload.cjs, ui/ e il modulo nativo del portachiavi (node_modules/@napi-rs)
 *   resources/  config.json (valori PUBBLICI dalle variabili d'ambiente della build, mai nel repository), e hq/ con
 *               manifest e prompt degli agenti, playbook e skill di progetto che il computer legge
 *   build/      icone (generate dal codice)
 * Senza le variabili pubbliche la build si ferma: un installer senza configurazione non servirebbe a nessuno.
 */
const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, '..');
const repo = join(appDir, '..', '..');
const stage = join(appDir, 'dist', 'stage');
const dist = join(appDir, 'dist', 'bundle');

if (!existsSync(join(dist, 'main.mjs')))
  throw new Error('manca dist/: esegui prima "pnpm --filter @hq/computer bundle"');

// configurazione pubblica (e rifiuto della chiave service role)
const config = appConfigFromEnv(process.env);

rmSync(stage, { recursive: true, force: true });
const app = join(stage, 'app');
const res = join(stage, 'resources');
const build = join(stage, 'build');
for (const d of [app, res, build]) mkdirSync(d, { recursive: true });

// --- app
const own = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as { version: string };
const version = (process.env.HQ_COMPUTER_VERSION?.trim() || own.version)
  .replace(/^computer-v/, '')
  .replace(/^v/, '');
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`versione non valida: ${version}`);
writeFileSync(
  join(app, 'package.json'),
  `${JSON.stringify(
    {
      name: 'hq-lab-computer',
      productName: 'HQ Lab Computer',
      version,
      description: 'Il computer di HQ Lab: fa lavorare gli agenti con il tuo Claude Code',
      author: 'HQ Lab',
      main: 'main.mjs',
      type: 'module',
    },
    null,
    2,
  )}\n`,
);
for (const f of ['main.mjs', 'guard.mjs', 'preload.cjs']) cpSync(join(dist, f), join(app, f));
cpSync(join(dist, 'ui'), join(app, 'ui'), { recursive: true });

// modulo nativo del portachiavi: il pacchetto e il suo binario per questa piattaforma (pnpm li tiene in cartelle sorelle)
const requireFromDrive = createRequire(join(repo, 'packages', 'drive', 'package.json'));
const keyringDir = dirname(realpathSync(requireFromDrive.resolve('@napi-rs/keyring/package.json')));
const scopeDir = dirname(keyringDir);
const nativeTarget = join(app, 'node_modules', '@napi-rs');
mkdirSync(nativeTarget, { recursive: true });
let copiedNative = 0;
for (const name of readdirSync(scopeDir)) {
  if (!name.startsWith('keyring')) continue;
  cpSync(realpathSync(join(scopeDir, name)), join(nativeTarget, name), {
    recursive: true,
    dereference: true,
  });
  copiedNative++;
}
const hasBinary = readdirSync(nativeTarget).some(
  (n) =>
    existsSync(join(nativeTarget, n)) && readdirSync(join(nativeTarget, n)).some((f) => f.endsWith('.node')),
);
if (!hasBinary) throw new Error('nessun binario nativo del portachiavi trovato: la build non funzionerebbe');

// --- risorse
writeFileSync(join(res, 'config.json'), serializeAppConfig(config));
const hq = join(res, 'hq');
const agentsOut = join(hq, 'agents');
let agents = 0;
for (const name of readdirSync(join(repo, 'agents')).sort()) {
  if (/^[_.]/.test(name) || name === 'node_modules' || name === 'test') continue;
  const src = join(repo, 'agents', name);
  if (!statSync(src).isDirectory() || !existsSync(join(src, 'agent.json'))) continue;
  mkdirSync(join(agentsOut, name), { recursive: true });
  for (const f of ['agent.json', 'prompt.md']) cpSync(join(src, f), join(agentsOut, name, f));
  const rubric = join(src, 'evals', 'rubrica.json');
  if (existsSync(rubric)) {
    mkdirSync(join(agentsOut, name, 'evals'), { recursive: true });
    cpSync(rubric, join(agentsOut, name, 'evals', 'rubrica.json'));
  }
  agents++;
}
if (agents === 0) throw new Error('nessun agente trovato in agents/');
cpSync(join(repo, 'playbooks'), join(hq, 'playbooks'), { recursive: true });
if (existsSync(join(repo, '.claude', 'skills')))
  cpSync(join(repo, '.claude', 'skills'), join(hq, 'skills'), { recursive: true });

// --- icone
const sizes = [16, 32, 48, 64, 128, 256];
writeFileSync(join(build, 'icon.ico'), pngToIco(sizes.map((size) => ({ size, png: renderIcon(size) }))));
writeFileSync(join(build, 'icon.png'), renderIcon(512));

console.log(`stage pronto: ${agents} agenti, ${copiedNative} pacchetti nativi, versione ${version}`);
