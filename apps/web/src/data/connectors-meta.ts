/**
 * Elenco di visualizzazione dei connettori (specchio di `packages/connectors/registry.json`).
 * Il backend potrà sostituirlo leggendo il registro vero; qui servono solo nome, proprietà e barra di stato.
 */
export interface ConnectorMeta {
  id: string;
  name: string;
  service: string;
  ownership: 'personal' | 'agency' | 'app';
  statusBar: boolean;
  /** Etichetta breve per la barra di stato. */
  short: string;
  /** Account atteso dal workspace (servizi dell'agenzia). */
  reach?: string[];
}

export const CONNECTOR_META: readonly ConnectorMeta[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    service: 'Anthropic',
    ownership: 'personal',
    statusBar: true,
    short: 'Claude',
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    service: 'Google',
    ownership: 'personal',
    statusBar: true,
    short: 'Drive',
    reach: ['Cartelle condivise del workspace'],
  },
  {
    id: 'supabase',
    name: 'Supabase',
    service: 'Supabase',
    ownership: 'app',
    statusBar: true,
    short: 'Supabase',
  },
  {
    id: 'ghl',
    name: 'GoHighLevel',
    service: 'GoHighLevel',
    ownership: 'personal',
    statusBar: true,
    short: 'GHL',
    reach: ['Location demo'],
  },
  {
    id: 'meta-ads',
    name: 'Meta Ads',
    service: 'Meta',
    ownership: 'personal',
    statusBar: true,
    short: 'Meta Ads',
    reach: ['Ad account demo (act_demo_001)'],
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    service: 'ElevenLabs',
    ownership: 'agency',
    statusBar: true,
    short: 'ElevenLabs',
  },
  { id: 'muapi', name: 'MuAPI', service: 'MuAPI', ownership: 'agency', statusBar: true, short: 'MuAPI' },
  {
    id: 'higgsfield',
    name: 'Higgsfield',
    service: 'Higgsfield',
    ownership: 'agency',
    statusBar: true,
    short: 'Higgsfield',
  },
  {
    id: 'hq-memory',
    name: 'Memoria HQ',
    service: 'HQ Lab',
    ownership: 'app',
    statusBar: true,
    short: 'hq-memory',
  },
  { id: 'gmail', name: 'Gmail', service: 'Google', ownership: 'personal', statusBar: false, short: 'Gmail' },
  {
    id: 'google-calendar',
    name: 'Google Calendar',
    service: 'Google',
    ownership: 'personal',
    statusBar: false,
    short: 'Calendar',
  },
];

export const connectorName = (id: string): string => CONNECTOR_META.find((c) => c.id === id)?.name ?? id;

/** Barra di stato: MuAPI e Higgsfield condividono una spia. */
export const STATUS_BAR: readonly { id: string; label: string; ids: string[] }[] = [
  { id: 'claude', label: 'Claude', ids: ['claude'] },
  { id: 'google-drive', label: 'Google Drive', ids: ['google-drive'] },
  { id: 'supabase', label: 'Supabase', ids: ['supabase'] },
  { id: 'ghl', label: 'GHL', ids: ['ghl'] },
  { id: 'meta-ads', label: 'Meta Ads', ids: ['meta-ads'] },
  { id: 'elevenlabs', label: 'ElevenLabs', ids: ['elevenlabs'] },
  { id: 'muapi', label: 'MuAPI / Higgsfield', ids: ['muapi', 'higgsfield'] },
  { id: 'hq-memory', label: 'hq-memory', ids: ['hq-memory'] },
];
