import type { HealthDeps } from '@hq/connectors/node';
import { HealthChecker } from '@hq/connectors/node';
import {
  type AgentRegistry,
  type ChatService,
  CLAUDE_CODE_CAPABILITY,
  type ClaudeExecutor,
  type Device,
  type DriveClient,
  deviceCapabilities,
  type EventBus,
  type HqStore,
  type Id,
  InMemoryEventBus,
  type Job,
  type JobHandler,
  type JobKind,
  JobQueue,
  type MemberRole,
  type RealtimeBridge,
  type RunLivePublisher,
  type ScheduleReport,
  type Scheduler,
  Worker,
} from '@hq/core';
import {
  type InventoryNeeds,
  InventoryReporter,
  type InventorySnapshot,
  type InventoryTarget,
  scopeInventory,
} from '../inventory/index.ts';
import type { MaterialsRefresher } from '../materials.ts';
import { type AccountSwitchGate, type ClaudeAccountContext, SWITCH_REFUSAL_RUNS } from './claude-account.ts';
import type { ComputerHandlerContext, ComputerHandlerFactory } from './handler-context.ts';
import { COMPUTER_HANDLER_FACTORIES } from './handler-registry.ts';

/** Parte di `LocalRuntime` che serve al computer (nei test: una finta). */
export interface ComputerRuntime {
  handlers(): Partial<Record<JobKind, JobHandler>>;
  extraCapabilities(): Promise<string[]>;
  executor: ClaudeExecutor;
  /** Elenco dei materiali dei clienti aggiornato da Drive (lo stesso che usa ogni run). */
  materials?: MaterialsRefresher;
  /** La chat della squadra: un post non uscito si dice lì. */
  chat?: Pick<ChatService, 'postAgent'>;
}

export interface ComputerMachine {
  /** Identificativo stabile (portachiavi): uguale in tutte le agenzie della persona. */
  machineId: string;
  name: string;
  platform: Device['platform'];
  appVersion: string;
}

export interface AgencyContext {
  workspaceId: Id;
  workspaceName: string;
  role: MemberRole;
  deviceId: Id;
  bus: EventBus;
  drive: DriveClient | null;
  /** Trasporto del racconto dal vivo delle run di quell'agenzia (assente senza Realtime). */
  live?: RunLivePublisher;
}

