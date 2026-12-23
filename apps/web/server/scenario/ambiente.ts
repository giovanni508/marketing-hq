import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  DEMO_USER_IDS,
  FsPlaybookProvider,
  JobQueue,
  locationUsers,
  MEDIA_CAPABILITY,
  plannerAccounts,
  plannerPost,
  type Run,
  type RunEvent,
  WORKSPACE_IDS,
  Worker,
} from '@hq/core';
import { createLocalRuntime } from '@hq/runtime';
import {
  ClaudeAccountSearcher,
  createAccountDiscoveryHandler,
  FakeAccountSearcher,
} from '@hq/runtime/account-discovery';
import {
  ClaudePostReader,
  createSocialCheck,
  FakePostReader,
  type SocialCheckSweep,
} from '@hq/runtime/social-check';
import { FakeMediaGenerator } from '../fake-media.ts';
import { createRuntime, type Runtime } from '../runtime.ts';
import { BackendService } from '../service.ts';
import { repoRoot } from '../sim-db.ts';
import type { Fase } from './argomenti.ts';
import { LOCATION } from './connettori-dati.mjs';
import type { Controllo } from './controlli.ts';
import { type Altera, blocchiMcp, creaEsecutori, type Esecutori } from './esecutori.ts';
import type { DaAprire, RunDelRapporto } from './report.ts';

export const WS = WORKSPACE_IDS.salesProcess;
export const U = DEMO_USER_IDS;

export interface Opzioni {
  modo: 'finto' | 'reale';
  /** Cartella dei risultati (Drive simulato, rapporto, pagine da aprire): nuova o vuota. */
  out: string;
  /** Modo reale: eseguibile di Claude Code (default `HQ_CLAUDE_BIN`). */
  claudeBin?: string;
  /** Solo modo finto: consegne sbagliate apposta (`Altera`). */
  altera?: Altera;
  /** Solo queste automazioni di P4 (nomi completi); null: tutte. */
  solo?: readonly string[] | null;
  log?: (riga: string) => void;
}

export interface Ambiente {
  modo: 'finto' | 'reale';
  out: string;
  rt: Runtime;
  esecutori: Esecutori;
  capo: BackendService;
  manager: BackendService;
  operatore: BackendService;
  viewer: BackendService;
  /** Il Capo sul servizio com'è in produzione: l'ok mette in coda l'esecuzione invece di simularla. */
  capoEsegue: BackendService;
  versioneCli: string | null;
  controlli: Array<Controllo & { fase: string }>;
  run: Array<RunDelRapporto & { runId: string | null; jobId: string }>;
  pagine: DaAprire[];
  clientId: string;
  solo: readonly string[] | null;
  log(riga: string): void;
  chiama<T>(s: BackendService, metodo: string, ...args: unknown[]): Promise<T>;
  verifica(fase: Fase, c: Controllo): void;
  atteso(fase: Fase, id: string, ok: boolean, dettaglio: string): void;
  /** Aspetta che il lavoro finisca (tentativi compresi). */
  attendiJob(jobId: string): Promise<JobFinito>;
  /** L'ultimo lavoro che esegue una bozza approvata, così com'è adesso in coda. */
  codaEsecuzione(
    draftId: string,
  ): Promise<{ status: string; run_at: number; last_error: string | null } | null>;
  /** Il lavoro che l'app ha messo in coda da sola dopo l'ok a una bozza; null se non è partito. */
  dopoOk(draftId: string, automationId: string): Promise<JobFinito | null>;
  /** `scadenzaMs`: per le attese più lunghe di un lavoro singolo. */
  attendi<T>(
    cosa: string,
    leggi: () => Promise<T>,
    pronto: (v: T) => boolean,
    scadenzaMs?: number,
  ): Promise<T>;
  /** Il giro del computer che guarda se i post programmati sono usciti, come se adesso fosse quell'ora. */
  controllaPost(adesso: Date): Promise<SocialCheckSweep>;
  /** Aggiunge al rapporto le run non ancora registrate, con la fase indicata. */
  raccogli(fase: Fase): Promise<void>;
  chiudi(): Promise<void>;
}

