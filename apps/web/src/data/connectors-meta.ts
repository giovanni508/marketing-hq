import { CONNECTOR_REGISTRY } from '@hq/connectors';

/**
 * Connettori mostrati dall'interfaccia: vengono dal registro vero (`packages/connectors/registry.json`),
 * così un connettore nuovo compare senza toccare il frontend. Qui restano solo i dati di presentazione.
 */
export const CONNECTOR_META = CONNECTOR_REGISTRY;
export type ConnectorMeta = (typeof CONNECTOR_REGISTRY)[number];

/** Solo per le fixture: ad account e location raggiungibili dall'account demo. */
export const DEMO_REACH: Readonly<Record<string, string[]>> = {
  'google-drive': ['Cartelle condivise del workspace'],
  ghl: ['Location demo'],
  'meta-ads': ['Ad account demo (act_demo_001)'],
};

export const connectorName = (id: string): string => CONNECTOR_META.find((c) => c.id === id)?.name ?? id;

/** Barra di stato: MuAPI e Higgsfield condividono una spia. */
export const STATUS_BAR: readonly { id: string; label: string; ids: string[] }[] = [
  { id: 'claude', label: 'Claude', ids: ['claude'] },
  { id: 'google-drive', label: 'Google Drive', ids: ['google-drive'] },
  { id: 'supabase', label: 'Supabase', ids: ['supabase'] },
  { id: 'dropbox', label: 'Dropbox', ids: ['dropbox'] },
  { id: 'ghl', label: 'GHL', ids: ['ghl'] },
  { id: 'meta-ads', label: 'Meta Ads', ids: ['meta-ads'] },
  { id: 'elevenlabs', label: 'ElevenLabs', ids: ['elevenlabs'] },
  { id: 'muapi', label: 'MuAPI / Higgsfield', ids: ['muapi', 'higgsfield'] },
  { id: 'hq-memory', label: 'hq-memory', ids: ['hq-memory'] },
];