export interface ComputerOptions {
  /** Store della persona di questo computer (sessione Supabase: le RLS valgono per lei). */
  store: HqStore;
  userId: Id;
  machine: ComputerMachine;
  /** Un runtime per agenzia: bus, Drive e connettori di quell'agenzia, mai condivisi con un'altra. */
  createRuntime: (agency: AgencyContext) => ComputerRuntime;
  /**
   * Agenzie abilitate a mano su questo computer (file di configurazione locale). Un'agenzia di cui la persona è
   * membro ma che non è in questo elenco non parte: nessun Worker, nessuna riga `devices`, nessun job.
   */
  enabledAgencies: () => Promise<readonly Id[]> | readonly Id[];
  /** Skill e connettori richiesti dai manifest: solo questi vanno, con nome, nell'inventario di un'agenzia. */
  inventoryNeeds?: () => InventoryNeeds;
  /** Google Drive della persona per quell'agenzia (null = non collegato). */
  driveFor?: (workspaceId: Id) => Promise<DriveClient | null>;
  /** Ponte Realtime privato `hq:<workspace>` (default: nessuno). */
  realtimeFor?: (workspaceId: Id) => (RealtimeBridge & Partial<RunLivePublisher>) | undefined;
  /** Solo il Capo sincronizza manifest e prompt nel DB (gli altri non hanno il permesso). */
  registry?: Pick<AgentRegistry, 'sync'>;
  healthDeps?: (agency: AgencyContext) => HealthDeps;
  /** Risposte degli agenti alle persone (decisioni 382-389): un ascoltatore per agenzia, avviato e fermato col Worker. */
  personReplies?: (
    agency: AgencyContext,
    runtime: ComputerRuntime,
  ) => { start(): void; stop(): void } | undefined;
  /**
   * Esiti delle bozze su Drive (decisioni 448 e 450): un servizio per agenzia, avviato e fermato col Worker. Scrive il
   * file dell'esito delle bozze decise dalla persona di questo computer.
   */
  draftOutcomes?: (
    agency: AgencyContext,
    runtime: ComputerRuntime,
  ) => { start(): void; stop(): void } | undefined;
  /**
   * Materiali dei clienti su Drive (decisione 556): un giro all'avvio e uno ogni ora, così i file caricati dal cliente
   * arrivano agli agenti e all'avviso di Mira anche quando non parte nessuna run.
   */
  materials?: (
    agency: AgencyContext,
    runtime: ComputerRuntime,
  ) => { start(): void; stop(): void } | undefined;
  /** I post social programmati sono usciti davvero? (decisione 569) Un giro ogni quarto d'ora, solo se ce n'è da guardare. */
  socialCheck?: (
    agency: AgencyContext,
    runtime: ComputerRuntime,
  ) => { start(): void; stop(): void } | undefined;
  /**
   * Lavori che partono da soli (decisione 551): uno scheduler per agenzia, interrogato ogni `scheduleEveryMs` e collegato
   * al bus. Non per chi ha solo lettura. Gli orari partono solo se il Capo li ha accesi per l'agenzia.
   */
  scheduler?: (agency: AgencyContext) => Pick<Scheduler, 'tick' | 'coverPlans' | 'attachBus'>;
  scheduleEveryMs?: number;
  /** Ogni quanto si guarda se a un cliente manca il piano editoriale (decisione 585). */
  plansEveryMs?: number;
  /**
   * «Passa a Claude Code» (decisioni 515-519): presente solo dove si può aprire la finestra (Windows). Il computer
   * dichiara la capacità `claude-code` quando Claude è collegato, e avvia il ponte di ogni agenzia.
   */
  claudeCode?: {
    bridge: (agency: AgencyContext) => { start(): void; stop(): void } | undefined;
    /** Prende la richiesta di aprire la finestra mentre il computer fa un altro lavoro (senza, aspetta che finisca). */
    claim?: (deviceId: Id) => Promise<Job | null>;
    /** Le agenzie servite adesso: il ponte delle altre si spegne (la persona l'ha disabilitata o non ne fa più parte). */
    served?: (agencies: readonly Id[]) => void;
  };
  /**
   * "Cambia account Claude" dall'app (decisioni 401-408): come si parla al DB, come si avvia `claude auth login` e come si
   * legge l'account. Senza, l'azione `switch_claude_account` del job `health_check` è rifiutata.
   */
  claudeAccount?: Pick<ClaudeAccountContext, 'spawnLogin' | 'logout' | 'readAccount'> & {
    port: (agency: AgencyContext) => ClaudeAccountContext['port'];
    timeoutMs?: number;
    pollEveryMs?: number;
  };
  /** Inventario di Claude Code (una lettura per giro, una scrittura per riga `devices`). */
  collectInventory?: () => Promise<InventorySnapshot>;
  handlerFactories?: readonly ComputerHandlerFactory[];
  /** Un solo ente di cache per le capacità (il calcolo interroga la CLI): default 60 s. */
  capabilitiesTtlMs?: number;
  pollEveryMs?: number;
  heartbeatEveryMs?: number;
  /** Battito della riga `devices` (default 60 s: il claim vuole ≤ 120 s). */
  deviceTouchEveryMs?: number;
  /** Ogni quanto ricontrollare i connettori da soli (default 15 minuti; `HQ_HEALTH_EVERY_MIN` in `cli.ts`). */
  healthEveryMs?: number;
  /**
   * "Aggiorna i connettori" dall'icona (decisione 379): ogni `refreshSignalEveryMs` si chiama questa funzione, che
   * consuma il file segnale e dice se c'era. Se sì, il controllo dei connettori si rifà subito per tutte le agenzie.
   */
  refreshSignal?: () => boolean | Promise<boolean>;
  /** Ogni quanto guardare il file segnale (default 10 s). */
  refreshSignalEveryMs?: number;
  inventoryEveryMs?: number;
  now?: () => Date;
  onLog?: (line: string) => void;
  /** Chiamata a ogni battito della riga `devices` riuscito (l'app desktop lo mostra nella tray). */
  onHeartbeat?: (info: { workspaceId: Id; at: Date }) => void;
}

