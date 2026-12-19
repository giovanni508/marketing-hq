import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error: modulo .mjs senza tipi
import { collect, sync } from '../../../supabase/functions/sync-shared.mjs';
import * as edge from '../src/edge.ts';

/**
 * Le Edge Function riusano il core copiandolo (`supabase/functions/sync-shared.mjs`): qui si verifica che la copia
 * sia completa e leggibile da Deno (niente `node:*`, niente dipendenze fuori dall'import map).
 */
const out = mkdtempSync(join(tmpdir(), 'hq-edge-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));

describe('copia del core per le Edge Function', () => {
  it('nessun problema: niente node:*, niente import fuori dall’import map, nessun file che esce dal pacchetto', () => {
    expect(collect().problems).toEqual([]);
  });

  it('copia il bot, i contratti, lo store del bot e il gateway di Supabase', () => {
    const r = sync({ outDir: out }) as { copied: string[]; problems: string[] };
    expect(r.problems).toEqual([]);
    for (const f of [
      'core/edge.ts',
      'core/telegram/bot.ts',
      'core/telegram/bot-api.ts',
      'core/telegram/webhook.ts',
      'core/contracts/telegram.ts',
      'db/telegram.ts',
      'db/supabase-gateway.ts',
      'db/gateway.ts',
      'db/mappers.ts',
    ])
      expect(r.copied).toContain(f);
    // il resto del core (runner, gate, coda…) non serve a Deno e non viene copiato
    expect(r.copied.some((f) => f.includes('executor/') || f.includes('scheduler/'))).toBe(false);
  });

  it('i nomi che lo store del bot importa da @hq/core (valori) sono tutti esportati da edge.ts', () => {
    const src = readFileSync(join(REPO, 'packages/db/src/store/telegram.ts'), 'utf8');
    const block = /import\s*\{([^}]*)\}\s*from\s*'@hq\/core'/.exec(src)?.[1] ?? '';
    const values = block
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('type '));
    expect(values.length).toBeGreaterThan(3);
    for (const v of values) expect(Object.keys(edge), v).toContain(v);
  });

  it('le funzioni non contengono segreti scritti nel codice e verificano l’header prima di toccare il DB', () => {
    const webhook = readFileSync(join(REPO, 'supabase/functions/telegram-webhook/index.ts'), 'utf8');
    const outbox = readFileSync(join(REPO, 'supabase/functions/telegram-outbox/index.ts'), 'utf8');
    for (const s of [webhook, outbox]) {
      expect(s).not.toMatch(/\d{6,}:[A-Za-z0-9_-]{30,}/);
      expect(s).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}/);
    }
    expect(webhook).toContain('TELEGRAM_WEBHOOK_SECRET');
    expect(webhook).toContain('getBot().handleUpdate');
    expect(outbox).toContain('TELEGRAM_OUTBOX_SECRET');
  });
});
