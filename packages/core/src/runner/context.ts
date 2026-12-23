import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  type AgentManifest,
  type AutomationSpec,
  CONTRACTS_VERSION,
  type DriveFileEntry,
  type Id,
  isResearchMemory,
  type JsonObject,
  type Lesson,
  type MemoryEntry,
  type MemoryScope,
  RESEARCH_MEMORY_QUERY,
  RunContext,
} from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE, romeMonth } from '../defaults/time.ts';
import type { HqStore } from '../store/extensions.ts';
import { pickMaterials } from './materials.ts';
import { composeTeamState, isOrchestrator } from './team-state.ts';

/** Fornisce i file del playbook di un settore (`playbooks/<settore>/*.md`). */
export interface PlaybookProvider {
  load(sectorSlug: string): Promise<Array<{ name: string; content: string }>>;
}

/** Legge i playbook da cartella: `<dir>/<settore>/*.md` (profilo, hook vincenti, cose da evitare…). */
export class FsPlaybookProvider implements PlaybookProvider {
  private readonly dir: string;
  private readonly maxCharsPerFile: number;

  constructor(dir: string, maxCharsPerFile = 6000) {
    this.dir = dir;
    this.maxCharsPerFile = maxCharsPerFile;
  }

  /**
   * Layout `playbooks/<settore>/<sottosettore>/` (lo slug è quello della tassonomia, es.
   * `salute-e-benessere/fitness`): un settore si trova al primo livello, un sottosettore dentro il suo settore.
   */
  async load(sectorSlug: string): Promise<Array<{ name: string; content: string }>> {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(sectorSlug)) return [];
    const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
    let folder = join(this.dir, sectorSlug);
    if (!isDir(folder)) {
      if (!isDir(this.dir)) return [];
      const parent = readdirSync(this.dir).find((d) => isDir(join(this.dir, d, sectorSlug)));
      if (!parent) return [];
      folder = join(this.dir, parent, sectorSlug);
    }
    return readdirSync(folder)
      .filter((n) => n.endsWith('.md'))
      .sort()
      .map((name) => ({
        name,
        content: readFileSync(join(folder, name), 'utf8').slice(0, this.maxCharsPerFile),
      }));
  }
}

export const NO_PLAYBOOKS: PlaybookProvider = {
  async load() {
    return [];
  },
};

export interface ComposeParams {
  runId: Id;
  workspaceId: Id;
  agent: { manifest: AgentManifest; prompt: string; promptVersionId: Id | null };
  automation: AutomationSpec | null;
  clientId: Id | null;
  /** Opzioni scelte da chi lancia (hanno la precedenza sul resto). */
  options: JsonObject;
  launchedBy: Id | null;
  deviceId: Id | null;
  /** Testo libero per la ricerca nella memoria (default: nome automazione, ruolo, cliente, servizi). */
  memoryQuery?: string;
  now?: Date;
  /**
   * Run che esegue una bozza approvata: contesto minimo (scheda e account del cliente). Niente memoria, lezioni,
   * playbook né materiali Drive: sono contenuti che possono arrivare dall'esterno e non servono a eseguire.
   */
  execution?: boolean;
  /**
   * Manifest degli agenti installati: se l'agente è l'orchestratore (`isOrchestrator`), il contesto riceve lo stato
   * della squadra (`RunContext.team`). Senza, niente stato della squadra.
   */
  teamManifests?: readonly AgentManifest[] | null;
  /** Passo di un piano di Zeno in sequenza (decisione 464): il contesto dice da quale piano arriva la run. */
  chainRunId?: Id | null;
}

export interface ComposeDeps {
  store: HqStore;
  playbooks?: PlaybookProvider;
  /** Quante voci di memoria per livello (default 5). */
  memoryPerScope?: number;
  /** Di quanti documenti su Drive si legge il testo (default 8). */
  maxMaterials?: number;
}

/** Le cartelle Drive con quello che il cliente ha dato: gli agenti ne ricevono l'elenco e i testi. */
export const MATERIAL_FOLDERS = ['01_Materiali cliente', '02_Brand'];