interface Unit {
  agency: AgencyContext;
  worker: Worker;
  device: Device;
  caps: () => Promise<string[]>;
  timers: Array<ReturnType<typeof setInterval>>;
  /** Stesso controllo dei connettori dell'avvio e del giro periodico (scrive `connector_status`). */
  check: () => Promise<void>;
  personReplies?: { start(): void; stop(): void };
  draftOutcomes?: { start(): void; stop(): void };
  materials?: { start(): void; stop(): void };
  socialCheck?: { start(): void; stop(): void };
  claudeCode?: { start(): void; stop(): void };
  /** Stacca lo scheduler dal bus. */
  offSchedule?: () => void;
  /** Apre la finestra di Claude Code mentre `worker` è occupato. */
  windowWorker?: Worker;
}

/** Rifiuta un job che non è dell'agenzia di questa riga `devices` (difesa in più: il claim lo filtra già nel DB). */
export function guardWorkspace(
  workspaceId: Id,
  handlers: Partial<Record<JobKind, JobHandler>>,
): Partial<Record<JobKind, JobHandler>> {
  const out: Partial<Record<JobKind, JobHandler>> = {};
  for (const [kind, h] of Object.entries(handlers) as Array<[JobKind, JobHandler]>) {
    out[kind] = async (job, ctx) => {
      if (job.workspaceId !== workspaceId || ctx.workspaceId !== workspaceId)
        throw new Error("job di un'altra agenzia: rifiutato da questo computer");
      return h(job, ctx);
    };
  }
  return out;
}

/** Tipi di job che fanno lavorare Claude Code: finché ce n'è uno in corso non si può cambiare l'account di questo computer. */
const CLAUDE_BUSY_KINDS: readonly JobKind[] = [
  'agent_run',
  'automation',
  'learning',
  'publish',
  'history_import',
  'account_discovery',
  'client_research',
];

function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
}

/**
 * Il computer di una persona (`pnpm hq:computer`): per ogni agenzia attiva della persona E abilitata a mano su questo computer una riga `devices`, un
 * Worker, i suoi gestori e il suo battito. Ogni job e ogni dato restano nella loro agenzia: bus, Drive, gestori e
 * capacità sono per agenzia, e il claim lavora sulla riga `devices` di quell'agenzia.
 */
export class Computer {
  private readonly o: ComputerOptions;
  private readonly units = new Map<Id, Unit>();
  private reporter: InventoryReporter | null = null;
  private signalTimer: ReturnType<typeof setInterval> | null = null;
  private signalBusy = false;
  private stopped = true;
  private served = 0;
  private readonly warnedNotEnabled = new Set<Id>();
  private warnedMulti = '';
  /** Job di Claude Code in corso su questo computer (tutte le agenzie): il cambio di account aspetta che finiscano. */
  private claudeBusy = 0;
  /** Cambio di account in corso: i Worker non prendono job che richiedono `claude`. */
  private switching = false;

  /** Guardia del cambio di account: rifiuta con una frase chiara se ci sono run in corso o un altro cambio. */
  readonly accountGate: AccountSwitchGate = {
    begin: () => {
      if (this.switching) return 'Un cambio di account è già in corso su questo computer.';
      if (this.claudeBusy > 0) return SWITCH_REFUSAL_RUNS;
      this.switching = true;
      return null;
    },
    end: () => {
      this.switching = false;
    },
  };

  constructor(options: ComputerOptions) {
    this.o = options;
  }

  get agencies(): Array<{ workspaceId: Id; deviceId: Id; role: MemberRole }> {
    return [...this.units.values()].map((u) => ({
      workspaceId: u.agency.workspaceId,
      deviceId: u.agency.deviceId,
      role: u.agency.role,
    }));
  }

  workerOf(workspaceId: Id): Worker | undefined {
    return this.units.get(workspaceId)?.worker;
  }

  /** Quante agenzie serve ora questo computer (abilitate e di cui la persona è membro). */
  get servedCount(): number {
    return this.served;
  }

