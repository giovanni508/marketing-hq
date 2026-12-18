import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SUPABASE_DIR } from '../paths.ts';
import { generateDemoSeedSql, generateSeedSql, SEED_FILES } from './generate.ts';

writeFileSync(join(SUPABASE_DIR, SEED_FILES.base), generateSeedSql());
writeFileSync(join(SUPABASE_DIR, SEED_FILES.demo), generateDemoSeedSql());
console.log(`Seed scritti in ${SUPABASE_DIR}: ${SEED_FILES.base}, ${SEED_FILES.demo}`);
