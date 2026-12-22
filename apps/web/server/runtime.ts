import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mcpToolPolicies } from '@hq/connectors';
import {
  ActionGate,
  type ActionHandler,
  AgentLauncher,
  AgentRegistry,
  ApprovedActionExecutor,
  ChatNarrator,
  ChatReplier,
  ChatService,
  CLAUDE_CODE_CAPABILITY,
  createDefaultHandlers,
  createTranscriptionHandler,
  DEMO_USER_IDS,
  type Draft,
  type EventBus,
  FakeExecutor,
  FakeGhlPort,
  FakeMetaAdsPort,
  FakeVoiceTranscriber,
  FsPlaybookProvider,
  GateError,
  type HqEvent,
  type HqStore,
  type Id,
  InMemoryEventBus,
  JobQueue,
  PersonReplier,
  PILOT_CLIENT_ID,
  type PushClock,
  PushNotifier,
  type PushRepository,
  type PushSender,
  parseDriveFolderUrl,
  type Run,
  type RunLivePublisher,
  Runner,
  TRANSCRIBER_CAPABILITY,
  type VoiceTranscriber,
  WORKSPACE_IDS,
  Worker,
} from '@hq/core';
import { CostLedger, costsSpendPolicy, listinoSpendPricer } from '@hq/costs';
import {
  createClaudeCodeRepository,
  createClaudeLoginRepository,
  createDictationRepository,
  createPersonRepliesRepository,
  createPushDirectory,
  createPushRepository,
  createStyleRepository,
  f,
} from '@hq/db';
import type { PgliteDataStore } from '@hq/db/pglite';
import { PgGateway, PgliteDataStore as PgliteStoreClass } from '@hq/db/pglite';
import {
  driveOutputWriter,
  ensureClientFolderStructure,
  LocalFsDrive,
  resolveClientRootFolder,
  writeAgentOutput,
} from '@hq/drive';
import { createAccountDiscoveryHandler, FakeAccountSearcher } from '@hq/runtime/account-discovery';
import { runClaudeAccountSwitch, SWITCH_ACTION } from '@hq/runtime/claude-account';
import {
  createHistoryImportHandler,
  FakeDropboxReader,
  FakeHistoryReader,
  FakeImportBucket,
} from '@hq/runtime/history-import';
import { createMaterialsRefresher, materialsReport } from '@hq/runtime/materials';
import {
  createStyleGuideHandler,
  FakePageFetcher,
  FakeStyleGhlReader,
  FakeStyleWriter,
  withStyleGuide,
} from '@hq/runtime/style-guide';
import { transcriberFromEnv } from '@hq/runtime/whisper';
import type { Topic } from '../src/data/source.ts';
import { DataError } from '../src/data/types.ts';
import { appUrlFromEnv } from './app-url.ts';
import { type DictationRuntime, sweepDictations } from './dictation.ts';
import { createFakeResponder, imageEstimate, videoEstimate } from './fake-claude.ts';
import { officinaResponder } from './fake-officina.ts';
import { Hub } from './hub.ts';
import { JOB_EXPIRY_SECONDS_DEFAULT, sweepExpiredJobs } from './job-expiry.ts';
import { WebPushSender } from './push/sender.ts';
import { loadVapid, type VapidKeys } from './push/vapid.ts';
import type { DriveRoot, DriveStructureResult, ServiceRuntime } from './service-runtime.ts';
import { createSimClaudeCode } from './sim-claude-code.ts';
import { SIM_ACCOUNT, SIM_ACCOUNT_LABEL, SimLoginProcess } from './sim-claude-login.ts';
import { openSimDb, repoRoot } from './sim-db.ts';
import { demoInventory } from './sim-inventory.ts';
import { createPersonActions } from './telegram/person-actions.ts';
import { type RealTelegramOptions, realTelegramFromEnv } from './telegram/real.ts';
import { createTelegramServer, type TelegramServer } from './telegram/server.ts';

export interface RuntimeOptions {
  /** Racconto dal vivo delle run (decisione 502): lo collega chi porta l'Officina al browser simulato. */
  live?: RunLivePublisher;
  /** Cartella PGlite su disco (default `workspace/pglite`); null = in memoria. */
  dataDir?: string | null;
  /** Cartella del Drive simulato (default `workspace/drive-sim`); null = cartella temporanea. */
  driveDir?: string | null;
  /** Non più usato: le opzioni degli agenti stanno nella tabella `agent_options` (decisione 223). Resta per compatibilità. */
  stateFile?: string | null;
  agentsDir?: string;
  /** Pausa simulata per ogni chiamata al Claude finto (rende visibile lo streaming in Live). */
  llmDelayMs?: number;
  /**
   * Officina viva (decisione 508): eventi uno alla volta, testo a pezzi, ricerca con fonti, landing che si compone e
   * una correzione del revisore. Default: acceso quando il ritardo simulato è quello di chi guarda (≥ 500 ms).
   */
  vivo?: boolean;
  /** Ogni quanto i worker guardano la coda. */
  pollMs?: number;
  /** Avvia i worker in-process (default sì). */
  workers?: boolean;
  /**
   * Job che nessun computer idoneo prende: chiusi dopo `expireAfterSeconds` (default 15 minuti, minimo 60) con avviso
   * in chat, notifica push e esito su Telegram; `sweepMs` ogni quanto controllare (default 60 s, `false` = a mano).
   */
  jobs?: { expireAfterSeconds?: number; sweepMs?: number | false };
  /**
   * Bot Telegram simulato: ogni quanto svuotare la coda (default 1 s) e lanciare `telegram_sweep` (default 60 s);
   * `false` = a mano (test). `appUrl` è `HQ_APP_URL` (default `http://localhost:3100`).
   */
  telegram?: {
    drainMs?: number | false;
    sweepMs?: number | false;
    appUrl?: string | null;
    /**
     * Bot Telegram VERO con il long polling (`HQ_TELEGRAM=real` + `TELEGRAM_BOT_TOKEN`, vedi `getRuntime`). Il telefono
     * simulato non c'è e il trascrittore di default è `off` (mai il finto: inventerebbe testo).
     */
    real?: RealTelegramOptions;
  };
  /**
   * Trascrittore dei vocali di Telegram sui computer simulati: `fake` (default in simulazione, o `HQ_TRANSCRIBER`) lo
   * dichiara con la capacità `transcriber`; `off` no (i vocali ricevono "scrivilo con /ordine"); `whisper` usa
   * whisper.cpp in locale (`HQ_WHISPER_BIN`, `HQ_WHISPER_MODEL`, `HQ_FFMPEG_BIN`); oppure un trascrittore già pronto
   * (test). Con il bot vero il default è `off` e `fake` non è ammesso. Mai servizi a pagamento.
   */
  transcriber?: 'fake' | 'off' | 'whisper' | VoiceTranscriber;
  /**
   * Notifiche push (decisioni 180-183). `false` (o `HQ_PUSH=off`) = spente. Chiavi VAPID da `VAPID_*` o, in simulazione,
   * da `workspace/vapid.json` (creato al primo avvio); `sender` e `clock` servono ai test (nessuna rete).
   */
  push?:
    | false
    | {
        sender?: PushSender;
        vapid?: VapidKeys | null;
        /** File delle chiavi in simulazione (default `workspace/vapid.json`; null = solo in memoria). */
        vapidFile?: string | null;
        /** Anti-raffica: una notifica per persona, tipo e cliente ogni N ms (default 5 minuti). */
        windowMs?: number;
        clock?: PushClock;
      };
}

