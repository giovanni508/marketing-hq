// Azzera la modalità simulata: database PGlite, Drive simulato e opzioni salvate (cartella `workspace/` alla radice).
// Uso: pnpm --filter @hq/web sim:reset   (fermare prima il server di sviluppo)
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ws = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'workspace');
for (const p of ['pglite', 'drive-sim', 'web-state.json']) {
  rmSync(join(ws, p), { recursive: true, force: true });
  console.log(`rimosso workspace/${p}`);
}
