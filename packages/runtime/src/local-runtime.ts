import { join } from 'node:path';
import { mcpToolPolicies } from '@hq/connectors';
import type { ExecFn } from '@hq/connectors/node';
import { mcpServerNamesFromCli } from '@hq/connectors/node';
import type { RunLivePublisher } from '@hq/core';
import {
  ActionGate,
  BROWSER_CAPABILITY,
  type BrowserRunSupport,
  ChatNarrator,
  ChatReplier,
  ChatService,
  type ClaudeExecutor,
  cleanupStaleRunDirs,
  createDefaultHandlers,
  createTranscriptionHandler,
  type DataStore,
  type DictationRepository,
  type DriveClient,
  type EventBus,
  fsSkillSource,
  InMemoryEventBus,
  type JobHandler,
  type JobKind,
  type LoadedAgent,
  LocalCliExecutor,
  type LocalCliExecutorOptions,
  MEDIA_CAPABILITY,
  type MediaGenerator,
  type MetaAdsPort,
  type MetaConnectionProbe,
  type PlaybookProvider,
  Runner,
  type SpendPricer,
  type StaleRunDirsOptions,
  type StaleRunDirsReport,
  type TelegramRepository,
  TRANSCRIBER_CAPABILITY,
  type VoiceAudioStore,
  type VoiceTranscriber,
} from '@hq/core';
import { costsSpendPolicy, estimateCost, listinoSpendPricer } from '@hq/costs';
import { driveOutputWriter } from '@hq/drive';
import { claudeVersionCheck } from './claude-version.ts';
import { createHistoryImportHandler, type HistoryImportDeps } from './history-import/handler.ts';
import { ClaudeHistoryReader } from './history-import/reader.ts';
import { createMaterialsRefresher, type MaterialsRefresher, materialsReport } from './materials.ts';

export interface LocalRuntimeOptions {
  /** Lo store di chi esegue (la persona di questo computer: le RLS valgono per lei). */
  store: DataStore;
  drive: DriveClient;
  agents: { get(slug: string): LoadedAgent | undefined };
  bus?: EventBus;
  playbooks?: PlaybookProvider;
  /**
   * Browser degli agenti (decisioni 257-264, `createBrowserSupport`): se `available` le run con `browser` nel manifest
   * lo ricevono e il computer dichiara la capacità `browser`. Senza: nessun browser.
   */
  browser?: BrowserRunSupport;
  /** Esecutore di Claude Code (default: il CLI locale con `claudeCommand`). Nei test: `FakeExecutor`. */
  executor?: ClaudeExecutor;
  executorOptions?: LocalCliExecutorOptions;
  /** Sonda del collegamento Meta (senza, gli strumenti Meta restano fuori dalle run). */
  metaConnection?: MetaConnectionProbe;
  /** Porta Meta per la pubblicazione dei post programmati (job `publish`). Senza, il job non è gestito. */
  metaAds?: MetaAdsPort;
  cwd?: string;
  /** Cartella delle skill di progetto (`.claude/skills`): il runner ne mette il testo nel prompt (decisione 479). */
  skillsDir?: string;
  usdToEur?: number;
  now?: () => Date;
  /** Funzione che esegue i comandi del CLI (`claude --version`, `claude mcp list`); nei test una finta. */
  exec?: ExecFn;
  /** Disattiva il controllo della versione del CLI (solo per esecutori finti nei test). */
  skipCliCheck?: boolean;
  /**
   * Chat della squadra: il narratore si iscrive al bus e racconta gli eventi in chat (default: sì). `false` lo lascia
   * scollegato (resta `runtime.chatNarrator`, da collegare con `attach`).
   */
  chatNarrator?: boolean;
  /** Host dell'app ammessi nei link della chat (oltre a Drive e Documenti Google). */
  chatAllowedHosts?: string[];
  /** Racconto dal vivo delle run (Officina, decisione 502): senza, il CLI non manda il testo parziale. */
  live?: RunLivePublisher;
  /** Connettori mai concessi alle run di questo runtime (es. negli evals `['gmail']`). */
  excludeConnectors?: readonly string[];
  /**
   * Pulizia all'avvio delle cartelle temporanee `hq-run-*` / `hq-guard-*` rimaste da run interrotte (default: sì,
   * più vecchie di 6 ore, solo dell'utente, mai di run in corso). `false` la salta (test, evals).
   */
  cleanupTempDirs?: boolean | StaleRunDirsOptions;
  /**
   * Risposte tra agenti in chat (contratti 1.5, default: sì): un agente menzionato in un `handoff`/`question` di un
   * altro agente pubblicato da QUESTO computer risponde una volta, con il modello leggero e senza strumenti, dopo la
   * run. Valgono comunque l'interruttore e i tetti del workspace (nel DB). `false`: nessuna risposta da qui.
   */
  chatReplies?: boolean;
  /** Log delle risposte non pubblicate (fallite, scartate, tetti). */
  onChatReplyLog?: (line: string) => void;
  /**
   * Trascrizione dei vocali di Telegram (decisione 150): senza un trascrittore LOCALE (whisper.cpp con
   * `HQ_WHISPER_BIN` e `HQ_WHISPER_MODEL`, o il finto) questo computer non dichiara la capacità `transcriber` e non
   * gestisce il job `transcription`. Mai servizi a pagamento. `audio` legge dallo Storage privato con la sessione di
   * chi esegue; `telegram` consegna il testo (`submit_telegram_transcript`, solo per il job che questo computer tiene).
   */
  /**
   * Import dello storico (job `history_import`, decisioni 245-251): senza questa opzione il job non è gestito. Il lettore
   * di default è Claude Code (`executor`, senza strumenti).
   */
  historyImport?: Partial<Omit<HistoryImportDeps, 'store'>>;
  /** Chi genera immagini e video dopo l'ok alla spesa (decisione 554). Senza, si fanno a mano. */
  media?: MediaGenerator & { available(): Promise<boolean> };
  transcription?: {
    transcriber: VoiceTranscriber;
    audio: Pick<VoiceAudioStore, 'get'> & Partial<Pick<VoiceAudioStore, 'remove'>>;
    telegram: Pick<TelegramRepository, 'submitTranscript'>;
    /** Dettatura dall'app (decisione 177): stesso job, il testo torna alla persona. Obbligatorio con il trascrittore. */
    dictation: Pick<DictationRepository, 'submitTranscript'>;
  };
}