/** Notifiche push del runtime: chiave pubblica per il browser, lato persona (RLS) e invio dal server fidato. */
export interface PushRuntime {
  readonly enabled: boolean;
  /** Chiave pubblica VAPID (la privata non esce mai da `createRuntime`). */
  readonly publicKey: string | null;
  readonly notifier: PushNotifier | null;
  repoFor(userId: string): PushRepository;
}

/** Il Capo, per le operazioni di preparazione. */
const U = DEMO_USER_IDS;
const SP = WORKSPACE_IDS.salesProcess;
const WORKSPACES: readonly Id[] = [WORKSPACE_IDS.salesProcess, WORKSPACE_IDS.giovanni];

const READS = /^(list|get|search|read|unread|monthTotal|memberAccess|dbSize|latest|find)/;
/** Scritture che non cambiano nulla per gli altri: un "letto" avvisa solo la persona (`Hub.topicsFor`), non il workspace. */
const QUIET_WRITES = new Set(['chat.markRead']);
/**
 * La coda guarda di continuo se c'è lavoro: quando non trova niente (nessun job, zero righe) non è cambiato niente.
 * Senza questa regola ogni schermata si rileggeva due volte al secondo anche da ferma (decisione 547).
 */
const touchedNothing = (repo: string, out: unknown): boolean =>
  repo === 'jobs' && (out === null || out === 0 || (Array.isArray(out) && out.length === 0));
/** Cosa ricaricano le schermate quando un repository scrive (le chiamate senza workspace si propagano a tutti). */
const REPO_TOPICS: Record<string, Topic[]> = {
  runs: ['runs', 'agents', 'wall'],
  drafts: ['drafts', 'agents', 'wall'],
  // l'anteprima dei file arriva subito dopo la bozza: l'app la rilegge (decisione 505)
  draftFiles: ['drafts'],
  jobs: ['runs', 'agents'],
  collaboration: ['activity', 'presence', 'connectors'],
  costs: ['wall'],
  memory: ['memory'],
  learning: ['memory'],
  clients: ['clients', 'agents'],
  workspaces: ['settings'],
  // la chat: ogni messaggio ricarica canali, conversazioni, non letti e fumetti della Caverna (il "letto" è silenzioso)
  chat: ['chat'],
  // storico dei clienti e inventario dei computer (scritture dei computer: avanzamento in tempo reale)
  imports: ['imports', 'memory', 'drafts', 'activity', 'chat'],
  inventory: ['skills'],
};

/** La «pagina pubblica» che il lettore finto restituisce per i link degli esempi in simulazione (nessuna rete). */
const SIM_STYLE_PAGE = `<html><head><title>Landing dimostrativa</title>
<style>h1{font-family:Montserrat,sans-serif;color:#1d3557}.btn{background:#e4572e;color:#ffffff}</style></head>
<body><h1>Allenati senza vincoli</h1><p>Prima settimana gratis, coach dedicato, orari flessibili.</p>
<a class="btn" href="#">Prenota la prova gratuita</a></body></html>`;

const workspaceOf = (row: unknown): string => {
  const ws =
    row && typeof row === 'object' && !Array.isArray(row)
      ? (row as { workspaceId?: unknown }).workspaceId
      : null;
  return typeof ws === 'string' && ws.length > 0 ? ws : '*';
};

/** Avvolge uno store: ogni scrittura avvisa il browser (SSE); gli eventi della run viaggiano interi. */
export function observeStore<T extends HqStore>(store: T, hub: Hub): T {
  const wrapRepo = (name: string, repo: object): object =>
    new Proxy(repo, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (typeof v !== 'function' || typeof prop !== 'string') return v;
        return async (...args: unknown[]) => {
          const out = await (v as (...a: unknown[]) => unknown).apply(target, args);
          if (name === 'runs' && prop === 'appendEvent')
            hub.runEvent((out as { workspaceId: string }).workspaceId, out as Parameters<Hub['runEvent']>[1]);
          // l'avviso va al workspace della riga scritta quando lo si conosce; `'*'` (solo nomi di argomenti, nessun
          // dato) resta per le scritture che non restituiscono una riga
          if (
            !READS.test(prop) &&
            !QUIET_WRITES.has(`${name}.${prop}`) &&
            REPO_TOPICS[name] &&
            !touchedNothing(name, out)
          )
            hub.topics(workspaceOf(out), ...(REPO_TOPICS[name] as Topic[]));
          return out;
        };
      },
    });
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(store as unknown as Record<string, unknown>))
    out[k] = v && typeof v === 'object' && k in REPO_TOPICS ? wrapRepo(k, v) : v;
  return out as T;
}

