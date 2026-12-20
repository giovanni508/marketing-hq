import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SUPABASE_DIR } from '../paths.ts';
import { bundleMigrations } from './bundle.ts';

/** `pnpm db:bundle [--da <versione>]` → `supabase/dist/schema.sql` (fuori da git: `dist/` è nel .gitignore). */
const args = process.argv.slice(2);
const i = args.indexOf('--da');
const from = i >= 0 ? (args[i + 1] ?? null) : null;
const { sql, included } = bundleMigrations({ from });
const dir = join(SUPABASE_DIR, 'dist');
mkdirSync(dir, { recursive: true });
const out = join(dir, 'schema.sql');
writeFileSync(out, sql);
console.log(`${included.length} migrazioni in ${out}`);
console.log(`da ${included[0]} a ${included.at(-1)}`);
console.log(
  "Incollalo nell'SQL editor di Supabase ed esegui. Dopo il primo accesso all'app: insert into private.platform_admins (user_id) select id from auth.users where email = '…';",
);