  private log(line: string) {
    this.o.onLog?.(line);
  }

  /** Registra le righe `devices`, avvia i Worker e i battiti. Si può richiamare `sync()` per le agenzie nuove. */
  async start(options: { startWorkers?: boolean } = {}): Promise<void> {
    this.stopped = false;
    await this.sync(options);
    if (this.o.refreshSignal && options.startWorkers !== false && !this.signalTimer) {
      const t = setInterval(() => void this.pollRefreshSignal(), this.o.refreshSignalEveryMs ?? 10_000);
      t.unref?.();
      this.signalTimer = t;
    }
    if (this.o.collectInventory) {
      this.reporter = new InventoryReporter({
        collect: this.o.collectInventory,
        targets: () => this.inventoryTargets(),
        ...(this.o.inventoryEveryMs ? { intervalMs: this.o.inventoryEveryMs } : {}),
        onError: (e) => this.log(`inventario non riportato: ${(e as Error).message}`),
      });
      this.reporter.start();
    }
  }

  /**
   * Un giro del file segnale: se c'è (lo cancella), rifà il controllo dei connettori per tutte le agenzie attive,
   * con lo stesso `check` dell'avvio. Restituisce true se il controllo è partito. Un giro non si sovrappone al
   * precedente.
   */
  async pollRefreshSignal(): Promise<boolean> {
    if (!this.o.refreshSignal || this.stopped || this.signalBusy) return false;
    this.signalBusy = true;
    try {
      if (!(await this.o.refreshSignal())) return false;
      this.log("controllo dei connettori richiesto dall'icona");
      await this.refreshConnectors();
      return true;
    } catch (e) {
      this.log(`segnale di aggiornamento dei connettori non gestito: ${(e as Error).message}`);
      return false;
    } finally {
      this.signalBusy = false;
    }
  }

  /** Rifà subito il controllo dei connettori in ogni agenzia attiva (tutte in parallelo). */
  async refreshConnectors(): Promise<number> {
    const units = [...this.units.values()];
    await Promise.all(units.map((u) => u.check()));
    return units.length;
  }

  private inventoryTargets(): InventoryTarget[] {
    return [...this.units.values()].map((u) => ({
      deviceId: u.device.id,
      workspaceId: u.agency.workspaceId,
      inventory: this.o.store.inventory,
      scope: (snapshot) =>
        scopeInventory(snapshot, this.o.inventoryNeeds?.() ?? { skills: [], connectors: [] }),
    }));
  }

  /** Allinea le agenzie alla lista della persona (nuove agenzie: una riga e un Worker; sospese o lasciate: fermate). */
  async sync(options: { startWorkers?: boolean } = {}): Promise<void> {
    const all = await this.o.store.workspaces.listMine();
    const enabled = new Set(await this.o.enabledAgencies());
    const mine = all.filter((w) => enabled.has(w.id));
    this.served = mine.length;
    for (const w of all) {
      if (enabled.has(w.id) || this.warnedNotEnabled.has(w.id)) continue;
      this.warnedNotEnabled.add(w.id);
      this.log(
        `agenzia ${w.name}: sei un membro ma non è abilitata su questo computer, quindi qui non prende job. Per abilitarla: pnpm hq:computer abilita ${w.slug}`,
      );
    }
    const key = mine
      .map((w) => w.id)
      .sort()
      .join(',');
    if (mine.length > 1 && key !== this.warnedMulti) {
      this.warnedMulti = key;
      this.log(
        `ATTENZIONE: questo computer lavora per ${joinNames(mine.map((w) => w.name))}: i collegamenti Drive e GHL sono separati per agenzia (i connettori di Claude Code, invece, sono quelli del tuo piano e valgono per tutte).`,
      );
    }
    const active = new Set(mine.map((w) => w.id));
    if (all.length > 0) {
      try {
        this.o.claudeCode?.served?.([...active]);
      } catch (e) {
        this.log(`Claude Code: ponte non spento: ${(e as Error).message}`);
      }
    }
    for (const [id, unit] of this.units) {
      if (!active.has(id)) {
        this.teardown(unit);
        this.units.delete(id);
        this.log(
          `agenzia ${unit.agency.workspaceName}: non più attiva o abilitata su questo computer, fermato`,
        );
      }
    }
    for (const w of mine) {
      if (this.units.has(w.id)) continue;
      try {
        this.units.set(w.id, await this.startAgency(w, options.startWorkers !== false));
      } catch (e) {
        this.log(`agenzia ${w.name}: avvio non riuscito: ${(e as Error).message}`);
      }
    }
  }

