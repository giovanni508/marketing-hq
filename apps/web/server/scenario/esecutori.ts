import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ActionGuardPolicy,
  type AgentManifest,
  type ClaudeExecutor,
  type ClaudeRunRequest,
  type ClaudeStreamEvent,
  FakeExecutor,
  fillCallRefs,
  type HqStore,
  LocalCliExecutor,
  reduceGhlResponse,
  renderHqOutput,
  uploadedUrl,
  uploadRefCall,
} from '@hq/core';
import { IsolatedExecutor, NO_AUTO_MEMORY_ENV } from '@hq/runtime/computer';
import { createFakeResponder } from '../fake-claude.ts';
import { type Crm, ghl } from './connettori-dati.mjs';
import { STRUMENTI } from './connettori-ghl.mjs';
import { consegnaConPersone } from './consegne-finte.ts';
import { sitoDi } from './controlli.ts';

/** Ciò che si registra di ogni richiesta al modello: serve a P0 (isolamento) e al rapporto. */
export interface Richiesta {
  runId: string;
  agentSlug: string;
  phase: string;
  cwd: string;
  allowedTools: string[];
  /** Strumenti davvero usati nella risposta. */
  usati: string[];
  /** Almeno una ricerca o lettura sul web è riuscita (una negata non ha pagine da citare). */
  ricercato: boolean;
  /** Siti che il modello ha potuto vedere: quelli nel contesto e quelli tornati dalle ricerche sul web. */
  siti: string[];
  esecuzione: boolean;
  /** Il prompt conteneva il lavoro dei passi precedenti di un piano. */
  conPassiPrecedenti: boolean;
  /** Il prompt conteneva la bozza approvata da cui parte il lavoro. */
  conBozzaApprovata: boolean;
  /** La situazione di HQ nel prompt (clienti, bozze in attesa, problemi); vuota se il lavoro non la riceve. */
  situazione: string;
}

export interface Scrittura {
  draftId: string;
  name: string;
  input: unknown;
}

/** Una scrittura arrivata al servizio (server finto, o esecutore che lo imita). */
export interface Arrivata {
  at: string;
  strumento: string;
  input: unknown;
}

const jsonl = <T>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as T)
    : [];

interface Vista extends Arrivata {
  server: string;
  scrittura: boolean;
}

/** Le scritture arrivate ai server finti, dal loro registro. */
export const scrittureViste = (dir: string): Vista[] =>
  jsonl<Vista>(join(dir, 'connettori-visti.jsonl')).filter((v) => v.scrittura);

const FINTI = fileURLToPath(new URL('./connettori-finti.mjs', import.meta.url));

/**
 * Il file `--mcp-config` con i due server finti, l'unico che l'involucro accetta. `adesso` è uguale per tutto il giro:
 * ogni sessione avvia server nuovi, che devono avere gli stessi dati.
 */
export function scriviConfigFinti(file: string, dir: string, adesso = Date.now()): void {
  const server = (quale: string) => ({
    command: process.execPath,
    args: [FINTI, quale],
    env: { HQ_SCENARIO_CONNETTORI_DIR: dir, HQ_SCENARIO_OGGI: new Date(adesso).toISOString() },
  });
  writeFileSync(file, JSON.stringify({ mcpServers: { ghl: server('ghl'), 'meta-ads': server('meta') } }));
}

