import { mcpToolPolicies } from '@hq/connectors';
import type { ExecFn } from '@hq/connectors/node';
import { mcpServerNamesFromCli } from '@hq/connectors/node';
import {
  ActionGate,
  type ClaudeExecutor,
  createDefaultHandlers,
  type DataStore,
  type DriveClient,
  type EventBus,
  InMemoryEventBus,
  type JobHandler,
  type JobKind,
  type LoadedAgent,
  LocalCliExecutor,
  type LocalCliExecutorOptions,
  type MetaAdsPort,
  type MetaConnectionProbe,
  type PlaybookProvider,
  Runner,
  type SpendPricer,
} from '@hq/core';
import { costsSpendPolicy, estimateCost, listinoSpendPricer } from '@hq/costs';
import { driveOutputWriter } from '@hq/drive';
import { claudeVersionCheck } from './claude-version.ts';

export interface LocalRuntimeOptions {
  /** Lo store di chi esegue (la persona di questo computer: le RLS valgono per lei). */
  store: DataStore;
  drive: DriveClient;
  agents: { get(slug: string): LoadedAgent | undefined };
  bus?: EventBus;
  playbooks?: PlaybookProvider;
  /** Esecutore di Claude Code (default: il CLI locale con `claudeCommand`). Nei test: `FakeExecutor`. */
  executor?: ClaudeExecutor;
  executorOptions?: LocalCliExecutorOptions;
  /** Sonda del collegamento Meta (senza, gli strumenti Meta restano fuori dalle run). */
  metaConnection?: MetaConnectionProbe;
  /** Porta Meta per la pubblicazione dei post programmati (job `publish`). Senza, il job non è gestito. */
  metaAds?: MetaAdsPort;
  cwd?: string;
  usdToEur?: number;
  now?: () => Date;
  /** Funzione che esegue i comandi del CLI (`claude --version`, `claude mcp list`); nei test una finta. */
  exec?: ExecFn;
  /** Disattiva il controllo della versione del CLI (solo per esecutori finti nei test). */
  skipCliCheck?: boolean;
}

export interface LocalRuntime {
  runner: Runner;
  gate: ActionGate;
  executor: ClaudeExecutor;
  bus: EventBus;
  /** Listino per ricalcolare il costo delle bozze di spesa: da passare anche a `decideDraft` e `ApprovedActionExecutor`. */
  spendPricer: SpendPricer;
  /** Versione di Claude Code verificata (lancia `ClaudeVersionError` se manca o è troppo vecchio). */
  checkClaude(): Promise<string>;
  /** Handler dei job per il `Worker`: agent_run, automation, heartbeat e, se c'è la porta Meta, publish. */
  handlers(options?: { agentSlug?: string; actionId?: string }): Partial<Record<JobKind, JobHandler>>;
}

/**
 * Costruzione reale del Runner, una sola per app e CLI. Mette insieme ciò che i test montano a pezzi:
 * - regola di spesa unica (`costsSpendPolicy`) nel gate, e stima degli SMS dal listino (`ghl/sms`, da verificare);
 * - nomi reali dei server MCP da `claude mcp list` (cache 10 minuti) per negare le scritture con i nomi veri;
 * - strumenti MCP dal registro dei connettori (anche i server che servono strumenti senza essere il connettore);
 * - scrittura degli output su Drive;
 * - controllo della versione minima di Claude Code (2.1.295) prima di ogni esecuzione, con un messaggio chiaro.
 */
export function createLocalRuntime(options: LocalRuntimeOptions): LocalRuntime {
  const bus = options.bus ?? new InMemoryEventBus();
  const executor = options.executor ?? new LocalCliExecutor(options.executorOptions);
  const gate = new ActionGate(options.store, { spendPolicy: costsSpendPolicy });
  const checkClaude = options.skipCliCheck
    ? async () => 'non controllata'
    : claudeVersionCheck(options.exec ? { exec: options.exec } : {});
  const runner = new Runner({
    store: options.store,
    executor,
    drive: options.drive,
    bus,
    agents: options.agents,
    ...(options.playbooks ? { playbooks: options.playbooks } : {}),
    outputWriter: driveOutputWriter({ drive: options.drive, store: options.store.clients }),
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
    ...(options.metaConnection ? { metaConnection: options.metaConnection } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(options.usdToEur !== undefined ? { usdToEur: options.usdToEur } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  return {
    runner,
    gate,
    executor,
    bus,
    spendPricer: listinoSpendPricer,
    checkClaude,
    handlers: (o = {}) =>
      createDefaultHandlers({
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
  };
}