  private async startAgency(
    w: { id: Id; name: string; role: MemberRole },
    startWorker: boolean,
  ): Promise<Unit> {
    const { store, userId, machine } = this.o;
    const now = this.o.now ?? (() => new Date());
    const device = await store.collaboration.registerDevice({
      workspaceId: w.id,
      userId,
      machineId: machine.machineId,
      name: machine.name,
      platform: machine.platform,
      appVersion: machine.appVersion,
      capabilities: [],
    });
    // riacceso a mano: la pausa si toglie, magari c'è un altro account. Se il limite è ancora finito, torna al primo lavoro
    if (device.pausedUntil) await this.resume(device.id, w.name);
    const bridge = this.o.realtimeFor?.(w.id);
    const bus = new InMemoryEventBus(bridge ? { bridge } : {});
    const drive = (await this.o.driveFor?.(w.id).catch(() => null)) ?? null;
    const agency: AgencyContext = {
      workspaceId: w.id,
      workspaceName: w.name,
      role: w.role,
      deviceId: device.id,
      bus,
      drive,
      ...(bridge?.publish ? { live: bridge as RunLivePublisher } : {}),
    };
    const runtime = this.o.createRuntime(agency);
    if (w.role === 'capo' && this.o.registry) {
      await this.o.registry.sync(w.id).catch((e: unknown) => {
        this.log(`agenzia ${w.name}: sincronizzazione degli agenti non riuscita: ${(e as Error).message}`);
      });
    }

    const healthDeps = this.o.healthDeps?.(agency) ?? {};
    const ctx: ComputerHandlerContext = {
      workspaceId: w.id,
      userId,
      deviceId: device.id,
      role: w.role,
      store,
      bus,
      drive,
      executor: runtime.executor,
      now,
      healthDeps,
      ...(this.o.claudeAccount ? { claudeAccount: this.claudeAccountFor(agency) } : {}),
    };
    const handlers = this.trackBusy(
      guardWorkspace(w.id, {
        ...runtime.handlers(),
        ...Object.assign({}, ...(this.o.handlerFactories ?? COMPUTER_HANDLER_FACTORIES).map((f) => f(ctx))),
      }),
    );

    // capacità: `claude` (non per il Viewer: non lancia agenti) + connettori con spia verde/gialla + extra del runtime
    const ttl = this.o.capabilitiesTtlMs ?? 60_000;
    let cache: { at: number; value: string[] } | null = null;
    const caps = async (): Promise<string[]> => {
      if (cache && Date.now() - cache.at < ttl) return cache.value;
      const base = await deviceCapabilities({
        store,
        workspaceId: w.id,
        userId,
        deviceId: device.id,
        executor: runtime.executor,
      });
      const extra = await runtime.extraCapabilities().catch(() => []);
      const all = [...new Set([...base, ...extra])].filter((c) => !(c === 'claude' && w.role === 'viewer'));
      // solo il codice che sa aprire la finestra la dichiara, e solo con Claude collegato
      if (this.o.claudeCode && all.includes('claude')) all.push(CLAUDE_CODE_CAPABILITY);
      cache = { at: Date.now(), value: all };
      return all;
    };
    const capsNow = async (): Promise<string[]> => {
      const all = await caps();
      // durante il cambio di account nessun job che richiede Claude parte su questo computer
      return this.switching ? all.filter((x) => x !== 'claude' && x !== CLAUDE_CODE_CAPABILITY) : all;
    };

    const common = {
      workspaceId: w.id,
      deviceId: device.id,
      userId,
      handlers,
      pollEveryMs: this.o.pollEveryMs ?? 5000,
      heartbeatEveryMs: this.o.heartbeatEveryMs ?? 20_000,
      onError: (e: unknown) => this.log(`agenzia ${w.name}: ${(e as Error).message}`),
    };
    const worker = new Worker({
      ...common,
      queue: new JobQueue({ jobs: store.jobs, bus }),
      capabilities: capsNow,
    });
    // il Worker fa un lavoro alla volta e una run può durare mezz'ora: chi preme «Passa a Claude Code» non aspetta. Mentre
    // quello è occupato, questo prende solo le richieste di aprire la finestra
    const claimWindow = this.o.claudeCode?.claim;
    const windowWorker =
      claimWindow &&
      new Worker({
        ...common,
        queue: new JobQueue({
          jobs: {
            ...store.jobs,
            claim: async (deviceId) =>
              worker.activeJobs.length > 0 && (await capsNow()).includes(CLAUDE_CODE_CAPABILITY)
                ? claimWindow(deviceId)
                : null,
          },
          bus,
        }),
        capabilities: () => [],
      });

    // spie dei connettori all'avvio e poi periodicamente: alimentano le capacità e le Connessioni
    const checker = new HealthChecker({ ...healthDeps, store: store.collaboration, bus, now });
    const check = async (): Promise<void> => {
      cache = null;
      try {
        await checker.check({ workspaceId: w.id, userId, deviceId: device.id });
      } catch (e) {
        this.log(`agenzia ${w.name}: controllo dei connettori non riuscito: ${(e as Error).message}`);
      } finally {
        // le capacità dipendono dalle spie appena scritte: la prossima richiesta le ricalcola
        cache = null;
      }
    };
    const unit: Unit = { agency, worker, device, caps, timers: [], check };
    // battito della riga `devices` (il claim considera acceso un computer visto negli ultimi 120 s)
    const touch = async () => {
      try {
        await store.collaboration.registerDevice({
          workspaceId: w.id,
          userId,
          machineId: machine.machineId,
          name: machine.name,
          platform: machine.platform,
          appVersion: machine.appVersion,
          capabilities: await capsNow(),
        });
        this.o.onHeartbeat?.({ workspaceId: w.id, at: now() });
      } catch (e) {
        this.log(`agenzia ${w.name}: battito non riuscito: ${(e as Error).message}`);
      }
    };
    if (startWorker) {
      // il ponte non aspetta il controllo dei connettori (circa un minuto): dopo un riavvio inoltra subito
      const claudeCode = this.o.claudeCode?.bridge(agency);
      if (claudeCode) {
        unit.claudeCode = claudeCode;
        claudeCode.start();
      }
      await check();
      await touch();
      // chi ha solo lettura (Viewer) non esegue job: il DB rifiuta il claim, quindi il suo Worker non parte
      if (w.role !== 'viewer') {
        worker.start();
        if (windowWorker) {
          unit.windowWorker = windowWorker;
          windowWorker.start();
        }
      }
      const every = (fn: () => unknown, ms: number) => {
        const t = setInterval(() => void fn(), ms);
        t.unref?.();
        unit.timers.push(t);
      };
      every(touch, this.o.deviceTouchEveryMs ?? 60_000);
      every(check, this.o.healthEveryMs ?? 15 * 60_000);
      if (w.role !== 'viewer') this.startSchedule(unit, every);
      const personReplies = this.o.personReplies?.(agency, runtime);
      if (personReplies) {
        unit.personReplies = personReplies;
        personReplies.start();
      }
      const draftOutcomes = this.o.draftOutcomes?.(agency, runtime);
      if (draftOutcomes) {
        unit.draftOutcomes = draftOutcomes;
        draftOutcomes.start();
      }
      const materials = this.o.materials?.(agency, runtime);
      if (materials) {
        unit.materials = materials;
        materials.start();
      }
      const socialCheck = this.o.socialCheck?.(agency, runtime);
      if (socialCheck) {
        unit.socialCheck = socialCheck;
        socialCheck.start();
      }
    }
    this.log(`agenzia ${w.name}: computer pronto (${w.role})`);
    return unit;
  }