/** Valori `default` dello schema delle opzioni del manifest. */
export function schemaDefaults(manifest: AgentManifest): JsonObject {
  const out: JsonObject = {};
  for (const [key, prop] of Object.entries(manifest.options.properties)) {
    if (prop && 'default' in prop) out[key] = prop.default as JsonObject[string];
  }
  return out;
}

function memoryQueryText(params: ComposeParams, clientName: string | null, services: string[]): string {
  if (params.memoryQuery) return params.memoryQuery;
  const raw = [params.automation?.name ?? '', params.agent.manifest.role, clientName ?? '', ...services].join(
    ' ',
  );
  const words = [...new Set(raw.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].slice(0, 12);
  // websearch_to_tsquery: le parole in OR, altrimenti la ricerca richiede tutte le parole insieme.
  return words.length > 0 ? words.join(' or ') : params.agent.manifest.id;
}

function lessonApplies(l: Lesson, agentSlug: string, clientId: Id | null, sectorIds: string[]): boolean {
  switch (l.scope) {
    case 'team':
      return true;
    case 'agent':
      return l.agentSlug === agentSlug;
    case 'client':
      return clientId !== null && l.clientId === clientId;
    case 'sector':
      return l.sectorId !== null && sectorIds.includes(l.sectorId);
  }
}

/**
 * Compone il contesto completo della run: prompt attivo, scheda cliente, playbook di settore,
 * memoria (cliente → settore → team → agente), lezioni attive, materiali dalla cartella Drive del cliente e opzioni.
 */
export async function composeRunContext(deps: ComposeDeps, params: ComposeParams): Promise<RunContext> {
  const { store } = deps;
  const manifest = params.agent.manifest;
  const now = params.now ?? new Date();

  let client: RunContext['client'] = null;
  let sectorIds: string[] = [];
  let materials: DriveFileEntry[] = [];
  let omitted = 0;
  let clientCap: number | null = null;
  let clientRow: Awaited<ReturnType<HqStore['clients']['get']>> = null;

  if (params.clientId) {
    clientRow = await store.clients.get(params.clientId);
    if (!clientRow) throw new Error(`cliente ${params.clientId} non trovato (o non accessibile)`);
    const [accounts, sectors, folders] = await Promise.all([
      store.clientExtras.listAccounts(params.clientId),
      store.clientExtras.listSectors(params.clientId),
      store.clients.listDriveFolders(params.clientId),
    ]);
    sectorIds = sectors.map((s) => s.sectorId);
    client = {
      profile: clientRow,
      accounts,
      sectorSlugs: sectors.map((s) => s.slug).filter(Boolean),
      driveRootFolderId: folders.find((f) => f.isRoot)?.driveFolderId ?? null,
    };
    clientCap = clientRow.monthlySpendCapEur;
    const lists = params.execution
      ? []
      : await Promise.all(
          MATERIAL_FOLDERS.map((p) =>
            store.clients.listDriveFiles(params.clientId as Id, { logicalPathPrefix: p }),
          ),
        );
    ({ materials, omitted } = pickMaterials(
      lists.flat(),
      deps.maxMaterials !== undefined ? { read: deps.maxMaterials } : {},
    ));
  }

  // Playbook di settore (primario per primo).
  const playbooks: RunContext['playbooks'] = [];
  const provider = deps.playbooks ?? NO_PLAYBOOKS;
  for (const slug of params.execution ? [] : (client?.sectorSlugs ?? [])) {
    const files = await provider.load(slug);
    if (files.length > 0) playbooks.push({ sectorSlug: slug, files });
  }

  // Memoria: cliente → settore → team → agente (ordine di priorità del manifest).
  const perScope = deps.memoryPerScope ?? 5;
  const text = memoryQueryText(params, clientRow?.name ?? null, clientRow?.services ?? []);
  const order: MemoryScope[] = ['client', 'sector', 'team', 'agent'];
  const memory: MemoryEntry[] = [];
  // ciò che HQ sa già del cliente (dati confermati e lavoro fatto in GoHighLevel, decisione 582) c'è sempre, non solo se
  // somiglia al lavoro di oggi: serve a non rifare da capo ciò che esiste
  if (!params.execution && params.clientId && manifest.memory.scopes.includes('client')) {
    const known = await store.memory.search({
      workspaceId: params.workspaceId,
      text: RESEARCH_MEMORY_QUERY,
      scopes: ['client'],
      clientId: params.clientId,
      includeArchived: false,
      limit: 100,
    });
    for (const { rank: _rank, ...entry } of known)
      if (isResearchMemory(entry)) memory.push(entry as MemoryEntry);
  }
  for (const scope of params.execution ? [] : order) {
    if (!manifest.memory.scopes.includes(scope)) continue;
    if (scope === 'client' && !params.clientId) continue;
    const searches = scope === 'sector' ? sectorIds.map((sectorId) => ({ sectorId })) : [{}];
    for (const extra of searches) {
      const found = await store.memory.search({
        workspaceId: params.workspaceId,
        text,
        scopes: [scope],
        clientId: scope === 'client' ? (params.clientId ?? undefined) : undefined,
        agentSlug: scope === 'agent' ? manifest.id : undefined,
        includeArchived: false,
        limit: perScope,
        ...extra,
      });
      for (const { rank: _rank, ...entry } of found) {
        if (!memory.some((m) => m.id === entry.id)) memory.push(entry as MemoryEntry);
      }
    }
  }

  const lessons = (
    params.execution ? [] : await store.learning.listLessons(params.workspaceId, { status: 'active' })
  )
    .filter((l) => lessonApplies(l, manifest.id, params.clientId, sectorIds))
    .slice(0, 12);

  const settings = await store.workspaces.getSettings(params.workspaceId);
  const timeZone = settings.timezone ?? DEFAULT_TIME_ZONE;
  const spent = await store.costs.monthTotalEur(params.workspaceId, romeMonth(now, timeZone), { timeZone });

  const clientOverrides = params.clientId
    ? (await store.clients.listAutomationOverrides(params.clientId)).find(
        (o) => o.automationId === params.automation?.id,
      )
    : undefined;

  const team =
    !params.execution && params.teamManifests && isOrchestrator(manifest)
      ? await composeTeamState(store, {
          workspaceId: params.workspaceId,
          clientId: params.clientId,
          manifests: params.teamManifests,
          now,
        })
      : null;

  const options: JsonObject = {
    ...schemaDefaults(manifest),
    ...(params.automation?.options ?? {}),
    ...(clientOverrides?.options ?? {}),
    ...params.options,
  };

  return RunContext.parse({
    contractsVersion: CONTRACTS_VERSION,
    runId: params.runId,
    workspaceId: params.workspaceId,
    agent: {
      slug: manifest.id,
      manifestVersion: manifest.version,
      promptVersionId: params.agent.promptVersionId,
      prompt: params.agent.prompt,
      models: manifest.models,
    },
    automationId: params.automation?.id ?? null,
    trigger: params.chainRunId
      ? { type: 'chain', chainRunId: params.chainRunId }
      : (params.automation?.trigger ?? { type: 'manual' }),
    client,
    playbooks,
    memory,
    lessons,
    driveMaterials: materials,
    ...(omitted > 0 ? { driveMaterialsOmitted: omitted } : {}),
    options,
    launchedBy: { userId: params.launchedBy, deviceId: params.deviceId },
    budget: {
      maxPerRunEur: manifest.cost.maxPerRunEur,
      workspaceMonthlyCapEur: settings.monthlySpendCapEur,
      clientMonthlyCapEur: clientCap,
      spentThisMonthEur: spent,
    },
    ...(team ? { team } : {}),
    untrustedContentPolicy: 'data-only',
    timezone: timeZone,
    createdAt: now.toISOString(),
  });
}
