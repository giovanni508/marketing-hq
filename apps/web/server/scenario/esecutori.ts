import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type ActionGuardPolicy,
  type AgentManifest,
  type ClaudeExecutor,
  type ClaudeRunRequest,
  type ClaudeStreamEvent,
  FakeExecutor,
  type HqStore,
  LocalCliExecutor,
  renderHqOutput,
} from '@hq/core';
import { IsolatedExecutor, NO_AUTO_MEMORY_ENV } from '@hq/runtime/computer';
import { createFakeResponder } from '../fake-claude.ts';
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
  /** Siti che il modello ha potuto vedere: quelli nel contesto e quelli tornati dalle ricerche sul web. */
  siti: string[];
  esecuzione: boolean;
  /** Il prompt conteneva il lavoro dei passi precedenti di un piano. */
  conPassiPrecedenti: boolean;
}

export interface Scrittura {
  draftId: string;
  name: string;
  input: unknown;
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
      siti: sitiIn(request.prompt),
      esecuzione: Boolean(policyOf(request)?.draftId),
      conPassiPrecedenti: request.prompt.includes('Lavoro già fatto nei passi precedenti'),
    };
    this.richieste.push(voce);
    const web = new Map<string, string>();
    for await (const ev of this.inner.run(request, signal)) {
      if (ev.type === 'tool_use') {
        voce.usati.push(ev.name);
        if (/^Web(Search|Fetch)$/.test(ev.name)) web.set(ev.id, JSON.stringify(ev.input));
      }
      // una pagina che non si apre non è una fonte: contano solo le chiamate riuscite
      if (ev.type === 'tool_result' && !ev.isError && web.has(ev.toolUseId))
        voce.siti.push(...sitiIn(`${web.get(ev.toolUseId)} ${ev.content}`));
      yield ev;
    }
  }
}

/**
 * Le bozze approvate si eseguono con un Claude finto che fa esattamente le chiamate approvate (quelle della policy
 * della guardia): la guardia, la presa in carico e l'esito sono quelli veri, il servizio esterno non esiste.
 * `ambigue` = bozze a cui il servizio risponde in modo incerto (503).
 */
function ripetitore(scritture: Scrittura[], ambigue: Set<string>): FakeExecutor {
  return new FakeExecutor({
    responder: (r) => {
      const p = policyOf(r);
      if (!p?.draftId) throw new Error('esecuzione senza bozza approvata');
      const draftId = p.draftId;
      const chiamate = p.writes?.length ? p.writes : p.write ? [p.write] : [];
      const events: ClaudeStreamEvent[] = chiamate.flatMap((w, i) => {
        const id = `sim_${draftId}_${i}`;
        const name = w.tools[0] as string;
        scritture.push({ draftId, name, input: w.input });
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

/** Il Claude finto della simulazione, con in più la ricerca sul web di Teo (per il controllo delle fonti). */
function modelloFinto(
  deps: {
    store: Pick<HqStore, 'runs' | 'clients'>;
    agents: { get(slug: string): { manifest: AgentManifest } | undefined };
  },
  altera: Altera = (testo) => testo,
): FakeExecutor {
  const risponde = createFakeResponder(deps);
  return new FakeExecutor({
    responder: async (req, i) => {
      const r = await risponde(req, i);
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
    | { modo: 'reale'; claudeBin: string; registroMcp: string },
): Esecutori {
  const richieste: Richiesta[] = [];
  const scritture: Scrittura[] = [];
  const ambigue = new Set<string>();
  const modello =
    opzioni.modo === 'finto'
      ? modelloFinto(opzioni, opzioni.altera)
      : new LocalCliExecutor({
          command: process.execPath,
          commandArgs: [fileURLToPath(new URL('./claude-sandbox.mjs', import.meta.url))],
          env: {
            ...NO_AUTO_MEMORY_ENV,
            HQ_SCENARIO_CLAUDE_BIN: opzioni.claudeBin,
            HQ_SCENARIO_MCP_LOG: opzioni.registroMcp,
            // un elenco rimasto nell'ambiente della persona non deve ammettere un connettore vero
            HQ_SCENARIO_MCP_ALLOWED: '',
          },
        });
  // ogni run nella sua cartella temporanea vuota, come sul computer (decisione 230)
  const isolato = new IsolatedExecutor(
    new Registratore(new Ibrido(modello, ripetitore(scritture, ambigue)), richieste),
    opzioni.modo === 'finto' ? { claudeHome: opzioni.claudeHome } : {},
  );
  return { executor: isolato, richieste, scritture, ambigue };
}

/** Righe bloccate dall'involucro: se ce n'è una, un server MCP vero era visibile. */
export function blocchiMcp(registro: string): string[] {
  if (!existsSync(registro)) return [];
  return readFileSync(registro, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { blocked: boolean; reason?: string })
    .filter((r) => r.blocked)
    .map((r) => r.reason ?? 'server MCP non ammesso');
}
