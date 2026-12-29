import { hostname, platform } from 'node:os';
import { join } from 'node:path';
import {
  type ExecFn,
  type MemoryServerSpec,
  memoryServerSpec,
  type ProbeResult,
  probeMemoryServer,
  readClaudeAccount,
  runClaudeMcpList,
} from '@hq/connectors/node';
import {
  AgentRegistry,
  type ClaudeExecutor,
  type DriveClient,
  FsPlaybookProvider,
  findExecutable,
  type HqStore,
  type Id,
  Scheduler,
} from '@hq/core';
import {
  assertNotServiceRoleKey,
  createAutomationStateReader,
  createClaudeCodeRepository,
  createClaudeLoginRepository,
  createDraftOutcomeRepository,
  createPlanProgressReader,
  createPlanStepsReader,
  createStyleRepository,
  createSupabaseRealtimeBridge,
  type SupabaseConfig,
  SupabaseGateway,
} from '@hq/db';
import { createGoogleDriveClient, driveOutputWriter, type TokenStore } from '@hq/drive';
import { createClient } from '@supabase/supabase-js';
import { createClaudeCodeBridge } from '../claude-code/bridge.ts';
import type { ListedSession } from '../claude-code/events.ts';
import { claudeCodeBaseDir, turnOffOthers } from '../claude-code/files.ts';
import { claudeCodeFolder } from '../claude-code/folder.ts';
import { claudeCodeFactory } from '../claude-code/handler.ts';
import { listClaudeSessions, openClaudeCodeWindow, stopClaudeSession } from '../claude-code/launcher.ts';
import { createSupabaseImportBucket, historyImportFactory } from '../history-import/index.ts';
import { collectInventory, RunObservation } from '../inventory/index.ts';
import { createLocalRuntime, type LocalRuntimeOptions } from '../local-runtime.ts';
import { ClaudePostReader, createSocialCheck } from '../social-check/index.ts';
import { styleGuideFactory } from '../style-guide/factory.ts';
import { defaultAccountStatePath } from './account-state.ts';
import { browserMcpProvider, createBrowserSupport } from './browser.ts';
import { createPersonReplyRunner } from './chat-person-replies.ts';
import { claudeLogout, type SpawnLogin, spawnClaudeLogin } from './claude-account.ts';
import { createClaudeHealth } from './claude-health.ts';
import { Computer } from './computer.ts';
import type { ComputerConfigStore } from './config.ts';
import { createDraftOutcomeSync } from './draft-outcomes.ts';
import { type GoogleOauthClient, resolveDriveClient } from './drive-client.ts';
import { createDriveResolver } from './drive-for.ts';
import { COMPUTER_HANDLER_FACTORIES } from './handler-registry.ts';
import { createComputerExecutor, type IsolatedExecutorOptions } from './isolation.ts';
import { createMaterialsSync } from './materials-sync.ts';
import type { SecretStore } from './secrets.ts';
import { stableMachineId } from './secrets.ts';

/** Client supabase-js del computer. */
export type ComputerSupabaseClient = ReturnType<typeof createClient>;

/**
 * Client Supabase del computer: chiave publishable (mai service role), PKCE, nessun salvataggio automatico (la
 * sessione sta solo nel portachiavi, come token di rinnovo).
 */
export function createComputerSupabaseClient(config: SupabaseConfig): ComputerSupabaseClient {
  assertNotServiceRoleKey(config.anonKey);
  return createClient(config.url, config.anonKey, {
    auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: true, detectSessionInUrl: false },
  });
}

export type { GoogleOauthClient } from './drive-client.ts';

