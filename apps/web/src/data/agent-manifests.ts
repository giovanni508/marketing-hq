import {
  type ActionLevel,
  AUTOMATION_CATALOG,
  type AutomationCatalogEntry,
  type JsonObject,
  type JsonSchemaObject,
  type Phase1Status,
  type TriggerSpec,
} from '@hq/core/browser';
import manifests from './generated/agent-manifests.json' with { type: 'json' };

/**
 * Opzioni e automazioni degli agenti, lette dai manifest veri `agents/<slug>/agent.json`.
 * `generated/agent-manifests.json` si rigenera con `pnpm --filter @hq/web sync-assets` (il pacchetto
 * `@hq/agents` non ha `exports`, quindi il browser non può importare i manifest direttamente).
 */
/** Dati di GoHighLevel che un lavoro legge oltre alla configurazione, per gruppi (decisione 548). */
export interface GhlReadsView {
  groups: string[];
  names: boolean;
}
interface ManifestAutomation {
  id: string;
  number: number;
  name: string;
  trigger: TriggerSpec;
  tools: string[];
  level: ActionLevel;
  phase1: Phase1Status;
  defaultEnabled: boolean;
  builtin: boolean;
  startsFrom?: string[];
  scope?: 'workspace';
  perPerson?: boolean;
  ghlReads?: GhlReadsView;
  outputFolder: string | null;
  options: JsonObject;
}
interface ManifestEntry {
  options: JsonSchemaObject;
  optionDefaults: JsonObject;
  automations: ManifestAutomation[];
}

const MANIFESTS = manifests as unknown as Record<string, ManifestEntry>;
const WHEN = new Map(AUTOMATION_CATALOG.map((a) => [a.id, a.when]));

function describeTrigger(t: TriggerSpec): string {
  switch (t.type) {
    case 'schedule':
      return `Ogni giorno secondo la pianificazione (${t.cron})`;
    case 'event':
      return `Quando succede: ${t.event}`;
    case 'after_approval':
      return 'Dopo l’approvazione della bozza precedente';
    default:
      return 'A richiesta';
  }
}

/** Opzioni di un agente: schema (rispetta `additionalProperties`) e valori di default dal manifest. */
export function optionsFor(slug: string): { schema: JsonSchemaObject; values: JsonObject } {
  const m = MANIFESTS[slug];
  if (!m) return { schema: { type: 'object', properties: {}, additionalProperties: false }, values: {} };
  return { schema: m.options, values: { ...m.optionDefaults } };
}

/** Toglie le chiavi che lo schema non dichiara quando `additionalProperties` è false. */
export function pruneOptions(schema: JsonSchemaObject, values: JsonObject): JsonObject {
  if (schema.additionalProperties !== false) return values;
  const known = new Set(Object.keys(schema.properties));
  return Object.fromEntries(Object.entries(values).filter(([k]) => known.has(k)));
}

export interface AutomationView extends AutomationCatalogEntry {
  defaultEnabled: boolean;
  /** La fa il computer HQ per conto suo, senza agenti: va sempre, anche con i lavori a orario spenti. */
  builtin: boolean;
  /** Bozze approvate da cui parte anche lanciata a mano («agente.azione»). */
  startsFrom?: string[];
  /** Un solo lavoro per tutta l'agenzia; senza, uno per cliente. */
  scope?: 'workspace';
  /** Uno per ogni persona con il computer acceso. */
  perPerson?: boolean;
  ghlReads?: GhlReadsView;
  outputFolder: string | null;
  options: JsonObject;
}

/** Automazioni di un agente, dal manifest. */
export function automationsOf(slug: string): AutomationView[] {
  return (MANIFESTS[slug]?.automations ?? []).map((a) => ({
    number: a.number,
    id: a.id,
    agentSlug: slug,
    name: a.name,
    when: WHEN.get(a.id) ?? describeTrigger(a.trigger),
    trigger: a.trigger,
    tools: a.tools,
    level: a.level,
    phase1: a.phase1,
    defaultEnabled: a.defaultEnabled,
    builtin: a.builtin,
    ...(a.startsFrom ? { startsFrom: a.startsFrom } : {}),
    ...(a.scope ? { scope: a.scope } : {}),
    ...(a.perPerson ? { perPerson: true } : {}),
    ...(a.ghlReads ? { ghlReads: a.ghlReads } : {}),
    outputFolder: a.outputFolder,
    options: a.options,
  }));
}

/** Stato di default di un'automazione quando l'agente è acceso per un cliente. */
export const automationDefault = (a: Pick<AutomationView, 'phase1' | 'defaultEnabled'>) =>
  a.phase1 === 'active' && a.defaultEnabled;
