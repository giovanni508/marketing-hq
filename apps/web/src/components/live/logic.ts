import type { Run, RunEvent } from '@hq/core/browser';
import { automationsOf } from '../../data/agent-manifests.ts';
import type { RunView } from '../../data/types.ts';
import {
  humanizeAgentText,
  humanizeBrowserStep,
  humanizeLog,
  isBrowserToolName,
} from '../../lib/run-event-text.ts';

/** Che lavoro è, in parole: il nome dell'automazione, o ciò che è stato chiesto. */
export function runTitle(run: Pick<Run, 'agentSlug' | 'automationId' | 'input'>): string {
  const auto = run.automationId
    ? automationsOf(run.agentSlug).find((a) => a.id === run.automationId)
    : undefined;
  if (auto) return auto.name;
  const asked = obj(run.input).instructions;
  const text = typeof asked === 'string' ? asked.replace(/\s+/g, ' ').trim() : '';
  return text ? (text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text) : 'Lavoro su richiesta';
}

export interface RunGroups {
  /** Al lavoro o in coda. */
  now: RunView[];
  /** Finiti, ma con consegne che aspettano un ok. */
  waiting: RunView[];
  done: RunView[];
}

export function groupRuns(runs: readonly RunView[]): RunGroups {
  const g: RunGroups = { now: [], waiting: [], done: [] };
  for (const r of runs)
    (r.run.status === 'running' || r.run.status === 'queued'
      ? g.now
      : r.run.status === 'awaiting_approval'
        ? g.waiting
        : g.done
    ).push(r);
  // chi lavora davvero sta sopra a chi è in coda
  g.now.sort((a, b) => Number(b.run.status === 'running') - Number(a.run.status === 'running'));
  return g;
}

/** `job_<id>` è un lancio ancora in coda: quando nasce la run, lo stesso indirizzo porta alla run vera. */
export const findRun = (runs: readonly RunView[], id: string): RunView | null =>
  runs.find((r) => r.run.id === id) ?? runs.find((r) => r.jobId != null && id === `job_${r.jobId}`) ?? null;

// ------------------------------------------------------------------ il racconto
export type StepIcon = 'web' | 'browser' | 'memoria' | 'file' | 'dati' | 'skill' | 'altro';

export type StoryItem =
  | { kind: 'fase'; id: string; at: string; text: string }
  | { kind: 'detto'; id: string; at: string; text: string; block: string | null }
  | { kind: 'passo'; id: string; at: string; text: string; icon: StepIcon; times: number }
  | {
      kind: 'voto';
      id: string;
      at: string;
      passed: boolean;
      text: string;
      scores: Array<{ label: string; value: number }>;
      issues: string[];
    }
  | {
      kind: 'nota';
      id: string;
      at: string;
      tone: 'avviso' | 'errore' | 'piana';
      text: string;
      note?: string;
      link?: { href: string; label: string };
    };

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Uno strumento in parole, senza mai mostrarne i dati: li vedrebbe anche chi ha la sola lettura. */
export function toolStep(name: string, data?: unknown): { text: string; icon: StepIcon } {
  if (isBrowserToolName(name)) return { text: humanizeBrowserStep(data), icon: 'browser' };
  if (name === 'WebSearch') return { text: 'Cerca sul web', icon: 'web' };
  if (name === 'WebFetch') return { text: 'Legge una pagina web', icon: 'web' };
  if (name === 'Skill') return { text: 'Usa una skill', icon: 'skill' };
  if (/^(Read|Glob|Grep|LS)$/.test(name)) return { text: 'Legge i materiali', icon: 'file' };
  if (/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(name)) return { text: 'Scrive un file', icon: 'file' };
  if (name === 'Bash' || name === 'PowerShell') return { text: 'Esegue un comando', icon: 'altro' };
  const server = /^mcp__(.+?)__/.exec(name)?.[1]?.toLowerCase() ?? '';
  if (/memor/.test(server)) return { text: 'Consulta la memoria', icon: 'memoria' };
  if (/drive/.test(server)) return { text: 'Apre i file su Drive', icon: 'file' };
  if (/ghl|highlevel|leadconnector/.test(server)) return { text: 'Legge i dati da GHL', icon: 'dati' };
  if (/meta|facebook|instagram/.test(server)) return { text: 'Legge i dati da Meta', icon: 'dati' };
  if (/gmail|mail/.test(server)) return { text: 'Legge la posta', icon: 'dati' };
  if (/calendar/.test(server)) return { text: 'Guarda il calendario', icon: 'dati' };
  if (/supermetrics|analytics|semrush|ahrefs/.test(server))
    return { text: 'Legge le statistiche', icon: 'dati' };
  return { text: 'Usa uno strumento', icon: 'altro' };
}

const ordinal = (n: number) => (n === 1 ? 'prima' : n === 2 ? 'seconda' : n === 3 ? 'terza' : `${n}ª`);

/** Il nome di una fase per chi guarda; null se è solo la chiusura di quella prima. */
export function phaseText(message: string, data?: unknown): string | null {
  if (message.includes(': completata')) return null;
  const phase = obj(data).phase;
  const attempt = Number(/\(tentativo (\d+)\)/.exec(message)?.[1] ?? 1);
  if (phase === 'critique' || /^Autocritica/.test(message))
    return attempt > 1 ? `Il revisore rilegge, ${ordinal(attempt)} volta` : 'Il revisore rilegge';
  if (phase === 'light' || /^Riassunto/.test(message)) return 'Riassume i materiali';
  if (/^Revisione/.test(message)) return 'Corregge la bozza';
  if (/^Correzione/.test(message)) return 'Sistema la consegna';
  if (/^Bozza/.test(message)) return 'Prepara la bozza';
  return message.replace(/\s*\((sonnet|opus|haiku|fable)[^)]*\)\s*$/i, '');
}

