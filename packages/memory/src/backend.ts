import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { memoryEntries, pilotClient } from '@hq/core/fixtures';
import { createClient } from '@supabase/supabase-js';
import type { McpEnv } from './config.ts';
import { MemoryError } from './errors.ts';
import { InMemoryMemoryRepository } from './in-memory-repository.ts';
import { MemoryService } from './service.ts';
import { FileLessonStore, staticClients } from './sim.ts';
import { supabaseClientDirectory, supabaseLessonProposer } from './supabase-extras.ts';
import { SupabaseMemoryRepository } from './supabase-repository.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * Sceglie il backend dalle variabili d'ambiente.
 * - `HQ_MODE=simulated` (o nessuna variabile Supabase): memoria su file in `workspace/memory-sim/`, con le voci di esempio.
 * - altrimenti Supabase con la sessione della persona: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `HQ_SUPABASE_ACCESS_TOKEN`.
 *   La chiave service-role non si usa mai qui.
 */
export function createServiceFromEnv(env: McpEnv): {
  service: MemoryService;
  mode: 'simulated' | 'supabase';
} {
  const url = env.SUPABASE_URL;
  const simulated = env.HQ_MODE === 'simulated' || (!url && env.HQ_MODE !== 'live');
  if (simulated) {
    const dir = env.HQ_MEMORY_DIR ?? join(REPO_ROOT, 'workspace', 'memory-sim');
    const file = join(dir, 'memory.json');
    const memory = new InMemoryMemoryRepository({ filePath: file });
    memory.seed(memoryEntries);
    return {
      mode: 'simulated',
      service: new MemoryService({
        memory,
        learning: new FileLessonStore(join(dir, 'lessons.json')),
        clients: staticClients([pilotClient]),
      }),
    };
  }
  const anon = env.SUPABASE_ANON_KEY;
  const token = env.HQ_SUPABASE_ACCESS_TOKEN;
  if (!url || !anon || !token)
    throw new MemoryError(
      'invalid_input',
      'per Supabase servono SUPABASE_URL, SUPABASE_ANON_KEY e HQ_SUPABASE_ACCESS_TOKEN',
    );
  const db = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    mode: 'supabase',
    service: new MemoryService({
      memory: new SupabaseMemoryRepository(db),
      learning: supabaseLessonProposer(db),
      clients: supabaseClientDirectory(db),
    }),
  };
}

/** Voci di esempio per la modalità simulata (le stesse delle fixture). */
export const SIMULATED_SEED = memoryEntries;
