// Azzera la modalità simulata: database PGlite, Drive simulato e opzioni salvate (cartella `workspace/` alla radice).
// Uso: pnpm --filter @hq/web sim:reset   (fermare prima il server di sviluppo)
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ws = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'workspace');
// il server tiene `workspace/pglite.lock` con il suo pid: azzerare il database sotto un server attivo lo rovina
const lock = join(ws, 'pglite.lock');
if (existsSync(lock)) {
  const pid = Number.parseInt(readFileSync(lock, 'utf8'), 10);
  let running = false;
  try {
    process.kill(pid, 0);
    running = true;
  } catch (e) {
    running = e.code === 'EPERM';
  }
  if (Number.isInteger(pid) && pid > 0 && running) {
    console.error(`il server (pid ${pid}) ha ancora aperto workspace/pglite: fermalo prima di azzerare`);
    process.exit(1);
  }
}
for (const p of ['pglite', 'pglite.lock', 'drive-sim', 'web-state.json']) {
  rmSync(join(ws, p), { recursive: true, force: true });
  console.log(`rimosso workspace/${p}`);
}