/** Il client OAuth dalle variabili d'ambiente di `.env.local` (usato da `pnpm hq:computer`). */
export function googleOauthFromEnv(
  env: Record<string, string | undefined> = process.env,
): GoogleOauthClient | null {
  const clientId = env.HQ_GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = env.HQ_GOOGLE_OAUTH_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Cartelle di sola lettura da cui il computer legge manifest, prompt, playbook e skill del progetto. */
export interface ComputerPaths {
  agentsDir: string;
  playbooksDir: string;
  /** Skill di progetto da riportare nell'inventario (nel repository: `.claude/skills`). */
  projectSkillsDir: string;
  /** La versione light installata: modello della cartella di «Passa a Claude Code» (assente nell'app desktop). */
  lightDir?: string;
}

export interface ComputerServiceOptions {
  client: ComputerSupabaseClient;
  store: HqStore;
  userId: string;
  local: ComputerConfigStore;
  secrets: SecretStore;
  driveTokens: TokenStore;
  /** Ripiego: il client OAuth di `.env.local` (o della build). Se l'agenzia ne ha uno suo, vale quello. */
  oauth: () => GoogleOauthClient | null;
  paths: ComputerPaths;
  appVersion: string;
  /** Opzioni dell'esecutore (comando di Claude Code, comando della guardia, ambiente…): default quelle del repository. */
  executor?: Parameters<typeof createComputerExecutor>[0] & IsolatedExecutorOptions;
  /** Cosa dire a chi non ha Drive collegato (nel terminale un comando, nell'app un pulsante). */
  driveHint?: string;
  /** Nome della macchina nella riga `devices` (default: nome host). */
  machineName?: string;
  onLog?: (line: string) => void;
  /** Ogni quanto ricontrollare i connettori (default 15 minuti): `healthEveryMsFromEnv()` legge `HQ_HEALTH_EVERY_MIN`. */
  healthEveryMs?: number;
  /** File segnale dell'icona "Aggiorna i connettori" (vedi `createRefreshSignal`); senza, nessun controllo a richiesta. */
  refreshSignal?: () => boolean | Promise<boolean>;
  refreshSignalEveryMs?: number;
  /** Una riga `devices` aggiornata (battito della macchina) per l'agenzia indicata. */
  onHeartbeat?: (info: { workspaceId: Id; at: Date }) => void;
  /**
   * Dove sta il server della Memoria HQ (decisione 406): la spia lo prova avviandolo in locale. `undefined` = la cartella
   * del repository non c'è (app installata): la spia resta "non ancora controllata". `pnpm hq:computer` lo passa da `repositoryPaths`.
   */
  memoryServer?: MemoryServerSpec | undefined;
  /** File con la riga "Claude: email (piano)" per l'icona; `null` = non scriverlo. Default: `defaultAccountStatePath()`. */
  accountStateFile?: string | null;
  /** Claude Code della persona (solo per le prove: comando di stato/uscita e processo di accesso finti). */
  claudeCli?: { exec?: ExecFn; spawnLogin?: SpawnLogin };
  /** Immagini e video dopo l'ok alla spesa (decisione 554), con l'account MuAPI della persona. Senza, si fanno a mano. */
  media?: LocalRuntimeOptions['media'];
  /** «Passa a Claude Code» (solo per le prove: piattaforma, cartelle e finestra finte). */
  claudeCode?: {
    platform?: NodeJS.Platform;
    baseDir?: string;
    folderFor?: (slug: string) => string;
    open?: (folder: string) => Promise<void>;
    stopSession?: (claudeId: string) => Promise<void>;
    listSessions?: () => Promise<ListedSession[]>;
  };
}

export interface ComputerService {
  computer: Computer;
  executor: ClaudeExecutor;
  registry: AgentRegistry;
  /** Problemi di lettura dei manifest degli agenti (per il log). */
  manifestProblems: unknown[];
  hasDriveToken: (workspaceId: Id) => Promise<boolean>;
  /** Il client OAuth Google dell'agenzia (o il ripiego), per collegare Drive; null = nessuno dei due. */
  driveClientFor: (workspaceId: Id) => Promise<GoogleOauthClient | null>;
}

/**
 * Costruisce il computer di una persona: Computer, registro degli agenti, esecutore con Claude Code, Drive per agenzia,
 * ponte Realtime, inventario. È ciò che fa `pnpm hq:computer run`, riusabile dall'app desktop: stessa logica, nessuna
 * copia. Non avvia nulla: chi chiama fa `computer.start()`.
 */
export async function createComputerService(o: ComputerServiceOptions): Promise<ComputerService> {
  const log = o.onLog ?? (() => {});
  const registry = new AgentRegistry({ store: o.store, agentsDir: o.paths.agentsDir });
  const loaded = registry.load();
  const playbooks = new FsPlaybookProvider(o.paths.playbooksDir);
  const observation = new RunObservation();
  const executor = createComputerExecutor(o.executor);
  let computerRef: Computer | null = null;
  const clientFor = async (workspaceId: Id): Promise<GoogleOauthClient | null> =>
    (await resolveDriveClient({ store: o.store, workspaceId, fallback: o.oauth, onLog: log }))?.oauth ?? null;
  const drives = createDriveResolver({
    tokens: o.driveTokens,
    // il client dell'agenzia (RPC, solo per chi opera) vale più del ripiego di .env.local
    oauthConfigured: async (workspaceId) => (await clientFor(workspaceId)) !== null,
    create: async (account) =>
      createGoogleDriveClient({
        ...((await clientFor(account)) as NonNullable<Awaited<ReturnType<typeof clientFor>>>),
        tokenStore: o.driveTokens,
        account,
      }),
    servedCount: () => computerRef?.servedCount ?? 0,
    onLog: (l) => log(l),
  });
  const stateFile = o.accountStateFile === undefined ? defaultAccountStatePath() : o.accountStateFile;
  const cliExec = o.claudeCli?.exec;
  const loginRepo = createClaudeLoginRepository(new SupabaseGateway(o.client as never, o.userId));
  const claudeHealth = createClaudeHealth({
    exec: cliExec,
    stateFile,
    fallbackStatus: async () => {
      const st = await executor.status();
      return { installed: st.installed, loggedIn: st.loggedIn };
    },
    reportLinks: (ws, dev, links) => loginRepo.reportAuthLinks(ws, dev, links),
  });
  // la prova del server della memoria avvia un processo: non a ogni controllo prima di un Lancia, ma al massimo ogni 2 minuti
  let memoryCache: { at: number; value: ProbeResult } | null = null;
  const memoryProbe = o.memoryServer
    ? async (): Promise<ProbeResult> => {
        if (memoryCache && Date.now() - memoryCache.at < 120_000) return memoryCache.value;
        const value = await probeMemoryServer({ spec: o.memoryServer as MemoryServerSpec });
        memoryCache = { at: Date.now(), value };
        return value;
      }
    : undefined;
  const hint = o.driveHint ?? 'collega Drive per questa agenzia';
  const noDrive: DriveClient = new Proxy({} as DriveClient, {
    get: () => () => Promise.reject(new Error(`Google Drive non è collegato su questo computer (${hint})`)),
  });
  const client = o.client;
  const machineId = await stableMachineId(o.secrets);
  // «Passa a Claude Code»: solo su Windows e solo dove c'è la versione light (decisione 519)
  const claudeCodeOn =
    (o.claudeCode?.platform ?? process.platform) === 'win32' && o.paths.lightDir !== undefined;
  const claudeCodeRepo = createClaudeCodeRepository(new SupabaseGateway(o.client as never, o.userId));
  const claudeCodeDir = o.claudeCode?.baseDir ?? claudeCodeBaseDir();
  const folderFor = o.claudeCode?.folderFor ?? claudeCodeFolder;
  const claudeBin = (): string =>
    findExecutable(o.executor?.command ?? process.env.HQ_CLAUDE_BIN ?? 'claude');
  const stopSession =
    o.claudeCode?.stopSession ?? ((id: string) => stopClaudeSession(id, { claudeBin: claudeBin() }));
  const listSessions = o.claudeCode?.listSessions ?? (() => listClaudeSessions({ claudeBin: claudeBin() }));
  const computer = new Computer({
    store: o.store,
    enabledAgencies: () => o.local.enabled(),
    inventoryNeeds: () => {
      const manifests = registry.list().map((a) => a.manifest);
      return {
        skills: manifests.flatMap((m) => m.skills ?? []),
        connectors: manifests.flatMap((m) => [...m.requires.mcp, ...m.requires.optionalMcp]),
      };
    },
    userId: o.userId as Id,
    machine: {
      machineId,
      name: o.machineName ?? hostname(),
      platform: platform() === 'win32' ? 'windows' : platform() === 'darwin' ? 'macos' : 'linux',
      appVersion: o.appVersion,
    },
    registry,
    // la fabbrica dello storico dell'elenco, più quella che legge il bucket `hq-import` con la sessione della persona
    // (client Supabase di questo computer); a parità di tipo di job vince l'ultima
    handlerFactories: [
      ...COMPUTER_HANDLER_FACTORIES,
      claudeCodeFactory({
        repo: () => claudeCodeRepo,
        template: o.paths.lightDir,
        baseDir: claudeCodeDir,
        folderFor,
        open: o.claudeCode?.open ?? ((folder) => openClaudeCodeWindow({ folder, claudeBin: claudeBin() })),
        stopSession,
        log,
      }),
      historyImportFactory({
        bucket: () => createSupabaseImportBucket(client.storage.from('hq-import') as never),
        // guida di stile del cliente (decisioni 431-438): stesso job, stesso bucket, repository con la sessione della persona
        styleGuide: styleGuideFactory({
          repo: () => createStyleRepository(new SupabaseGateway(client as never, o.userId)),
          log,
        }),
      }),
    ],
    ...(claudeCodeOn
      ? {
          claudeCode: {
            served: (agencies) => {
              turnOffOthers(claudeCodeDir, agencies);
            },
            claim: (deviceId) => claudeCodeRepo.claim(deviceId),
            bridge: (agency) =>
              createClaudeCodeBridge({
                repo: claudeCodeRepo,
                agency,
                userId: o.userId as Id,
                dir: join(claudeCodeDir, agency.workspaceId),
                folder: async () => {
                  const w = (await o.store.workspaces.listMine()).find((x) => x.id === agency.workspaceId);
                  if (!w) throw new Error('agenzia non trovata tra le tue');
                  return folderFor(w.slug);
                },
                stopSession,
                listSessions,
                onLog: log,
              }),
          },
        }
      : {}),
    claudeAccount: {
      port: () => ({
        report: (id, input) => loginRepo.report(id, input as never),
        takeCode: (id) => loginRepo.takeCode(id),
      }),
      spawnLogin: o.claudeCli?.spawnLogin ?? (() => spawnClaudeLogin()),
      logout: () => claudeLogout(cliExec),
      readAccount: () => readClaudeAccount(cliExec),
    },
    driveFor: drives.driveFor,
    realtimeFor: (workspaceId) => createSupabaseRealtimeBridge(client as never, workspaceId),
    createRuntime: (agency) =>
      createLocalRuntime({
        // browser degli agenti per agenzia: profilo, capacità e screenshot sono di quell'agenzia
        browser: createBrowserSupport({ workspaceId: agency.workspaceId, drive: agency.drive }),
        ...(o.media ? { media: o.media } : {}),
        store: o.store,
        drive: agency.drive ?? noDrive,
        agents: registry,
        bus: agency.bus,
        ...(agency.live ? { live: agency.live } : {}),
        playbooks,
        executor: createComputerExecutor({
          ...o.executor,
          browserMcp: browserMcpProvider(agency.workspaceId),
        }),
      }),
    // gli agenti rispondono alle persone nella chat (decisioni 382-389), con la sessione della persona del computer
    personReplies: (agency, runtime) =>
      createPersonReplyRunner({
        gateway: new SupabaseGateway(client as never, o.userId),
        store: o.store,
        userId: o.userId as Id,
        agency,
        agents: registry,
        executor: runtime.executor,
        onLog: log,
      }),
    // lavori che partono da soli (decisione 551): con la sessione della persona, che mette in coda solo ciò che può fare
    scheduler: () => {
      const gateway = new SupabaseGateway(client as never, o.userId);
      return new Scheduler({
        store: o.store,
        manifests: () => registry.list().map((a) => a.manifest),
        states: createAutomationStateReader(gateway),
        userId: o.userId as Id,
        planSteps: createPlanStepsReader(gateway),
        planProgress: createPlanProgressReader(gateway),
      });
    },
    // esiti delle bozze su Drive (decisioni 448 e 450): con la sessione della persona, sul Drive di quell'agenzia
    draftOutcomes: (agency) =>
      createDraftOutcomeSync({
        repo: createDraftOutcomeRepository(new SupabaseGateway(client as never, o.userId)),
        store: o.store,
        agency,
        agents: registry,
        writer: agency.drive ? driveOutputWriter({ drive: agency.drive, store: o.store.clients }) : null,
        onLog: log,
      }),
    // materiali dei clienti su Drive (decisione 556): con l'account Google della persona, sui clienti su cui può operare
    materials: (agency, runtime) =>
      runtime.materials &&
      createMaterialsSync({
        refresher: runtime.materials,
        store: o.store,
        agency,
        userId: o.userId as Id,
        onLog: log,
      }),
    // post social programmati (decisione 569): passata la data si rilegge il post in GoHighLevel, solo lettura
    socialCheck: (agency, runtime) =>
      runtime.chat &&
      createSocialCheck({
        store: o.store,
        reader: new ClaudePostReader({
          executor: runtime.executor,
          mcpList: () => runClaudeMcpList(cliExec),
        }),
        chat: runtime.chat,
        agency,
        userId: o.userId as Id,
        onLog: log,
      }),
    healthDeps: (agency) => ({
      ...claudeHealth,
      ...(memoryProbe ? { memoryProbe } : {}),
      driveAuth: () => drives.authState(agency.workspaceId, agency.drive !== null),
      supabasePing: async () => {
        const t = Date.now();
        const r = await client.from('workspaces').select('id').limit(1);
        return { ok: !r.error, latencyMs: Date.now() - t, error: r.error?.message ?? null } as never;
      },
    }),
    collectInventory: () => collectInventory({ projectSkillsDir: o.paths.projectSkillsDir, observation }),
    ...(o.onHeartbeat ? { onHeartbeat: o.onHeartbeat } : {}),
    ...(o.healthEveryMs ? { healthEveryMs: o.healthEveryMs } : {}),
    ...(o.refreshSignal ? { refreshSignal: o.refreshSignal } : {}),
    ...(o.refreshSignalEveryMs ? { refreshSignalEveryMs: o.refreshSignalEveryMs } : {}),
    onLog: log,
  });
  computerRef = computer;
  return {
    computer,
    executor,
    registry,
    manifestProblems: loaded.problems,
    hasDriveToken: drives.hasToken,
    driveClientFor: clientFor,
  };
}

/** Cartelle del repository (per `pnpm hq:computer`): `agents`, `playbooks`, `.claude/skills` alla radice. */
/** Il server della Memoria HQ nel repository (per la spia): `HQ_MEMORY_MCP_ENTRY`, `dist/mcp.js` o `src/mcp.ts`. */
export function repositoryMemoryServer(root: string): MemoryServerSpec {
  return memoryServerSpec(root);
}

export function repositoryPaths(root: string): ComputerPaths {
  return {
    agentsDir: join(root, 'agents'),
    playbooksDir: join(root, 'playbooks'),
    projectSkillsDir: join(root, '.claude', 'skills'),
    lightDir: join(root, 'hq-light'),
  };
}
