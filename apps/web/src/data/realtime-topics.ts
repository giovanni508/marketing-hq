import type { Topic } from './source.ts';

/**
 * Tempo reale in produzione (decisione 216): ogni tabella della publication `supabase_realtime` dice quali argomenti
 * delle schermate ricaricare. `postgres_changes` rispetta le RLS: ognuno riceve solo le righe che può leggere.
 * Le tabelle sono quelle delle migrazioni 000400 (realtime), 001300 (chat), 001900 (Telegram) e 000400/600/700 di
 * produzione; tutte hanno `workspace_id`, su cui si filtra.
 */
export const TABLE_TOPICS: Readonly<Record<string, readonly Topic[]>> = {
  runs: ['runs', 'agents', 'wall'],
  drafts: ['drafts', 'agents', 'wall'],
  job_queue: ['runs', 'agents'],
  presence: ['presence'],
  activity_feed: ['activity'],
  client_agents: ['clients', 'agents'],
  client_automations: ['clients', 'agents'],
  connector_status: ['connectors', 'wall'],
  devices: ['connectors', 'settings'],
  drive_files: ['clients'],
  memory_entries: ['memory'],
  lessons: ['memory'],
  social_plans: ['agents'],
  social_posts: ['agents'],
  cost_ledger: ['wall'],
  chat_messages: ['chat'],
  chat_reads: ['chatRead'],
  telegram_groups: ['telegram'],
  telegram_user_links: ['telegram'],
  clients: ['clients', 'agents'],
  members: ['settings', 'presence'],
  client_assignments: ['settings', 'clients'],
  client_sectors: ['clients'],
  client_accounts: ['clients', 'connectors'],
  client_researches: ['clients'],
  drive_folders: ['clients'],
  workspace_settings: ['settings'],
  workspace_invites: ['settings'],
  agent_options: ['agents'],
  client_agent_options: ['agents'],
  client_imports: ['clients', 'imports', 'memory'],
  client_import_items: ['imports'],
  device_inventory: ['connectors', 'skills'],
  client_style_examples: ['style'],
  client_style_runs: ['style', 'memory'],
  // piano di Zeno in sequenza (migrazione 002900): la scheda del piano (che ascolta anche le bozze) e il Live
  chain_runs: ['runs'],
  chain_run_steps: ['runs'],
  // «Passa a Claude Code» (migrazione 003300): stato della sessione e conversazione
  claude_code_sessions: ['claudeCode'],
  claude_code_events: ['claudeCode'],
};

/** Le tabelle da ascoltare perché una schermata riceva l'argomento. */
export function tablesForTopic(topic: Topic): string[] {
  return Object.entries(TABLE_TOPICS)
    .filter(([, topics]) => topics.includes(topic))
    .map(([table]) => table);
}

/** Argomenti toccati da un evento del bus arrivato sul canale privato `hq:<workspace>` (solo un invito a ricaricare). */
export function topicsOfEventType(type: string): Topic[] {
  if (type.startsWith('run.') || type.startsWith('job.')) return ['runs', 'agents', 'wall'];
  if (type.startsWith('draft.')) return ['drafts', 'agents', 'wall', 'activity'];
  if (type.startsWith('cost.') || type.startsWith('spend.')) return ['wall'];
  if (type.startsWith('chat.')) return ['chat'];
  return ['activity'];
}