const sitiIn = (testo: string): string[] =>
  (testo.match(/https?:\/\/[^\s"'<>()[\]{}|]+/gi) ?? []).map(sitoDi).filter(Boolean);

const policyOf = (r: ClaudeRunRequest): ActionGuardPolicy | null =>
  r.actionGuard ? (JSON.parse(readFileSync(r.actionGuard.policyFile, 'utf8')) as ActionGuardPolicy) : null;

class Registratore implements ClaudeExecutor {
  readonly kind: ClaudeExecutor['kind'];
  readonly supportsActionGuard: boolean | undefined;
  private readonly inner: ClaudeExecutor;
  private readonly richieste: Richiesta[];

  constructor(inner: ClaudeExecutor, richieste: Richiesta[]) {
    this.inner = inner;
    this.richieste = richieste;
    this.kind = inner.kind;
    this.supportsActionGuard = inner.supportsActionGuard;
  }

  status() {
    return this.inner.status();
  }

  async *run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const voce: Richiesta = {
      runId: request.meta.runId,
      agentSlug: request.meta.agentSlug,
      phase: request.meta.phase,
      cwd: request.cwd,
      allowedTools: [...request.allowedTools],
      usati: [],
      ricercato: false,
      siti: sitiIn(request.prompt),
      esecuzione: Boolean(policyOf(request)?.draftId),
      conPassiPrecedenti: request.prompt.includes('Lavoro già fatto nei passi precedenti'),
      conBozzaApprovata: request.prompt.includes('## Bozza approvata di partenza'),
      situazione: request.prompt.split('## Situazione di HQ')[1]?.split('\n## ')[0] ?? '',
    };
    this.richieste.push(voce);
    const web = new Map<string, string>();
    for await (const ev of this.inner.run(request, signal)) {
      if (ev.type === 'tool_use') {
        voce.usati.push(ev.name);
        if (/^Web(Search|Fetch)$/.test(ev.name)) web.set(ev.id, JSON.stringify(ev.input));
      }
      // una pagina che non si apre non è una fonte: contano solo le chiamate riuscite
      if (ev.type === 'tool_result' && !ev.isError && web.has(ev.toolUseId)) {
        voce.ricercato = true;
        voce.siti.push(...sitiIn(`${web.get(ev.toolUseId)} ${ev.content}`));
      }
      yield ev;
    }
  }
}

/** Un post nel pianificatore finto. */
export interface PostFinto {
  _id: string;
  status: string;
  platform: string;
  accountIds: string[];
  summary?: string;
  media?: Array<{ url: string; type: string }>;
  scheduleDate: string;
  userId: string;
  publishedAt: string | null;
  permalink?: string;
  error?: string;
}
const postDi = (crm: Crm): PostFinto[] => (crm.social as { post: PostFinto[] } | undefined)?.post ?? [];

const SOCIALI = new Set(['upload-media-content', 'create-post']);

/** Caricamenti e post: li riceve davvero il server finto, con i file che la guardia mette al posto dei segnaposto. */
function alPianificatore(crm: Crm, policyFile: string, files: ActionGuardPolicy['files']) {
  const indirizzi: Array<string | null> = [];
  const esegue = STRUMENTI.find((s) => s.name === 'execute_operation');
  return (input: Record<string, unknown>) => {
    const { value } = fillCallRefs(input, (ref) => {
      const n = uploadRefCall(ref);
      if (n !== null) return indirizzi[n - 1] ?? null;
      const f = files?.find((x) => x.ref === ref);
      return f ? readFileSync(join(dirname(policyFile), f.file)).toString('base64') : null;
    });
    const vero = value as Record<string, unknown>;
    try {
      const risposta = esegue?.fa(crm, vero);
      indirizzi.push(uploadedUrl(risposta));
      return { vero, isError: false, content: JSON.stringify(risposta) };
    } catch (e) {
      return { vero, isError: true, content: JSON.stringify((e as { corpo?: unknown }).corpo ?? String(e)) };
    }
  };
}

/**
 * Modo finto, e le bozze «ambigue» in quello vero: le bozze approvate si eseguono con un Claude finto che fa esattamente le chiamate approvate (quelle della policy
 * della guardia): la guardia, la presa in carico e l'esito sono quelli veri, il servizio esterno non esiste.
 * `ambigue` = bozze a cui il servizio risponde in modo incerto (503).
 */
function ripetitore(segna: (s: Scrittura) => void, ambigue: Set<string>, crm: Crm): FakeExecutor {
  return new FakeExecutor({
    responder: (r) => {
      const p = policyOf(r);
      if (!p?.draftId) throw new Error('esecuzione senza bozza approvata');
      const draftId = p.draftId;
      const chiamate = p.writes?.length ? p.writes : p.write ? [p.write] : [];
      const manda = alPianificatore(crm, r.actionGuard?.policyFile ?? '', p.files);
      const events: ClaudeStreamEvent[] = chiamate.flatMap((w, i) => {
        const id = `sim_${draftId}_${i}`;
        const name = w.tools[0] as string;
        if (SOCIALI.has(String(w.input.operationId))) {
          const { vero, isError, content } = manda(w.input);
          segna({ draftId, name, input: vero });
          return [
            { type: 'tool_use' as const, id, name, input: w.input },
            { type: 'tool_result' as const, toolUseId: id, isError, content },
          ];
        }
        segna({ draftId, name, input: w.input });
        return [
          { type: 'tool_use' as const, id, name, input: w.input },
          {
            type: 'tool_result' as const,
            toolUseId: id,
            isError: ambigue.has(draftId),
            content: ambigue.has(draftId)
              ? '{"statusCode":503,"message":"Service Unavailable"}'
              : '{"ok":true,"id":"sim"}',
          },
        ];
      });
      return {
        events,
        text: renderHqOutput({
          schema: 'hq-output/1',
          agent: r.meta.agentSlug,
          automationId: null,
          status: 'ok',
          summary: 'Esecuzione simulata della bozza approvata.',
          report: { title: 'Esito', folder: null, format: 'md', content: 'Esito simulato.', data: null },
        }),
      };
    },
  });
}

/**
 * Modo vero: la bozza approvata la esegue Claude sul server finto, con la guardia vera. Le scritture si prendono dal
 * registro dei server (le esecuzioni vanno una alla volta: ciò che è nuovo è di questa bozza).
 */
class SulServerFinto implements ClaudeExecutor {
  readonly kind: ClaudeExecutor['kind'];
  readonly supportsActionGuard = true;

  private readonly claude: ClaudeExecutor;
  private readonly imitazione: ClaudeExecutor;
  private readonly dir: string;
  private readonly scritture: Scrittura[];
  private readonly ambigue: Set<string>;

  constructor(p: {
    claude: ClaudeExecutor;
    imitazione: ClaudeExecutor;
    dir: string;
    scritture: Scrittura[];
    ambigue: Set<string>;
  }) {
    this.claude = p.claude;
    this.imitazione = p.imitazione;
    this.dir = p.dir;
    this.scritture = p.scritture;
    this.ambigue = p.ambigue;
    this.kind = p.claude.kind;
  }

  status() {
    return this.claude.status();
  }

  async *run(request: ClaudeRunRequest, signal?: AbortSignal): AsyncIterable<ClaudeStreamEvent> {
    const draftId = policyOf(request)?.draftId ?? '';
    // un esito incerto (503) non lo sa dare il server finto: si imita
    if (this.ambigue.has(draftId)) {
      yield* this.imitazione.run(request, signal);
      return;
    }
    const prima = scrittureViste(this.dir).length;
    try {
      yield* this.claude.run(request, signal);
    } finally {
      for (const v of scrittureViste(this.dir).slice(prima))
        this.scritture.push({ draftId, name: `mcp__${v.server}__${v.strumento}`, input: v.input });
    }
  }
}

class Ibrido implements ClaudeExecutor {
  readonly kind: ClaudeExecutor['kind'];
  readonly supportsActionGuard = true;
  private readonly modello: ClaudeExecutor;
  private readonly esecuzioni: ClaudeExecutor;

  constructor(modello: ClaudeExecutor, esecuzioni: ClaudeExecutor) {
    this.modello = modello;
    this.esecuzioni = esecuzioni;
    this.kind = modello.kind;
  }

  status() {
    return this.modello.status();
  }

  run(request: ClaudeRunRequest, signal?: AbortSignal) {
    return (policyOf(request)?.draftId ? this.esecuzioni : this.modello).run(request, signal);
  }
}

/** Cambia la risposta del modello finto: serve ai test per provare che un errore vero fa cadere il suo controllo. */
export type Altera = (testo: string, agente: string) => string;

/**
 * Il Claude finto della simulazione, con in più i lavori che leggono persone dal server finto e la ricerca sul web di
 * Teo (per il controllo delle fonti).
 */
function modelloFinto(
  deps: {
    store: Pick<HqStore, 'runs' | 'clients'>;
    agents: { get(slug: string): { manifest: AgentManifest } | undefined };
  },
  dati: { crm: Crm; adesso: number },
  altera: Altera = (testo) => testo,
): FakeExecutor {
  const risponde = createFakeResponder(deps);
  const conPersone = async (req: ClaudeRunRequest) => {
    const manifest = deps.agents.get(req.meta.agentSlug)?.manifest;
    if (!manifest || req.meta.phase !== 'draft' || req.meta.purpose) return null;
    const run = await deps.store.runs.get(req.meta.runId);
    const input = (run?.input ?? {}) as { options?: Record<string, unknown>; instructions?: string | null };
    return consegnaConPersone({
      manifest,
      automationId: run?.automationId ?? null,
      opzioni: input.options ?? {},
      istruzioni: input.instructions ?? '',
      regola: policyOf(req)?.ghlReads,
      ...dati,
    });
  };
  return new FakeExecutor({
    responder: async (req, i) => {
      const r = (await conPersone(req)) ?? (await risponde(req, i));
      const base = typeof r === 'string' ? { text: r } : { ...r };
      if (req.meta.phase === 'draft') base.text = altera(base.text, req.meta.agentSlug);
      if (req.meta.agentSlug !== 'bruce-wayne' || req.meta.phase !== 'draft') return base;
      return {
        ...base,
        events: [
          { type: 'tool_use', id: `web_${i}`, name: 'WebSearch', input: { query: 'concorrenti' } },
          { type: 'tool_result', toolUseId: `web_${i}`, isError: false, content: 'https://rivale.example' },
        ],
      };
    },
  });
}

export interface Esecutori {
  executor: ClaudeExecutor;
  richieste: Richiesta[];
  scritture: Scrittura[];
  ambigue: Set<string>;
  /** Le persone e i conti dell'account finto all'inizio del giro, con cui si confrontano le consegne. */
  crm: Crm;
  /** L'inizio del giro: le date dei dati finti partono da qui. */
  adesso: number;
  /** Tutto ciò che il servizio ha ricevuto in scrittura, anche fuori dalle esecuzioni. */
  arrivate(): Arrivata[];
  /** Una lettura dal server finto, con la risposta ridotta come fa la guardia. */
  leggi(input: Record<string, unknown>): unknown;
  /** I post nel pianificatore finto. */
  post(): PostFinto[];
  /** Passa il tempo: il pianificatore ha pubblicato quel post, o non c'è riuscito. */
  esitoDelPost(id: string, esito: Pick<PostFinto, 'status'> & Partial<PostFinto>): void;
}

export function creaEsecutori(
  opzioni:
    | {
        modo: 'finto';
        store: Pick<HqStore, 'runs' | 'clients'>;
        agents: { get(slug: string): { manifest: AgentManifest } | undefined };
        claudeHome: string;
        altera?: Altera;
      }
    | {
        modo: 'reale';
        claudeBin: string;
        registroMcp: string;
        /** Stato e registro dei server finti, e il file `--mcp-config` che li avvia. */
        connettori: { dir: string; config: string };
      },
): Esecutori {
  const richieste: Richiesta[] = [];
  const scritture: Scrittura[] = [];
  const imitate: Arrivata[] = [];
  const ambigue = new Set<string>();
  const adesso = Date.now();
  const crm = ghl(adesso);
  const imitazione = ripetitore(
    (s) => {
      scritture.push(s);
      imitate.push({ at: new Date().toISOString(), strumento: s.name, input: s.input });
    },
    ambigue,
    crm,
  );
  let modello: ClaudeExecutor;
  let esecuzioni: ClaudeExecutor = imitazione;
  if (opzioni.modo === 'finto') modello = modelloFinto(opzioni, { crm, adesso }, opzioni.altera);
  else {
    scriviConfigFinti(opzioni.connettori.config, opzioni.connettori.dir, adesso);
    modello = new LocalCliExecutor({
      command: process.execPath,
      commandArgs: [fileURLToPath(new URL('./claude-sandbox.mjs', import.meta.url))],
      env: {
        ...NO_AUTO_MEMORY_ENV,
        HQ_SCENARIO_CLAUDE_BIN: opzioni.claudeBin,
        HQ_SCENARIO_MCP_LOG: opzioni.registroMcp,
        HQ_SCENARIO_MCP_CONFIG: opzioni.connettori.config,
      },
    });
    const { dir } = opzioni.connettori;
    esecuzioni = new SulServerFinto({ claude: modello, imitazione, dir, scritture, ambigue });
  }
  // ogni run nella sua cartella temporanea vuota, come sul computer (decisione 230)
  const isolato = new IsolatedExecutor(
    new Registratore(new Ibrido(modello, esecuzioni), richieste),
    opzioni.modo === 'finto' ? { claudeHome: opzioni.claudeHome } : {},
  );
  // in modo vero lo stato è su disco: ogni sessione di Claude avvia un server nuovo
  const fileStato = opzioni.modo === 'reale' ? join(opzioni.connettori.dir, 'connettori-stato.json') : null;
  const stato = (): Crm => {
    if (!fileStato) return crm;
    if (!existsSync(fileStato)) return crm;
    return (JSON.parse(readFileSync(fileStato, 'utf8')) as { ghl?: Crm }).ghl ?? crm;
  };
  const veri = () =>
    opzioni.modo === 'reale'
      ? scrittureViste(opzioni.connettori.dir).map((v) => ({
          at: v.at,
          strumento: `mcp__${v.server}__${v.strumento}`,
          input: v.input,
        }))
      : [];
  return {
    executor: isolato,
    richieste,
    scritture,
    ambigue,
    crm,
    adesso,
    arrivate: () => [...veri(), ...imitate],
    leggi(input) {
      const risposta = STRUMENTI.find((s) => s.name === 'execute_operation')?.fa(stato(), input);
      const ridotta = reduceGhlResponse(
        String(input.operationId),
        [{ type: 'text', text: JSON.stringify(risposta) }],
        { names: true, locationIds: [String(input.locationId)] },
      );
      return ridotta === null ? null : (JSON.parse(ridotta) as { data?: unknown }).data;
    },
    post: () => postDi(stato()),
    esitoDelPost(id, esito) {
      const ora = stato();
      const x = postDi(ora).find((p) => p._id === id);
      if (!x) throw new Error(`post ${id} assente nel pianificatore finto`);
      Object.assign(x, esito);
      if (fileStato)
        writeFileSync(
          fileStato,
          JSON.stringify({ ...(JSON.parse(readFileSync(fileStato, 'utf8')) as object), ghl: ora }),
        );
    },
  };
}

/** Righe bloccate dall'involucro: se ce n'è una, un server MCP vero era visibile. */
export function blocchiMcp(registro: string): string[] {
  return jsonl<{ blocked: boolean; reason?: string }>(registro)
    .filter((r) => r.blocked)
    .map((r) => r.reason ?? 'server MCP non ammesso');
}