  /** Orari ed eventi dell'agenzia: un giro alla volta, e nel registro solo ciò che è partito o non è riuscito. */
  private startSchedule(unit: Unit, every: (fn: () => unknown, ms: number) => void): void {
    const { agency } = unit;
    const scheduler = this.o.scheduler?.(agency);
    if (!scheduler) return;
    const say = (line: string) => this.log(`agenzia ${agency.workspaceName}: ${line}`);
    const report = (r: ScheduleReport) => {
      if (r.enqueued.length > 0)
        say(`lavori automatici in coda: ${r.enqueued.map((e) => e.automationId).join(', ')}`);
      for (const e of r.errors) say(`lavoro automatico ${e.automationId} non messo in coda: ${e.message}`);
    };
    const failed = (e: unknown) => say(`lavori automatici non controllati: ${(e as Error).message}`);
    unit.offSchedule = scheduler.attachBus(agency.bus, failed, report);
    const oneAtATime = (look: () => Promise<ScheduleReport>) => {
      let busy = false;
      return async () => {
        if (busy) return;
        busy = true;
        try {
          report(await look());
        } catch (e) {
          failed(e);
        } finally {
          busy = false;
        }
      };
    };
    const tick = oneAtATime(() => scheduler.tick(agency.workspaceId));
    const plans = oneAtATime(() => scheduler.coverPlans(agency.workspaceId));
    void tick();
    void plans();
    every(tick, this.o.scheduleEveryMs ?? 60_000);
    every(plans, this.o.plansEveryMs ?? 5 * 60_000);
  }