export interface LocalRuntime {
  runner: Runner;
  gate: ActionGate;
  executor: ClaudeExecutor;
  bus: EventBus;
  /** Chat della squadra della persona di questo computer (post, list, markRead, unreadCounts, channels). */
  chat: ChatService;
  /** Narratore degli eventi in chat (già collegato al bus, salvo `chatNarrator: false`). */
  chatNarrator: ChatNarrator;
  /** Scollega il narratore dal bus (a fine vita dell'app). */
  detachChatNarrator(): void;
  /** Risposte tra agenti (già collegate alla chat, salvo `chatReplies: false`). `idle()` aspetta quelle in corso. */
  chatReplier: ChatReplier;
  /** Scollega le risposte tra agenti dalla chat. */
  detachChatReplies(): void;
  /** Listino per ricalcolare il costo delle bozze di spesa: da passare anche a `decideDraft` e `ApprovedActionExecutor`. */
  spendPricer: SpendPricer;
  /** Elenco dei materiali dei clienti aggiornato da Drive: prima di ogni run, e nel giro orario del computer (decisione 556). */
  materials: MaterialsRefresher;
  /** Versione di Claude Code verificata (lancia `ClaudeVersionError` se manca o è troppo vecchio). */
  checkClaude(): Promise<string>;
  /** Esito della pulizia all'avvio delle cartelle temporanee rimaste (null se disattivata). Non fallisce mai. */
  tempCleanup: Promise<StaleRunDirsReport | null>;
  /**
   * Capacità di questo computer che non vengono dai connettori: `transcriber` se c'è un trascrittore locale pronto
   * (da unire a quelle di `deviceCapabilities` nel `capabilities` del `Worker`). Vuoto se non è configurato.
   */
  extraCapabilities(): Promise<string[]>;
  /** Handler dei job per il `Worker`: agent_run, automation, heartbeat, publish (porta Meta) e transcription (trascrittore). */
  handlers(options?: { agentSlug?: string; actionId?: string }): Partial<Record<JobKind, JobHandler>>;
}

/**
 * Costruzione reale del Runner, una sola per app e CLI. Mette insieme ciò che i test montano a pezzi:
 * - regola di spesa unica (`costsSpendPolicy`) nel gate, e stima degli SMS dal listino (`ghl/sms`, da verificare);
 * - nomi reali dei server MCP da `claude mcp list` (cache 10 minuti) per negare le scritture con i nomi veri;
 * - strumenti MCP dal registro dei connettori (anche i server che servono strumenti senza essere il connettore);
 * - scrittura degli output su Drive;
 * - controllo della versione minima di Claude Code (2.1.295) prima di ogni esecuzione, con un messaggio chiaro;
 * - chat della squadra: messaggi `chat` delle consegne e narratore degli eventi (contratti 1.2);
 * - risposte tra agenti in chat, sul computer che ha prodotto il messaggio (contratti 1.5).
 */
