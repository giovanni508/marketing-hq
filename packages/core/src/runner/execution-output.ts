import { AgentRunOutput, type AgentRunOutputInput, HQ_OUTPUT_SCHEMA } from '../contracts/index.ts';
import { renderHqOutput } from './output.ts';
import type { WriteAssessment } from './write-outcome.ts';

/**
 * Esecuzione di una bozza approvata (decisione 549). L'azione è già avvenuta, o no, e non si ripete: l'esito lo dicono i
 * fatti registrati (guardia e risposta del servizio). Un resoconto dell'agente fuori formato non fa quindi risultare
 * fallita un'azione riuscita: qui si riscrive nel formato giusto, tenendo ciò che si legge.
 */
export interface ExecutionFacts {
  agent: string;
  automationId: string | null;
  /** Titolo della bozza approvata. */
  title: string;
  proof: Pick<WriteAssessment, 'proven' | 'unverified' | 'note'>;
  /** Domini del piano, se l'esecuzione ha usato il browser. */
  browserDomains?: readonly string[];
}

/** Nota per il Live quando il resoconto lo scrive il sistema. */
export const RECOVERED_NOTE =
  'Il resoconto dell’agente era fuori formato: l’esito lo scrive HQ Lab dai fatti registrati (guardia e risposta del servizio).';

/** L'esito in una frase, per chi legge, quando l'azione non risulta eseguita. */
export function executionFailure(proof: ExecutionFacts['proof']): string {
  if (proof.unverified)
    return `Esito da verificare: ${proof.note ?? 'il servizio non ha dato una risposta chiara'}`;
  return `Azione non eseguita. Motivo: ${proof.note ?? 'la chiamata approvata non è partita'}`;
}

const SUMMARY_MAX = 2000;
const TITLE_MAX = 150;
const CONTENT_MAX = 20_000;
const ANY_BLOCK = /```[ \t]*json[^\n]*\n([\s\S]*?)(?:\n```|$)/gi;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** L'ultimo blocco JSON leggibile della risposta. */
function lastBlock(text: string): Obj {
  let found: Obj = {};
  for (const m of text.matchAll(ANY_BLOCK)) {
    try {
      const v: unknown = JSON.parse(m[1] ?? '');
      if (isObj(v)) found = v;
    } catch {
      /* blocco rotto: vale il testo */
    }
  }
  return found;
}

/** Un campo facoltativo della consegna, solo se rispetta il contratto. */
function valid<K extends 'sources' | 'warnings' | 'chat' | 'browser'>(key: K, value: unknown) {
  const parsed = AgentRunOutput.shape[key].safeParse(value);
  return parsed.success ? (parsed.data as AgentRunOutput[K]) : undefined;
}

export function recoverExecutionOutput(text: string, facts: ExecutionFacts): string {
  const raw = lastBlock(text);
  const { proven } = facts.proof;
  const said = str(raw.summary) || text.replace(ANY_BLOCK, '').trim();
  const summary = cut(
    proven ? said || `Azione eseguita: ${facts.title}` : executionFailure(facts.proof),
    SUMMARY_MAX,
  );
  const report: Obj = isObj(raw.report) ? raw.report : {};
  const { title, folder: _folder, format: _format, content, data, ...rest } = report;
  const details = typeof raw.report === 'string' ? raw.report.trim() : str(content);
  const output: AgentRunOutputInput = {
    schema: HQ_OUTPUT_SCHEMA,
    agent: facts.agent,
    automationId: facts.automationId,
    status: proven ? 'ok' : 'blocked',
    summary,
    drafts: [],
    report: {
      title: cut(str(title) || `Esito – ${facts.title}`, TITLE_MAX),
      folder: null,
      format: 'md',
      // senza prova ciò che dice l'agente non è l'esito: resta solo il motivo
      content: cut(
        proven && details && details !== summary ? `${summary}\n\n${details}` : summary,
        CONTENT_MAX,
      ),
      data: (data !== undefined ? data : Object.keys(rest).length > 0 ? rest : null) as never,
    },
    sources: valid('sources', raw.sources) ?? [],
    warnings: [
      ...(valid('warnings', raw.warnings) ?? []).slice(0, 49),
      { type: 'resoconto_incompleto', source: 'HQ Lab', detail: RECOVERED_NOTE },
    ],
    chat: proven ? (valid('chat', raw.chat) ?? []) : [],
    browser:
      valid('browser', raw.browser) ??
      (facts.browserDomains?.length
        ? valid('browser', { reason: 'Passi del piano approvato', domains: facts.browserDomains })
        : null) ??
      null,
  };
  return renderHqOutput(output, summary);
}