  /** Toglie la pausa messa quando è finito il limite di Claude. */
  private async resume(deviceId: Id, agencyName: string): Promise<void> {
    await this.o.store.collaboration.pauseDevice(deviceId, null).catch((e: unknown) => {
      this.log(`agenzia ${agencyName}: pausa non tolta: ${(e as Error).message}`);
    });
  }

  /** Contesto del cambio di account per un'agenzia (porta DB di quell'agenzia, guardia e controllo dei connettori del computer). */
  private claudeAccountFor(agency: AgencyContext): ClaudeAccountContext {
    const o = this.o.claudeAccount as NonNullable<ComputerOptions['claudeAccount']>;
    return {
      port: o.port(agency),
      spawnLogin: o.spawnLogin,
      logout: o.logout,
      readAccount: o.readAccount,
      gate: this.accountGate,
      refresh: () => this.refreshConnectors(),
      onSwitched: () =>
        Promise.all([...this.units.values()].map((u) => this.resume(u.device.id, u.agency.workspaceName))),
      ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
      ...(o.pollEveryMs ? { pollEveryMs: o.pollEveryMs } : {}),
      onLog: (l) => this.log(`agenzia ${agency.workspaceName}: ${l}`),
    };
  }

  /** Conta i job di Claude Code in corso (qualunque agenzia): serve alla guardia del cambio di account. */
  private trackBusy(handlers: Partial<Record<JobKind, JobHandler>>): Partial<Record<JobKind, JobHandler>> {
    const out: Partial<Record<JobKind, JobHandler>> = { ...handlers };
    for (const kind of CLAUDE_BUSY_KINDS) {
      const h = handlers[kind];
      if (!h) continue;
      out[kind] = async (job, ctx) => {
        this.claudeBusy++;
        try {
          return await h(job, ctx);
        } finally {
          this.claudeBusy--;
        }
      };
    }
    return out;
  }

  private teardown(unit: Unit) {
    unit.worker.stop();
    unit.windowWorker?.stop();
    unit.personReplies?.stop();
    unit.draftOutcomes?.stop();
    unit.materials?.stop();
    unit.socialCheck?.stop();
    unit.claudeCode?.stop();
    unit.offSchedule?.();
    for (const t of unit.timers) clearInterval(t);
  }

  /** Ferma Worker, battiti e inventario. I job in corso tornano in coda alla scadenza del lease. */
  stop(): void {
    this.stopped = true;
    if (this.signalTimer) clearInterval(this.signalTimer);
    this.signalTimer = null;
    this.reporter?.stop();
    for (const u of this.units.values()) this.teardown(u);
    this.units.clear();
  }

  get isStopped(): boolean {
    return this.stopped;
  }
}