export function createLocalRuntime(options: LocalRuntimeOptions): LocalRuntime {
  const bus = options.bus ?? new InMemoryEventBus();
  const tempCleanup =
    options.cleanupTempDirs === false
      ? Promise.resolve(null)
      : cleanupStaleRunDirs(typeof options.cleanupTempDirs === 'object' ? options.cleanupTempDirs : {}).catch(
          (e: unknown) => ({ removed: [], kept: [], errors: [{ dir: '', error: (e as Error).message }] }),
        );
  const executor = options.executor ?? new LocalCliExecutor(options.executorOptions);
  const gate = new ActionGate(options.store, { spendPolicy: costsSpendPolicy });
  const checkClaude = options.skipCliCheck
    ? async () => 'non controllata'
    : claudeVersionCheck(options.exec ? { exec: options.exec } : {});
  const chat = new ChatService({
    store: options.store,
    bus,
    ...(options.chatAllowedHosts ? { allowedHosts: options.chatAllowedHosts } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const chatNarrator = new ChatNarrator({ chat, store: options.store, agents: options.agents });
  let detach = options.chatNarrator === false ? () => {} : chatNarrator.attach(bus);
  const chatReplier = new ChatReplier({
    chat,
    store: options.store,
    executor,
    agents: options.agents,
    bus,
    ...(options.onChatReplyLog ? { onLog: options.onChatReplyLog } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  let detachReplies = options.chatReplies === false ? () => {} : chatReplier.attach();
  const materials = createMaterialsRefresher({
    drive: options.drive,
    store: options.store,
    bus,
    ...(options.now ? { now: options.now } : {}),
  });
  const runner = new Runner({
    store: options.store,
    chat,
    ...(options.live ? { live: options.live } : {}),
    executor,
    drive: options.drive,
    bus,
    agents: options.agents,
    ...(options.playbooks ? { playbooks: options.playbooks } : {}),
    outputWriter: driveOutputWriter({ drive: options.drive, store: options.store.clients }),
    refreshMaterials: async (input) => materialsReport(await materials.refresh(input)),
    gate,
    spendPricer: listinoSpendPricer,
    mcpTools: mcpToolPolicies(),
    mcpServerList: mcpServerNamesFromCli(options.exec ? { exec: options.exec } : {}),
    messageCost: ({ service, segments }) => {
      const est = estimateCost({ service, model: 'sms', kind: 'message', count: segments });
      return { eur: est.costEur, unverified: est.needsVerification };
    },
    preflight: async () => {
      await checkClaude();
    },
    ...(options.browser ? { browser: options.browser } : {}),
    ...(options.media ? { media: options.media } : {}),
    ...(options.metaConnection ? { metaConnection: options.metaConnection } : {}),
    ...(options.excludeConnectors ? { excludeConnectors: options.excludeConnectors } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    skills: fsSkillSource(options.skillsDir ?? join(options.cwd ?? process.cwd(), '.claude', 'skills')),
    ...(options.usdToEur !== undefined ? { usdToEur: options.usdToEur } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    runner,
    gate,
    executor,
    bus,
    chat,
    chatNarrator,
    detachChatNarrator: () => {
      detach();
      detach = () => {};
    },
    chatReplier,
    detachChatReplies: () => {
      detachReplies();
      detachReplies = () => {};
    },
    spendPricer: listinoSpendPricer,
    materials,
    tempCleanup,
    checkClaude,
    async extraCapabilities() {
      const t = options.transcription?.transcriber;
      return [
        ...(t && (await t.available().catch(() => false)) ? [TRANSCRIBER_CAPABILITY] : []),
        ...(options.browser?.available ? [BROWSER_CAPABILITY] : []),
        ...(options.media && (await options.media.available().catch(() => false)) ? [MEDIA_CAPABILITY] : []),
      ];
    },
    handlers: (o = {}) => ({
      ...createDefaultHandlers({
        runner,
        store: options.store,
        ...(options.now ? { now: options.now } : {}),
        ...(options.metaAds
          ? {
              publish: {
                store: options.store,
                agents: options.agents,
                bus,
                meta: options.metaAds,
                gate,
                ...(o.agentSlug ? { agentSlug: o.agentSlug } : {}),
                ...(o.actionId ? { actionId: o.actionId } : {}),
                ...(options.now ? { now: options.now } : {}),
              },
            }
          : {}),
      }),
      ...(options.historyImport
        ? {
            history_import: createHistoryImportHandler({
              store: options.store,
              drive: options.drive,
              reader: new ClaudeHistoryReader({ executor }),
              ...(options.now ? { now: options.now } : {}),
              ...options.historyImport,
            }),
          }
        : {}),
      ...(options.transcription
        ? {
            transcription: createTranscriptionHandler({
              repo: options.transcription.telegram,
              audio: options.transcription.audio,
              transcriber: options.transcription.transcriber,
              dictation: options.transcription.dictation,
            }),
          }
        : {}),
    }),
  };
}
