import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TABLE_TOPICS, tablesForTopic, topicsOfEventType } from './realtime-topics.ts';
import type { Topic } from './source.ts';

const MIGRATIONS = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'supabase',
  'migrations',
);

/** Le tabelle che le migrazioni aggiungono alla publication `supabase_realtime`. */
function publishedTables(): string[] {
  const out: string[] = [];
  for (const f of readdirSync(MIGRATIONS)
    .filter((x) => x.endsWith('.sql'))
    .sort()) {
    const sql = readFileSync(join(MIGRATIONS, f), 'utf8');
    for (const m of sql.matchAll(/alter publication supabase_realtime add table([^;]+);/gi))
      for (const t of (m[1] as string).matchAll(/public\.([a-z_]+)/g)) out.push(t[1] as string);
  }
  return out;
}

const ALL_TOPICS: Topic[] = [
  'presence',
  'activity',
  'agents',
  'drafts',
  'connectors',
  'wall',
  'runs',
  'clients',
  'settings',
  'memory',
  'chat',
  'chatRead',
  'telegram',
  'style',
  'claudeCode',
];

describe('tabelle → argomenti del tempo reale', () => {
  it('ogni tabella della publication ha i suoi argomenti (e viceversa), tranne run_events che segue il Live', () => {
    const published = new Set(publishedTables());
    published.delete('run_events');
    expect([...published].sort()).toEqual(Object.keys(TABLE_TOPICS).sort());
  });
  it('ogni argomento delle schermate arriva da almeno una tabella', () => {
    for (const t of ALL_TOPICS) expect(tablesForTopic(t).length, t).toBeGreaterThan(0);
  });
  it('esempi: una bozza ricarica bozze, agenti e muro; un messaggio solo la chat; un "letto" solo i non letti', () => {
    expect(TABLE_TOPICS.drafts).toEqual(['drafts', 'agents', 'wall']);
    expect(tablesForTopic('chat')).toEqual(['chat_messages']);
    expect(tablesForTopic('chatRead')).toEqual(['chat_reads']);
    expect(tablesForTopic('settings')).toContain('workspace_invites');
  });
  it('gli eventi del bus dei computer (canale privato) → argomenti, come in simulazione', () => {
    expect(topicsOfEventType('run.progress')).toEqual(['runs', 'agents', 'wall']);
    expect(topicsOfEventType('draft.created')).toContain('drafts');
    expect(topicsOfEventType('chat.message_posted')).toEqual(['chat']);
    expect(topicsOfEventType('client.created')).toEqual(['activity']);
  });
});