const scoreRows = (raw: unknown): Array<{ label: string; value: number }> =>
  Object.entries(obj(raw)).flatMap(([id, v]) => {
    const n = v && typeof v === 'object' ? (v as { score?: unknown }).score : v;
    if (typeof n !== 'number') return [];
    const label = id.replace(/[-_]+/g, ' ');
    return [{ label: label.charAt(0).toUpperCase() + label.slice(1), value: n }];
  });

/** La prosa di un messaggio dell'agente e, a parte, il blocco di consegna che lo chiude. */
export function splitDelivery(text: string): { prose: string; block: string | null } {
  const at = text.search(/```\s*json\s+hq-output/i);
  if (at < 0) return { prose: text.trim(), block: null };
  const block = text
    .slice(at)
    .replace(/^```\s*json\s+hq-output\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  return { prose: text.slice(0, at).trim(), block };
}

/** Log che servono solo a chi ripara l'app. */
const QUIET_LOG = /^(Contesto composto|Guardia: consentito|Chat: |Modello |Sessione )/;

/**
 * Gli eventi di una run come racconto: fasi, ciò che l'agente dice, i passi (uguali di fila si contano), il giudizio
 * del revisore, gli avvisi. Con `technical` restano anche le righe per chi deve capire un guasto.
 */
export function storyOf(events: readonly RunEvent[], technical = false): StoryItem[] {
  const out: StoryItem[] = [];
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    const base = { id: e.id, at: e.createdAt };
    if (e.kind === 'phase') {
      const text = phaseText(e.message, e.data);
      if (text) out.push({ kind: 'fase', ...base, text });
      else if (technical) out.push({ kind: 'nota', ...base, tone: 'piana', text: e.message });
    } else if (e.kind === 'text') {
      const h = humanizeAgentText(e.message);
      if (h) {
        // i voti li racconta l'evento `score`, che arriva subito dopo
        if (technical) out.push({ kind: 'detto', ...base, text: h.text, block: h.details ?? null });
        continue;
      }
      const { prose, block } = splitDelivery(e.message);
      out.push({ kind: 'detto', ...base, text: prose, block });
    } else if (e.kind === 'tool_use') {
      const s = toolStep(e.message, e.data);
      const last = out.at(-1);
      if (last?.kind === 'passo' && last.text === s.text) last.times++;
      else out.push({ kind: 'passo', ...base, ...s, times: 1 });
      if (technical && !isBrowserToolName(e.message))
        out.push({ kind: 'nota', ...base, id: `${e.id}:t`, tone: 'piana', text: e.message });
    } else if (e.kind === 'tool_result') {
      if (e.message.trim().startsWith('errore'))
        out.push({
          kind: 'nota',
          ...base,
          tone: 'avviso',
          text:
            e.message === 'errore del browser'
              ? 'Il browser ha risposto con un errore.'
              : 'Uno strumento ha risposto con un errore: l’agente prova un’altra strada.',
        });
    } else if (e.kind === 'score') {
      const d = obj(e.data);
      const passed = typeof d.passed === 'boolean' ? d.passed : !/bocciato|non superato/.test(e.message);
      const summary = typeof d.summary === 'string' ? d.summary.trim() : '';
      out.push({
        kind: 'voto',
        ...base,
        passed,
        text:
          summary ||
          (/nessuna autocritica/.test(e.message)
            ? 'Per questo lavoro non è prevista una rilettura.'
            : passed
              ? 'Va bene, può passare.'
              : 'Non passa ancora: va corretta.'),
        scores: scoreRows(d.scores),
        issues: Array.isArray(d.issues) ? d.issues.filter((x): x is string => typeof x === 'string') : [],
      });
    } else {
      const h = humanizeLog(e.message, e.data);
      if (QUIET_LOG.test(e.message) && !technical) continue;
      out.push({
        kind: 'nota',
        ...base,
        tone: e.kind === 'error' ? 'errore' : h?.tone === 'warn' ? 'avviso' : 'piana',
        text: h?.text ?? e.message,
        ...(h?.note ? { note: h.note } : {}),
        ...(h?.link ? { link: h.link } : {}),
      });
    }
  }
  return out;
}

/** Ciò che una run ha consegnato, letto senza fidarsi della forma. */
export interface Delivery {
  summary: string | null;
  report: { title: string; content: string; markdown: boolean } | null;
  questions: string[];
  score: number | null;
}

export function deliveryOf(run: Pick<Run, 'output' | 'score'>): Delivery | null {
  const o = obj(run.output);
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const r = obj(o.report);
  const content = str(r.content);
  const d: Delivery = {
    summary: str(o.summary),
    report: content
      ? { title: str(r.title) ?? 'Rapporto', content, markdown: r.format === 'md' || r.format == null }
      : null,
    questions: Array.isArray(o.questions)
      ? o.questions.flatMap((q) => (typeof q === 'string' && q.trim() ? [q.trim()] : []))
      : [],
    score: run.score ?? null,
  };
  return d.summary || d.report || d.questions.length ? d : null;
}