/** Eventi del bus → argomenti delle schermate. */
function topicsOfEvent(e: HqEvent): Topic[] {
  const t = e.type;
  if (t.startsWith('run.') || t.startsWith('job.')) return ['runs', 'agents', 'wall'];
  if (t.startsWith('draft.')) return ['drafts', 'agents', 'wall', 'activity'];
  if (t.startsWith('cost.') || t.startsWith('spend.')) return ['wall'];
  if (t.startsWith('chat.')) return ['chat'];
  return ['activity'];
}

export interface Runtime extends ServiceRuntime {
  readonly options: Required<Pick<RuntimeOptions, 'llmDelayMs' | 'pollMs'>>;
  readonly root: PgliteDataStore;
  /** Ruolo service: solo per il lavoro del server (worker, esecuzioni), mai esposto al browser. */
  readonly service: PgliteDataStore;
  readonly gateway: (userId: string | null) => PgGateway;
  readonly hub: Hub;
  /** Trascrittore dei vocali (Telegram e dettatura dall'app): null = spento; `kind` dice se è il finto. */
  readonly transcriber: VoiceTranscriber | null;
  /** Pulizia delle dettature scadute (audio prima, riga poi); gira da sola ogni minuto. */
  sweepDictations(): Promise<number>;
  /** Chiude i job che nessun computer idoneo ha preso e avvisa (chat, push, Telegram); gira da solo ogni minuto. */
  sweepJobs(): Promise<number>;
  readonly bus: EventBus;
  readonly registry: AgentRegistry;
  /** Chat della squadra: il narratore (collegato al bus) scrive col ruolo service, le persone passano da `chatFor`. */
  readonly chatNarrator: ChatNarrator;
  /** Chat come la persona indicata (RLS: un Viewer non scrive, chi è fuori dal workspace non legge). */
  chatFor(userId: string): ChatService;
  readonly drive: LocalFsDrive;
  /** Bucket dei file caricati per l'import dello storico (simulazione: in memoria; produzione: Supabase Storage). */
  readonly importUploads: FakeImportBucket;
  readonly driveDir: string;
  readonly ghl: FakeGhlPort;
  readonly meta: FakeMetaAdsPort;
  readonly executor: FakeExecutor;
  /** Server fidato del bot Telegram simulato (ruolo di servizio, trasporto in memoria). */
  readonly telegram: TelegramServer;
  readonly push: PushRuntime;
  readonly dataDir: string | null;
  userStore(userId: string): HqStore;
  launcher(userId: string): AgentLauncher;
  /** Esegue (una volta sola) l'azione simulata di una bozza approvata. */
  executeDraft(draftId: Id, executedBy: Id | null): Promise<Draft>;
  hasHandler(agentSlug: string, actionId: string): boolean;
  stopRun(run: Run, userId: Id): Promise<boolean>;
  /**
   * Esegue `fn` in serie con le altre chiamate con la stessa chiave (es. `draft:<id>`): due decisioni o due "segna
   * come fatto" sulla stessa bozza, anche da due schede, non si sovrappongono tra lettura e scrittura.
   */
  serial<T>(key: string, fn: () => Promise<T>): Promise<T>;
  /** Aspetta che coda e worker siano fermi (per i test). */
  idle(timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export async function createRuntime(options: RuntimeOptions = {}): Promise<Runtime> {
  const root = repoRoot();
  const wsDir = join(root, 'workspace');
  const dataDir = options.dataDir === undefined ? join(wsDir, 'pglite') : options.dataDir;
  const driveDir =
    options.driveDir === undefined
      ? join(wsDir, 'drive-sim')
      : (options.driveDir ?? mkdtempSync(join(tmpdir(), 'hq-drive-sim-')));
  const llmDelayMs = options.llmDelayMs ?? 1800;
  const pollMs = options.pollMs ?? 700;
  const vivo = options.vivo ?? llmDelayMs >= 500;

  const sim = await openSimDb(dataDir);
  const store = new PgliteStoreClass(sim.db, null);
  const hub = new Hub();
  const service = observeStore(store.asService(), hub) as PgliteDataStore;
  const userStores = new Map<string, HqStore>();
  const userStore = (userId: string): HqStore => {
    let s = userStores.get(userId);
    if (!s) {
      s = observeStore(store.asUser(userId), hub);
      userStores.set(userId, s);
    }
    return s;
  };

  const bus = new InMemoryEventBus();
  bus.subscribeAll((e) => hub.topics(e.workspaceId, ...topicsOfEvent(e)));

  mkdirSync(driveDir, { recursive: true });
  const drive = new LocalFsDrive({ rootDir: driveDir, userName: 'HQ Lab (simulato)' });
  const agentsDir = options.agentsDir ?? join(root, 'agents');
  const registry = new AgentRegistry({ store: service, agentsDir });
  for (const ws of WORKSPACES) {
    const sync = await registry.sync(ws);
    if (sync.problems.length > 0)
      console.warn(
        `[hq] ${sync.problems.length} manifest scartati: ${sync.problems.map((p) => p.message).join(' | ')}`,
      );
  }

  // --- chat della squadra: il narratore racconta gli eventi del bus (ruolo service: è lavoro del server, mai del
  // browser); le persone scrivono come se stesse (`chatFor`), con le RLS. Nessun agente legge mai la chat.
  const serviceChat = new ChatService({ store: service, bus });
  const chatNarrator = new ChatNarrator({
    chat: serviceChat,
    store: service,
    agents: registry,
    onError: (e) => console.warn('[hq] chat:', e instanceof Error ? e.message : String(e)),
  });
  chatNarrator.attach(bus);
  // --- notifiche push: il notificatore ascolta il bus (stessi eventi di chat e Telegram) e spedisce dal server fidato
  // (ruolo di servizio); le persone iscrivono i propri dispositivi con la loro sessione (`push.repoFor`, RLS)
  const pushOpt =
    options.push === false || process.env.HQ_PUSH?.trim().toLowerCase() === 'off' ? false : options.push;
  const pushCfg = pushOpt === false ? undefined : pushOpt;
  const vapid =
    pushOpt === false
      ? null
      : pushOpt?.vapid !== undefined
        ? pushOpt.vapid
        : loadVapid({
            file:
              pushOpt?.vapidFile !== undefined
                ? pushOpt.vapidFile
                : dataDir === null
                  ? null
                  : join(dirname(dataDir), 'vapid.json'),
            simulated: isSimulatedMode(),
            onLog: (l) => console.warn('[hq]', l),
          });
  const pushSender: PushSender | null =
    pushOpt === false ? null : (pushOpt?.sender ?? (vapid ? new WebPushSender(vapid) : null));
  const notifier = pushSender
    ? new PushNotifier({
        directory: createPushDirectory(new PgGateway(sim.db, null)),
        sender: pushSender,
        ...(pushCfg?.windowMs !== undefined ? { windowMs: pushCfg.windowMs } : {}),
        ...(pushCfg?.clock ? { clock: pushCfg.clock } : {}),
        onLog: (l) => console.warn('[hq]', l),
      })
    : null;
  notifier?.attach(bus);
  const push: PushRuntime = {
    enabled: notifier !== null && vapid !== null,
    publicKey: vapid?.publicKey ?? null,
    notifier,
    repoFor: (userId) => createPushRepository(new PgGateway(sim.db, userId)),
  };

  // risposte tra agenti (contratti 1.5): sul "computer" che ha pubblicato il messaggio, con il Claude finto (frasi
  // d'esempio nella voce dell'eroe, nessun consumo); interruttore e tetti del workspace nel DB
  const repliers: Array<{ idle(): Promise<void> }> = [];
  const attachReplies = (chat: ChatService, store: HqStore): ChatReplier => {
    const r = new ChatReplier({
      chat,
      store,
      executor,
      agents: registry,
      bus,
      onLog: (line) => console.warn('[hq]', line),
    });
    r.attach();
    repliers.push(r);
    return r;
  };
  const chats = new Map<string, ChatService>();
  const chatFor = (userId: string): ChatService => {
    let c = chats.get(userId);
    if (!c) {
      c = new ChatService({ store: userStore(userId), bus });
      const replier = attachReplies(c, userStore(userId));
      // risposte alle PERSONE (decisioni 382-389): il "computer" è quello di chi scrive (Claude finto, nessun consumo);
      // stessa prenotazione atomica nel DB, stessi tetti, stessa scelta di chi risponde
      const person = new PersonReplier({
        userId,
        repo: createPersonRepliesRepository(new PgGateway(sim.db, userId)),
        replier,
        store: userStore(userId),
        agents: registry,
        executor,
        onLog: (line) => console.warn('[hq]', line),
      });
      repliers.push(person);
      bus.subscribe('chat.message_posted', (e) => {
        const m = e.payload.message;
        if (m.author.type === 'person' && m.author.userId === userId) person.schedule(m);
      });
      chats.set(userId, c);
    }
    return c;
  };

  // --- preparazione demo, una sola volta (il database persiste)
  const marker = await sim.db.pg.query<{ n: number }>(
    `select count(*)::int as n from hq_sim.state where key = 'demo_bootstrap'`,
  );
  if ((marker.rows[0]?.n ?? 0) === 0) {
    const capo = store.asUser(U.giovanni);
    const settings = await capo.workspaces.getSettings(SP);
    const rootFolder = await drive.createSharedRoot('Palestra Demo Pilota');
    await ensureClientFolderStructure(
      { drive, store: service.clients },
      {
        workspaceId: SP,
        clientId: PILOT_CLIENT_ID,
        rootFolderId: rootFolder.id,
        template: settings.folderTemplate,
      },
    );
    await capo.clients.setAgentEnabled(PILOT_CLIENT_ID, 'clark-kent', true);
    await capo.clients.setAgentEnabled(PILOT_CLIENT_ID, 'tony-stark', true);
    // spie dei connettori: verdi per quelli dichiarati dal computer di ciascuno
    const devices = (
      await sim.db.pg.query<{
        id: string;
        user_id: string;
        workspace_id: string;
        capabilities: string[];
      }>('select id, user_id, workspace_id, capabilities from public.devices')
    ).rows;
    for (const d of devices)
      for (const c of new Set([...d.capabilities, 'claude']))
        await service.collaboration.upsertConnectorStatus({
          workspaceId: d.workspace_id,
          userId: d.user_id,
          deviceId: d.id,
          connectorId: c,
          light: 'green',
          accountLabel: null,
          latencyMs: 140 + ((c.length * 37) % 120),
          detail: null,
        });
    await sim.db.pg.query(`insert into hq_sim.state (key, value) values ('demo_bootstrap', 'ok')`);
  }

  // --- Claude finto e porte finte (anche per le risposte in chat: `purpose: 'chat-reply'`)
  const responder = createFakeResponder({ store: service, agents: registry });
  const executor = new FakeExecutor({
    responder: vivo ? officinaResponder(responder, { store: service, agents: registry }) : responder,
    delayMs: llmDelayMs,
    ...(vivo ? { eventDelayMs: Math.min(600, Math.max(20, Math.round(llmDelayMs / 5))) } : {}),
  });
  // testo dal vivo: va al flusso SSE e non si salva
  const live: RunLivePublisher = {
    publish: (l, ws) => {
      hub.runLive(ws, l);
      return options.live?.publish(l, ws);
    },
  };
  attachReplies(serviceChat, service);
  const ghl = new FakeGhlPort();
  const meta = new FakeMetaAdsPort();
  const playbooks = new FsPlaybookProvider(join(root, 'playbooks'));
  const spendGate = new ActionGate(service, { spendPolicy: costsSpendPolicy });

  // --- esecuzione delle azioni approvate (simulata, una volta sola)
  const rootFolderOf = async (clientId: Id): Promise<string> => {
    const folders = await service.clients.listDriveFolders(clientId);
    const r = folders.find((f) => f.isRoot);
    if (!r) throw new Error('il cliente non ha una cartella Drive collegata');
    return r.driveFolderId;
  };
  const locationOf = async (clientId: Id | null, svc: string): Promise<string> => {
    const acc = clientId
      ? (await service.clientExtras.listAccounts(clientId)).find((a) => a.service === svc)
      : null;
    if (!acc) throw new Error(`nessun account ${svc} agganciato al cliente`);
    return acc.externalId;
  };
  const imageSpendHandler: ActionHandler = async ({ draft, payload }) => {
    const est = imageEstimate(payload);
    const images = est.images;
    const manifest = registry.get(draft.agentSlug)?.manifest;
    const decision = await spendGate.authorizeSpend({
      workspaceId: draft.workspaceId,
      clientId: draft.clientId,
      kind: 'image',
      estimatedEur: est.eur,
      unverified: est.unverified,
      maxPerRunEur: manifest?.cost.maxPerRunEur ?? null,
      confirmedBy: draft.decidedBy,
    });
    if (!decision.allowed) throw new GateError(decision);
    const driveLinks = [];
    const rootId = draft.clientId ? await rootFolderOf(draft.clientId) : null;
    if (rootId && draft.clientId)
      for (let i = 1; i <= images; i++) {
        const w = await writeAgentOutput(
          { drive, store: service.clients },
          {
            workspaceId: draft.workspaceId,
            clientId: draft.clientId,
            rootFolderId: rootId,
            agentSlug: draft.agentSlug,
            title: `Creatività ${i} di ${images}`,
            extension: 'svg',
            mimeType: 'image/svg+xml',
            folder: '03_Marketing/Ads Meta',
            runId: draft.runId,
            draftId: draft.id,
            content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1350"><rect width="1080" height="1350" fill="#E63946"/><text x="540" y="675" font-size="64" fill="#fff" text-anchor="middle" font-family="sans-serif">Creativa simulata ${i}/${images}</text></svg>`,
          },
        );
        driveLinks.push(w.link);
      }
    await new CostLedger(service.costs).record({
      workspaceId: draft.workspaceId,
      service: est.service,
      model: est.model,
      units: images,
      unit: 'generation',
      estimatedEur: est.eur,
      actualEur: est.eur,
      runId: draft.runId,
      draftId: draft.id,
      clientId: draft.clientId,
      userId: draft.decidedBy,
      accountLabel: 'Account personale (simulato)',
      confirmedBy: draft.decidedBy,
      mode: 'confirm',
    });
    return {
      result: { simulata: true, immagini: images, spesaEur: est.eur, nota: decision.note ?? null },
      driveLinks,
    };
  };
  // Video ads: la stima viene dalle clip dello schema (`generazioni`: modello e durata di ognuna), non da `immagini`,
  // che il payload di script-video-ads non ha. I video chiedono sempre conferma: qui la conferma è il Capo che ha
  // approvato la bozza di spesa.
  const videoSpendHandler: ActionHandler = async ({ draft, payload }) => {
    const est = videoEstimate(payload);
    const manifest = registry.get(draft.agentSlug)?.manifest;
    const decision = await spendGate.authorizeSpend({
      workspaceId: draft.workspaceId,
      clientId: draft.clientId,
      kind: 'video',
      estimatedEur: est.eur,
      unverified: est.unverified,
      maxPerRunEur: manifest?.cost.maxPerRunEur ?? null,
      confirmedBy: draft.decidedBy,
    });
    if (!decision.allowed) throw new GateError(decision);
    const driveLinks = [];
    const rootId = draft.clientId ? await rootFolderOf(draft.clientId) : null;
    if (rootId && draft.clientId)
      for (let i = 1; i <= est.clips; i++) {
        const w = await writeAgentOutput(
          { drive, store: service.clients },
          {
            workspaceId: draft.workspaceId,
            clientId: draft.clientId,
            rootFolderId: rootId,
            agentSlug: draft.agentSlug,
            title: `Clip video ${i} di ${est.clips}`,
            extension: 'svg',
            mimeType: 'image/svg+xml',
            folder: '03_Marketing/Ads Meta',
            runId: draft.runId,
            draftId: draft.id,
            content: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="#E63946"/><text x="540" y="960" font-size="64" fill="#fff" text-anchor="middle" font-family="sans-serif">Clip simulata ${i}/${est.clips}</text></svg>`,
          },
        );
        driveLinks.push(w.link);
      }
    await new CostLedger(service.costs).record({
      workspaceId: draft.workspaceId,
      service: est.service,
      model: est.model,
      units: est.clips,
      unit: 'generation',
      estimatedEur: est.eur,
      actualEur: est.eur,
      runId: draft.runId,
      draftId: draft.id,
      clientId: draft.clientId,
      userId: draft.decidedBy,
      accountLabel: 'Account personale (simulato)',
      confirmedBy: draft.decidedBy,
      mode: 'confirm',
    });
    return {
      result: { simulata: true, clip: est.clips, spesaEur: est.eur, nota: decision.note ?? null },
      driveLinks,
    };
  };
  const handlers: Record<string, ActionHandler> = {
    'clark-kent.richiesta-recensione': async ({ draft, payload }) => {
      const p = payload as {
        contactId: string;
        testo: string;
        mcp?: { params?: { body?: { message?: string } } };
      };
      if (p.mcp?.params?.body?.message !== undefined && p.mcp.params.body.message !== p.testo)
        throw new Error('il testo della bozza e quello della chiamata mcp non coincidono');
      // Simulazione della chiamata `send-a-new-message` approvata (SMS). La porta protetta lega `canale` del
      // payload, che le bozze eseguibili non hanno più (limite noto 3 di CONNETTORI.md §6): qui si usa la porta finta.
      await ghl.sendReviewRequest({
        locationId: await locationOf(draft.clientId, 'ghl'),
        contactId: p.contactId,
        channel: 'SMS',
        text: p.testo,
        draftId: draft.id,
      });
      return { result: { inviata: true, simulata: true, contactId: p.contactId } };
    },
    'tony-stark.creativita-statiche': imageSpendHandler,
    'tony-stark.script-video-ads': videoSpendHandler,
  };
  const actionExecutor = new ApprovedActionExecutor({
    store: service,
    bus,
    agents: registry,
    handlers,
    gate: spendGate,
    spendPricer: listinoSpendPricer,
  });

  // --- worker in-process: uno per ogni computer del seed (come l'app desktop di ciascuno)
  const runners = new Map<string, Runner>();
  const workers: Worker[] = [];
  const runnerFor = (userId: string): Runner => {
    let r = runners.get(userId);
    if (!r) {
      const s = userStore(userId);
      const materials = createMaterialsRefresher({ drive, store: s, bus });
      r = new Runner({
        store: s,
        executor,
        drive,
        bus,
        agents: registry,
        playbooks,
        outputWriter: driveOutputWriter({ drive, store: s.clients }),
        // come sul computer vero: i file caricati nella cartella del cliente arrivano alla run (decisione 556)
        refreshMaterials: async (input) => materialsReport(await materials.refresh(input)),
        mcpTools: mcpToolPolicies(),
        spendPricer: listinoSpendPricer,
        chat: chatFor(userId),
        live,
        // nella simulazione il testo si aggiorna più spesso: non c'è una quota di messaggi da rispettare
        ...(vivo ? { liveEveryMs: 600 } : {}),
      });
      runners.set(userId, r);
    }
    return r;
  };
  const transcriber = pickTranscriber(options.transcriber, options.telegram?.real !== undefined);
  // il bot è creato dopo `rt` (agisce come le persone passando dal servizio): i worker lo raggiungono quando serve
  let telegram: TelegramServer | null = null;
  const tg = (): TelegramServer => {
    if (!telegram) throw new Error('bot Telegram non ancora pronto');
    return telegram;
  };
  const roles = new Map(
    (
      await sim.db.pg.query<{ user_id: string; role: string }>('select user_id, role from public.members')
    ).rows.map((r) => [r.user_id, r.role]),
  );
  const deviceRows = (
    await sim.db.pg.query<{ id: string; user_id: string; workspace_id: string }>(
      'select id, user_id, workspace_id from public.devices order by created_at',
    )
  ).rows;
  const caps = async (deviceId: string): Promise<string[]> =>
    (
      await sim.db.pg.query<{ capabilities: string[] }>(
        'select capabilities from public.devices where id = $1',
        [deviceId],
      )
    ).rows[0]?.capabilities ?? [];
  const importBucket = new FakeImportBucket();
  const simStyleRepo = (userId: string) => {
    const repo = createStyleRepository(new PgGateway(sim.db, userId));
    const notify = async <T extends { workspaceId: string }>(p: Promise<T>): Promise<T> => {
      const row = await p;
      hub.topics(row.workspaceId, 'style', 'memory', 'activity');
      return row;
    };
    return {
      getRun: repo.getRun,
      listExamples: repo.listExamples,
      report: (id: string, input: Parameters<typeof repo.report>[1]) => notify(repo.report(id, input)),
      reportGhl: (
        id: string,
        status: Parameters<typeof repo.reportGhl>[1],
        ex: Parameters<typeof repo.reportGhl>[2],
      ) => notify(repo.reportGhl(id, status, ex)),
    };
  };
  // «Passa a Claude Code» (decisioni 510-514): lanciatore finto, nessuna finestra e nessun Claude
  const simClaudeCode = createSimClaudeCode({
    tickMs: Math.min(llmDelayMs, 1500),
    onChange: (ws) => hub.topics(ws, 'claudeCode'),
  });
  const fakeDropbox = new FakeDropboxReader()
    .add(
      '/clienti/palestra demo/note/listino 2025.txt',
      'Listino 2025: abbonamento annuale prezzo 480 euro, offerta di settembre sconto del 10%',
    )
    .add(
      '/clienti/palestra demo/chat/riunione.txt',
      'Riunione del 2025-09-12: il titolare vuole un tono diretto, senza sconti oltre il 10%',
    );
  if (options.workers !== false)
    for (const d of deviceRows) {
      const s = userStore(d.user_id);
      // inventario di Claude Code del computer (in produzione lo riporta il runner; qui uno dimostrativo)
      void s.inventory
        .report(demoInventory(d.id, deviceRows.filter((x) => x.user_id === d.user_id).indexOf(d)))
        .catch(() => undefined);
      const worker = new Worker({
        queue: new JobQueue({ jobs: s.jobs, bus }),
        workspaceId: d.workspace_id,
        deviceId: d.id,
        userId: d.user_id,
        capabilities: async () => [
          ...new Set([
            // un Viewer non lancia agenti: il suo computer non prende i job di run (le RLS sulle run lo rifiuterebbero)
            ...(roles.get(d.user_id) === 'viewer' ? [] : ['claude', CLAUDE_CODE_CAPABILITY]),
            ...(await caps(d.id)).filter(
              (c) => c !== TRANSCRIBER_CAPABILITY && !(c === 'claude' && roles.get(d.user_id) === 'viewer'),
            ),
            // un Viewer non dichiara il trascrittore: dal bot non potrebbe nemmeno mandare ordini
            ...(transcriber && roles.get(d.user_id) !== 'viewer' && (await transcriber.available())
              ? [TRANSCRIBER_CAPABILITY]
              : []),
          ]),
        ],
        handlers: {
          ...createDefaultHandlers({ runner: runnerFor(d.user_id), store: s }),
          // import dello storico (B6): sul computer di chi l'ha chiesto, con i finti (nessun Claude vero, nessuna rete)
          history_import: withStyleGuide(
            createHistoryImportHandler({
              store: s,
              reader: new FakeHistoryReader(undefined, { delayMs: Math.min(llmDelayMs, 900) }),
              bucket: importBucket,
              drive,
              dropbox: fakeDropbox,
              chat: chatFor(d.user_id),
            }),
            // guida di stile del cliente (decisioni 431-438): stesso gestore del computer vero, con GHL, pagine e Claude
            // finti (nessuna rete, nessuna chiamata a GoHighLevel). Ogni avanzamento ricarica la sezione «Stile».
            createStyleGuideHandler({
              repo: simStyleRepo(d.user_id),
              store: s,
              writer: new FakeStyleWriter(Math.min(llmDelayMs, 1500)),
              fetcher: new FakePageFetcher({}, SIM_STYLE_PAGE),
              ghl: new FakeStyleGhlReader(undefined, Math.min(llmDelayMs, 1200)),
              bucket: importBucket,
              pollMs: Math.min(pollMs, 500),
            }),
          ),
          // rilevamento degli account GHL e Meta: sul computer di chi l'ha chiesto, con account di esempio (nessun Claude vero)
          // cambio dell'account Claude dall'app (decisioni 401-408): stesso gestore del computer vero, con un processo di accesso finto
          health_check: async (job): Promise<Record<string, string>> => {
            if ((job.payload as { action?: unknown }).action !== SWITCH_ACTION)
              return { controllo: 'simulato' };
            const repo = createClaudeLoginRepository(new PgGateway(sim.db, d.user_id));
            const r = await runClaudeAccountSwitch(job, d.user_id, {
              port: {
                report: (id, input) => repo.report(id, input as never),
                takeCode: (id) => repo.takeCode(id),
              },
              spawnLogin: () => new SimLoginProcess(),
              logout: async () => {},
              readAccount: async () => ({
                installed: true,
                account: { loggedIn: true, orgId: null, ...SIM_ACCOUNT },
              }),
              gate: { begin: () => null, end: () => {} },
              refresh: async () => {
                for (const st of await s.collaboration.listConnectorStatus(d.workspace_id, {
                  userId: d.user_id,
                }))
                  if (st.connectorId === 'claude')
                    await s.collaboration.upsertConnectorStatus({
                      workspaceId: st.workspaceId,
                      userId: st.userId,
                      deviceId: st.deviceId,
                      connectorId: 'claude',
                      light: 'green',
                      accountLabel: SIM_ACCOUNT_LABEL,
                      latencyMs: st.latencyMs,
                      detail: 'Claude Code pronto',
                    });
              },
              pollEveryMs: 400,
            });
            return { esito: r.outcome };
          },
          claude_code_session: simClaudeCode.handler(
            d.user_id,
            createClaudeCodeRepository(new PgGateway(sim.db, d.user_id)),
          ),
          account_discovery: createAccountDiscoveryHandler({
            store: s,
            searcher: new FakeAccountSearcher({ delayMs: Math.min(llmDelayMs, 1200) }),
          }),
          ...(transcriber
            ? {
                transcription: createTranscriptionHandler({
                  transcriber,
                  audio: { get: (path) => tg().audio.get(path), remove: (path) => tg().audio.remove(path) },
                  dictation: createDictationRepository(new PgGateway(sim.db, d.user_id)),
                  repo: {
                    submitTranscript: (...a) =>
                      tg()
                        .repoFor(d.user_id)
                        .submitTranscript(...a),
                  },
                }),
              }
            : {}),
        },
        pollEveryMs: pollMs,
        heartbeatEveryMs: 20_000,
        retryInSeconds: 30,
        onError: (e) => console.warn(`[hq] worker ${d.id.slice(0, 8)}:`, (e as Error).message),
      });
      worker.start();
      workers.push(worker);
    }

  const launchers = new Map<string, AgentLauncher>();
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const next = (queues.get(key) ?? Promise.resolve()).then(fn);
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, tail);
    void tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return next;
  };
  const rt: Runtime = {
    options: { llmDelayMs, pollMs },
    root: store,
    service,
    gateway: (userId) => new PgGateway(sim.db, userId),
    hub,
    transcriber,
    sweepDictations: () => sweepDictations(rt.gateway, tg().audio),
    sweepJobs: () =>
      sweepExpiredJobs({
        workspaces: WORKSPACES,
        jobs: service.jobs,
        narrator: chatNarrator,
        notifier,
        hub,
        telegramChanged: () => tg().changed(),
        maxAgeSeconds: options.jobs?.expireAfterSeconds ?? JOB_EXPIRY_SECONDS_DEFAULT,
        onLog: (line) => console.warn('[hq]', line),
      }),
    bus,
    registry,
    chatNarrator,
    chatFor,
    personRepliesFor: (userId) => createPersonRepliesRepository(new PgGateway(sim.db, userId)),
    drive,
    importUploads: importBucket,
    driveDir,
    ghl,
    meta,
    executor,
    get telegram() {
      return tg();
    },
    push,
    dataDir,
    userStore,
    launcher(userId) {
      let l = launchers.get(userId);
      if (!l) {
        l = new AgentLauncher({ store: userStore(userId), agents: registry, narrator: chatNarrator });
        launchers.set(userId, l);
      }
      return l;
    },
    executeDraft: (draftId, executedBy) => actionExecutor.execute(draftId, executedBy),
    hasHandler: (slug, action) => `${slug}.${action}` in handlers,
    simulated: true,
    manifests: registry,
    notify: hub,
    publish: (event) => bus.publish(event),
    async resolveDriveRoot(raw): Promise<DriveRoot> {
      // nel Drive simulato si può incollare il link di una cartella già esistente oppure scrivere un nome: la cartella si crea
      const isLink = parseDriveFolderUrl(raw) != null || /^simdrive_/.test(raw);
      let folder: Awaited<ReturnType<typeof resolveClientRootFolder>>;
      if (!isLink && raw.length > 0 && !/[\\/:]/.test(raw)) folder = await drive.createSharedRoot(raw);
      else {
        if (!isLink)
          throw new DataError(
            'invalid',
            'Il link non sembra quello di una cartella Drive: deve contenere "/folders/" e l’id.',
          );
        folder = await resolveClientRootFolder(drive, raw);
        // la radice del Drive simulato non è la cartella di un cliente (la struttura finirebbe in cima al Drive)
        if (folder.id === drive.idForPath(''))
          throw new DataError('invalid', 'Scegli la cartella del cliente, non la radice del Drive.');
      }
      return { id: folder.id, url: folder.url };
    },
    async driveStructure(input): Promise<DriveStructureResult> {
      const store = userStore(input.userId);
      const settings = await store.workspaces.getSettings(input.workspaceId);
      await ensureClientFolderStructure(
        { drive, store: store.clients },
        {
          workspaceId: input.workspaceId,
          clientId: input.clientId,
          rootFolderId: input.rootFolderId,
          template: settings.folderTemplate,
          actor: { type: 'person', userId: input.userId },
        },
      );
      return { mode: 'done' };
    },
    get dictation(): DictationRuntime {
      return { transcriber, gateway: rt.gateway, audio: tg().audio };
    },
    async demoSignIn(email) {
      const rows = await new PgGateway(sim.db, null).select('members', {
        where: [f.eq('email', email)],
        limit: 1,
      });
      const m = rows[0];
      if (!m) return null;
      return {
        userId: m.user_id as string,
        displayName: m.display_name as string,
        email: m.email as string,
        avatarColor: (m.avatar_color as string | null) ?? null,
        simulated: true,
      };
    },
    async stopRun(run) {
      for (const r of runners.values()) if (r.stop(run.id)) return true;
      return false;
    },
    serial,
    async idle(timeoutMs = 15_000) {
      const t0 = Date.now();
      for (;;) {
        const q = await sim.db.pg.query<{ n: number }>(
          `select count(*)::int as n from public.job_queue where status in ('queued','claimed','running')`,
        );
        if ((q.rows[0]?.n ?? 0) === 0 && workers.every((w) => w.activeJobs.length === 0)) {
          // le risposte in chat partono dopo la run: si aspettano anche quelle
          await Promise.all(repliers.map((r) => r.idle()));
          return;
        }
        if (Date.now() - t0 > timeoutMs) throw new Error('la coda non si è svuotata in tempo');
        await new Promise((r) => setTimeout(r, 25));
      }
    },
    async close() {
      clearInterval(dictationSweep);
      if (jobSweep) clearInterval(jobSweep);
      for (const w of workers) w.stop();
      await simClaudeCode.stop();
      notifier?.close();
      await notifier?.idle();
      await telegram?.stop();
      await Promise.all(repliers.map((r) => r.idle()));
      bus.close();
      await sim.db.close();
    },
  };
  const dictationSweep = setInterval(() => void rt.sweepDictations().catch(() => undefined), 60_000);
  dictationSweep.unref();
  // job rimasti in coda perché nessun computer idoneo li prende: chiusi con avviso (come lo sweep delle dettature)
  const jobSweep =
    options.jobs?.sweepMs === false
      ? null
      : setInterval(() => void rt.sweepJobs().catch(() => undefined), options.jobs?.sweepMs ?? 60_000);
  jobSweep?.unref();
  telegram = createTelegramServer({
    db: sim.db,
    hub,
    actions: createPersonActions(rt),
    appUrl: options.telegram?.appUrl === undefined ? appUrlFromEnv(process.env) : options.telegram.appUrl,
    ...(options.telegram?.real ? { real: options.telegram.real } : {}),
    ...(options.telegram?.drainMs !== undefined ? { drainMs: options.telegram.drainMs } : {}),
    ...(options.telegram?.sweepMs !== undefined ? { sweepMs: options.telegram.sweepMs } : {}),
    onLog: (line) => console.warn('[hq]', line),
  });
  return rt;
}

export { appUrlFromEnv };

/**
 * Trascrittore dei vocali. Con il bot vero il default è `off`: il finto restituisce testo inventato e farebbe partire
 * ordini che nessuno ha detto. Con `whisper` ma senza programma o modello configurati: `off` e un avviso.
 */
export function pickTranscriber(
  requested: RuntimeOptions['transcriber'] | undefined,
  realBot: boolean,
  env: Record<string, string | undefined> = process.env,
  warn: (line: string) => void = (l) => console.warn('[hq]', l),
): VoiceTranscriber | null {
  if (requested && typeof requested === 'object') return requested;
  const mode = (requested ?? env.HQ_TRANSCRIBER ?? '').trim().toLowerCase();
  if (mode === 'fake') {
    if (!realBot) return new FakeVoiceTranscriber();
    warn(
      'HQ_TRANSCRIBER=fake non è ammesso con il bot vero (inventerebbe il testo): vocali spenti, si scrive con /ordine',
    );
    return null;
  }
  if (mode === 'whisper' || mode === 'whisper-cpp') {
    const t = transcriberFromEnv({ ...env, HQ_TRANSCRIBER: 'whisper-cpp' });
    if (!t)
      warn(
        'HQ_TRANSCRIBER=whisper ma mancano HQ_WHISPER_BIN o HQ_WHISPER_MODEL: vocali spenti, si scrive con /ordine',
      );
    return t;
  }
  if (mode === 'off') return null;
  return realBot ? null : new FakeVoiceTranscriber();
}

/**
 * Modalità simulata **dichiarata**: `HQ_MODE=simulated` (in sviluppo lo imposta `apps/web/.env.development`).
 * Senza la variabile non si presume nulla: niente runtime simulato e niente identità demo.
 */
export const isSimulatedMode = (env: NodeJS.ProcessEnv = process.env): boolean => env.HQ_MODE === 'simulated';

// ---- singleton del processo (sopravvive agli hot reload di Next)
const KEY = Symbol.for('hq.web.runtime');
type G = typeof globalThis & { [KEY]?: Promise<Runtime> };

export function getRuntime(options?: RuntimeOptions): Promise<Runtime> {
  const g = globalThis as G;
  if (!g[KEY]) {
    if (!isSimulatedMode())
      return Promise.reject(
        new Error(
          `HQ_MODE=${process.env.HQ_MODE ?? '(non impostato)'}: il backend del frontend gira solo con HQ_MODE=simulated; il collegamento a Supabase reale non è ancora cablato`,
        ),
      );
    g[KEY] = createRuntime({
      dataDir: process.env.HQ_PERSIST === '0' ? null : undefined,
      driveDir: process.env.HQ_PERSIST === '0' ? null : undefined,
      stateFile: process.env.HQ_PERSIST === '0' ? null : undefined,
      llmDelayMs: process.env.HQ_LLM_DELAY_MS ? Number(process.env.HQ_LLM_DELAY_MS) : undefined,
      pollMs: process.env.HQ_POLL_MS ? Number(process.env.HQ_POLL_MS) : undefined,
      ...(options?.telegram || !realTelegramFromEnv(process.env)
        ? {}
        : { telegram: { real: realTelegramFromEnv(process.env) as RealTelegramOptions } }),
      ...options,
    }).catch((e) => {
      g[KEY] = undefined;
      throw e;
    });
  }
  return g[KEY] as Promise<Runtime>;
}