export interface JobFinito {
  id: string;
  status: string;
  run: Run | null;
  errore: string | null;
}

const IN_CORSO = new Set(['queued', 'claimed', 'running']);
const run2 = promisify(execFile);

export async function apriAmbiente(o: Opzioni): Promise<Ambiente> {
  mkdirSync(o.out, { recursive: true });
  // il Drive finto e il registro dei server MCP restano su disco: quelli di un altro giro falserebbero i controlli
  // (materiali doppi, un blocco vecchio). Non si svuota: potrebbe essere una cartella della persona.
  if (readdirSync(o.out).length > 0)
    throw new Error(`la cartella ${o.out} non è vuota: indicane una nuova per i risultati di questo giro`);
  const log = o.log ?? (() => {});
  const registroMcp = join(o.out, 'mcp-visti.jsonl');
  const claudeBin = o.claudeBin ?? process.env.HQ_CLAUDE_BIN ?? '';
  let versioneCli: string | null = null;
  if (o.modo === 'reale') {
    if (!claudeBin) throw new Error('modo reale: indica Claude Code con HQ_CLAUDE_BIN');
    // solo `--version`: nessun consumo, nessun server contattato
    const script = /\.[cm]?js$/.test(claudeBin);
    const { stdout } = await run2(
      script ? process.execPath : claudeBin,
      script ? [claudeBin, '--version'] : ['--version'],
    );
    versioneCli = /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null;
    if (!versioneCli || !almeno(versioneCli, '2.1.295'))
      throw new Error(`Claude Code ${versioneCli ?? 'non riconosciuto'}: serve almeno la versione 2.1.295`);
  }
  const rt = await createRuntime({
    dataDir: null,
    driveDir: join(o.out, 'drive'),
    stateFile: null,
    workers: false,
    push: false,
    llmDelayMs: 0,
    jobs: { expireAfterSeconds: 6 * 3600, sweepMs: false },
  });
  const esecutori = creaEsecutori(
    o.modo === 'finto'
      ? {
          modo: 'finto',
          store: rt.service,
          agents: rt.registry,
          claudeHome: mkdtempSync(join(tmpdir(), 'hq-scenario-home-')),
          altera: o.altera,
        }
      : {
          modo: 'reale',
          claudeBin,
          registroMcp,
          connettori: { dir: join(o.out, 'connettori'), config: join(o.out, 'connettori-mcp.json') },
        },
  );

  // il computer del Capo, con lo stesso Runner del computer vero (`createLocalRuntime`)
  const root = repoRoot();
  const device = (
    await rt.root.db.pg.query<{ id: string; capabilities: string[] }>(
      'select id, capabilities from public.devices where user_id = $1 and workspace_id = $2 order by created_at limit 1',
      [U.giovanni, WS],
    )
  ).rows[0];
  if (!device) throw new Error('computer del Capo assente');
  const store = rt.userStore(U.giovanni);
  const local = createLocalRuntime({
    store,
    drive: rt.drive,
    agents: rt.registry,
    bus: rt.bus,
    executor: esecutori.executor,
    playbooks: new FsPlaybookProvider(join(root, 'playbooks')),
    // le skill di progetto passate in modo esplicito: la cartella della run è vuota
    skillsDir: join(root, '.claude', 'skills'),
    chatNarrator: false,
    chatReplies: false,
    cleanupTempDirs: false,
    skipCliCheck: true,
    // immagini e video sempre finti, anche con Claude vero: qui non si spende
    media: new FakeMediaGenerator(),
    // mai `claude mcp list`: contatterebbe i server veri della persona
    exec: async (_file, args) => ({
      stdout: args[0] === '--version' ? `${versioneCli ?? '2.1.332'} (Claude Code)\n` : '',
      stderr: '',
    }),
  });
  // in modo vero la ricerca degli account e la lettura dei post le fa Claude, sul server finto
  const conClaude = {
    executor: esecutori.executor,
    mcpList: async () => 'ghl: node connettori-finti.mjs ghl - ✓ Connected\n',
  };
  const cercaAccount = createAccountDiscoveryHandler({
    store,
    bus: rt.bus,
    log,
    searcher:
      o.modo === 'reale'
        ? new ClaudeAccountSearcher(conClaude)
        : new FakeAccountSearcher({
            social: (locationId) => ({
              status: 'ok',
              accounts: plannerAccounts(esecutori.leggi({ operationId: 'get-account', locationId })),
              users: locationUsers(
                esecutori.leggi({
                  operationId: 'search-users',
                  locationId,
                  params: { query: { companyId: 'cmp_agenzia_demo' } },
                }),
              ),
            }),
          }),
  });
  const worker = new Worker({
    queue: new JobQueue({ jobs: store.jobs, bus: rt.bus }),
    workspaceId: WS,
    deviceId: device.id,
    userId: U.giovanni,
    capabilities: () => [...new Set(['claude', MEDIA_CAPABILITY, ...device.capabilities])],
    handlers: { ...local.handlers(), account_discovery: cercaAccount },
    pollEveryMs: 100,
    retryInSeconds: 1,
    onError: (e) => log(`worker: ${(e as Error).message}`),
  });
  worker.start();

  const capo = new BackendService(rt, U.giovanni);
  const scadenzaMs = o.modo === 'finto' ? 60_000 : 40 * 60_000;
  const viste = new Set<string>();

  const fermatoDalControllo = () => {
    const blocchi = blocchiMcp(registroMcp);
    if (blocchi.length === 0) return;
    worker.stop();
    throw new Error(`scenario fermato: ${blocchi[0]}`);
  };

  const attendi: Ambiente['attendi'] = async (cosa, leggi, pronto, scadenza = scadenzaMs) => {
    const fine = Date.now() + scadenza;
    for (;;) {
      fermatoDalControllo();
      const v = await leggi();
      if (pronto(v)) return v;
      if (Date.now() > fine) throw new Error(`${cosa}: non è finito in tempo`);
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  type Riga = {
    id: string;
    status: string;
    run_id: string | null;
    last_error: string | null;
    skipped: string | null;
    agent_slug: string | null;
    automation_id: string | null;
  };
  const righe = async (where: string, params: unknown[]) =>
    (
      await rt.root.db.pg.query<Riga>(
        `select id, status, run_id, last_error, result ->> 'skipped' as skipped, agent_slug, automation_id from public.job_queue where ${where} order by created_at`,
        params,
      )
    ).rows;

  const amb: Ambiente = {
    modo: o.modo,
    out: o.out,
    rt,
    esecutori,
    capo,
    manager: new BackendService(rt, U.socio),
    operatore: new BackendService(rt, U.operatore),
    viewer: new BackendService(rt, U.ospite),
    capoEsegue: new BackendService(Object.create(rt, { simulated: { value: false } }) as Runtime, U.giovanni),
    versioneCli,
    controlli: [],
    run: [],
    pagine: [],
    clientId: '',
    solo: o.solo ?? null,
    log,
    chiama: <T>(s: BackendService, metodo: string, ...args: unknown[]) => s.call(metodo, args) as Promise<T>,
    verifica(fase, c) {
      amb.controlli.push({ fase, ...c });
      log(`  ${c.ok ? 'ok' : 'NO'} ${c.id}: ${c.dettaglio}`);
    },
    atteso(fase, id, ok, dettaglio) {
      amb.verifica(fase, { id, ok, dettaglio });
    },
    attendi,
    async codaEsecuzione(draftId) {
      const { rows } = await rt.root.db.pg.query<{ status: string; run_at: Date; last_error: string | null }>(
        `select status, run_at, last_error from public.job_queue where starts_with(dedupe_key, $1) order by created_at desc limit 1`,
        [`execute:${draftId}`],
      );
      return rows[0] ? { ...rows[0], run_at: new Date(rows[0].run_at).getTime() } : null;
    },
    async attendiJob(jobId) {
      const [r] = await attendi(
        `lavoro ${jobId}`,
        () => righe('id = $1', [jobId]),
        (x) => !IN_CORSO.has(x[0]?.status ?? ''),
      );
      if (!r) throw new Error(`lavoro ${jobId} sparito`);
      return {
        id: r.id,
        status: r.status,
        run: r.run_id ? await rt.service.runs.get(r.run_id) : null,
        errore: r.skipped ?? r.last_error,
      };
    },
    async dopoOk(draftId, automationId) {
      const [r] = await righe(`payload ->> 'draftId' = $1 and automation_id = $2`, [draftId, automationId]);
      return r ? amb.attendiJob(r.id) : null;
    },
    controllaPost: (adesso) =>
      createSocialCheck({
        store,
        chat: local.chat,
        agency: { workspaceId: WS, workspaceName: 'prova', role: 'capo' },
        userId: U.giovanni,
        now: () => adesso,
        onLog: log,
        reader:
          o.modo === 'reale'
            ? new ClaudePostReader(conClaude)
            : new FakePostReader((id) =>
                plannerPost(
                  esecutori.leggi({
                    operationId: 'get-post',
                    locationId: LOCATION,
                    params: { path: { id } },
                  }),
                ),
              ),
      }).sweep(),
    async raccogli(fase) {
      for (const r of await righe(`kind in ('agent_run', 'automation')`, [])) {
        if (viste.has(r.id) || IN_CORSO.has(r.status)) continue;
        viste.add(r.id);
        const run = r.run_id ? await rt.service.runs.get(r.run_id) : null;
        const output = (run?.output ?? {}) as {
          status?: string;
          sources?: Array<{ label: string; url: string | null }>;
          files?: Array<{ name: string }>;
          draftIds?: string[];
          questions?: string[];
          warnings?: Array<{ detail: string }>;
        };
        const usage = run?.modelUsage ?? [];
        const drafts = run ? (await rt.service.drafts.list(WS)).filter((d) => d.runId === run.id) : [];
        const eventi = run ? await capo.call('listRunEvents', [WS, run.id]) : [];
        amb.run.push({
          giudizi: giudizi(eventi as RunEvent[]),
          jobId: r.id,
          runId: run?.id ?? null,
          fase,
          agente: r.agent_slug ?? run?.agentSlug ?? '',
          automazione: r.automation_id ?? run?.automationId ?? 'esecuzione',
          esito: run?.status ?? (r.skipped ? 'saltato' : r.status),
          stato: output.status ?? '',
          tentativi: run?.attempts ?? 0,
          secondi: run?.durationMs != null ? Math.round(run.durationMs / 100) / 10 : null,
          tokenInput: usage.reduce((s, m) => s + m.inputTokens, 0),
          tokenOutput: usage.reduce((s, m) => s + m.outputTokens, 0),
          fonti: (output.sources ?? []).map((s) => s.url ?? s.label),
          bozze: drafts.map((d) => d.title),
          file: (output.files ?? []).map((f) => f.name),
          errore: run?.error ?? r.skipped ?? r.last_error,
          domande: output.questions ?? [],
          avvisi: (output.warnings ?? []).map((w) => w.detail),
        });
      }
    },
    async chiudi() {
      worker.stop();
      await rt.close();
    },
  };
  return amb;
}

/** Gli eventi `score` del Runner: il messaggio dice i criteri bocciati, i dati i voti. */
function giudizi(eventi: readonly RunEvent[]): string[] {
  return eventi
    .filter((e) => e.kind === 'score')
    .map((e) => {
      const voti = Object.entries(((e.data ?? {}) as { scores?: Record<string, number> }).scores ?? {});
      return `${e.message}${voti.length ? ` · voti: ${voti.map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}`;
    });
}

function almeno(versione: string, minima: string): boolean {
  const a = versione.split('.').map(Number);
  const b = minima.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}
