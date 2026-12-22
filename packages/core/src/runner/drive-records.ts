import type { AutomationSpec } from '../contracts/agent.ts';
import type { ActionLevel, JsonValue } from '../contracts/common.ts';
import type { DraftStatus } from '../contracts/draft.ts';
import type { DriveLink } from '../contracts/drive.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
import { urlKey, urlsInText } from './web-research.ts';

/**
 * Tracce su Drive di ogni output e di ogni approvazione (decisioni 447-452, richiesta di Giovanni: «ogni output o
 * approvazione deve essere correlato da Drive»). Funzioni pure: il runner e il computer le usano per scrivere
 * la scheda di una bozza, l'esito di una decisione e il resoconto di una run senza report.
 */

/** Cartella di ripiego quando né l'automazione né l'agente ne dichiarano una. */
export const DEFAULT_OUTPUT_FOLDER = '06_Report';

/** Cartella degli output della run: quella dell'automazione, poi quella dell'agente, poi `06_Report`. */
export function outputFolderFor(
  manifest: { output: { folder: string | null } },
  automation: Pick<AutomationSpec, 'outputFolder'> | null | undefined,
): string {
  return automation?.outputFolder ?? manifest.output.folder ?? DEFAULT_OUTPUT_FOLDER;
}

/**
 * Il cron gira più di una volta al giorno? (minuti o ore con `*`, `,`, `/` o `-`: ogni ora, ogni 15 minuti…).
 * Un cron illeggibile conta come frequente: meglio un file in meno che centinaia di file vuoti.
 */
export function runsMoreThanDaily(cron: string): boolean {
  const [minute, hour] = cron.trim().split(/\s+/);
  if (!minute || !hour) return true;
  return /[*,/-]/.test(minute) || /[*,/-]/.test(hour);
}

/**
 * Run «di controllo» che non ha trovato nulla: automazione pianificata più di una volta al giorno, senza bozze né
 * avvisi. Il suo report senza cartella e il resoconto non vanno su Drive (sarebbero decine di file uguali al giorno).
 */
export function isQuietFrequentRun(p: {
  automation: Pick<AutomationSpec, 'trigger'> | null | undefined;
  drafts: number;
  alerts: number;
}): boolean {
  const t = p.automation?.trigger;
  return t?.type === 'schedule' && runsMoreThanDaily(t.cron) && p.drafts === 0 && p.alerts === 0;
}

/** Perché un file non è andato su Drive (per l'avviso rosso nell'app). */
export type DriveMissReason = 'no_folder' | 'no_writer' | 'error';

/** Riepilogo Drive di una run, nel `summary` della run (`summary.drive`). */
export interface RunDriveSummary {
  /** File scritti su Drive in questa run (output, schede delle bozze, report, resoconto). */
  saved: number;
  /** Titoli dei file che dovevano andare su Drive e sono rimasti solo in HQ. */
  notSaved: string[];
  reason: DriveMissReason | null;
  /** Messaggio dell'errore di Drive (solo per `error`). */
  error: string | null;
  /** `quiet`: run di controllo frequente senza novità, nessun file voluto. */
  skipped: 'quiet' | null;
}

/** Testo dell'avviso per chi guarda la run o la bozza. */
export function driveMissMessage(reason: DriveMissReason | null, hasClient: boolean): string {
  if (reason === 'no_folder')
    return hasClient
      ? 'Non salvato su Drive: collega la cartella del cliente'
      : "Non salvato su Drive: collega la cartella dell'agenzia";
  if (reason === 'no_writer') return 'Non salvato su Drive: Drive non è collegato su questo computer';
  return 'Non salvato su Drive: il salvataggio non è riuscito';
}

const LEVEL_LABEL: Record<ActionLevel, string> = {
  read: 'Lettura',
  draft: 'Bozza da leggere',
  action: 'Azione reale (parte solo dopo l’approvazione)',
  spend: 'Spesa (parte solo dopo l’approvazione del Capo)',
};

const STATUS_LABEL: Record<DraftStatus, string> = {
  pending: 'In attesa di approvazione',
  approved: 'Approvata',
  edited: 'Approvata con modifiche',
  rejected: 'Rifiutata',
  executed: 'Approvata ed eseguita',
  failed: 'Approvata, esecuzione non riuscita',
};

/** Data e ora leggibili nel fuso dell'agenzia, es. "21 dicembre 2026 alle ore 17:05". */
export function formatWhen(date: Date | string, timeZone: string = DEFAULT_TIME_ZONE): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return new Intl.DateTimeFormat('it-IT', { timeZone, dateStyle: 'long', timeStyle: 'short' }).format(d);
}

const euro = (n: number) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2 }).format(n);

function isPlain(v: JsonValue): v is string | number | boolean | null {
  return v === null || typeof v !== 'object';
}

function plainText(v: string | number | boolean | null): string {
  if (v === null) return '—';
  if (typeof v === 'boolean') return v ? 'sì' : 'no';
  return String(v);
}

function jsonBlock(v: JsonValue): string {
  return ['```json', JSON.stringify(v, null, 2), '```'].join('\n');
}

/**
 * Il contenuto di una bozza in Markdown leggibile: un campo per riga, i testi lunghi come paragrafi, gli elenchi come
 * punti, il resto come JSON. La chiamata tecnica (`mcp`) va in fondo, nei dettagli.
 */
export function payloadMarkdown(payload: JsonValue): string {
  if (isPlain(payload)) return plainText(payload);
  if (Array.isArray(payload)) return jsonBlock(payload);
  const lines: string[] = [];
  const technical: Array<[string, JsonValue]> = [];
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) continue;
    if (key === 'mcp') {
      technical.push([key, value]);
      continue;
    }
    if (typeof value === 'string' && (value.includes('\n') || value.length > 120)) {
      lines.push(`**${key}**`, '', value, '');
    } else if (isPlain(value)) {
      lines.push(`- **${key}**: ${plainText(value)}`);
    } else if (Array.isArray(value) && value.every((x) => isPlain(x))) {
      lines.push(
        `**${key}**`,
        '',
        ...value.map((x) => `- ${plainText(x as string | number | boolean | null)}`),
        '',
      );
    } else {
      lines.push(`**${key}**`, '', jsonBlock(value), '');
    }
  }
  for (const [key, value] of technical) lines.push('', `**Dettagli tecnici (${key})**`, '', jsonBlock(value));
  return lines.join('\n').trim();
}

export interface DraftSheetInput {
  title: string;
  agentName: string;
  clientName: string | null;
  actionName: string;
  level: ActionLevel;
  isPublication: boolean;
  rationale: string;
  estimatedImpact: string | null;
  estimatedCostEur: number | null;
  payload: JsonValue;
  files: readonly DriveLink[];
  createdAt: Date;
  timeZone?: string;
  /** Fonti del lavoro, una riga per voce (`sourceLines`): valgono per tutte le bozze della run. */
  sources?: readonly string[];
}

/** Una fonte per riga, `titolo (indirizzo)`: la forma di schede, resoconti e report. */
export function sourceLines(sources: ReadonlyArray<{ label: string; url: string | null }>): string[] {
  return sources.map((s) => {
    const label = s.label.replace(/\s+/g, ' ').trim();
    return s.url && !label.includes(s.url) ? `${label} (${s.url})` : label;
  });
}

/**
 * Il report `.md` con la sezione «Fonti» per gli indirizzi citati che nel testo non ci sono già. Mai sui file delle
 * bozze né sui payload: quelli si pubblicano.
 */
export function withSourcesSection(
  content: string,
  sources: ReadonlyArray<{ label: string; url: string | null }>,
): string {
  const written = new Set(urlsInText(content).map(urlKey));
  const missing = sources.filter((s) => {
    const key = s.url ? urlKey(s.url) : null;
    return key !== null && !written.has(key);
  });
  if (missing.length === 0) return content;
  const title = /^##\s+Fonti\s*$/m.test(content) ? 'Altre fonti' : 'Fonti';
  return `${content.trimEnd()}\n\n## ${title}\n\n${sourceLines(missing)
    .map((s) => `- ${s}`)
    .join('\n')}\n`;
}

/** Scheda della bozza, scritta su Drive quando l'agente la prepara (decisione 447). */
export function draftSheetMarkdown(p: DraftSheetInput): string {
  const tz = p.timeZone ?? DEFAULT_TIME_ZONE;
  const lines = [
    `# Bozza: ${p.title}`,
    '',
    `- Stato: ${STATUS_LABEL.pending}`,
    `- Agente: ${p.agentName}`,
    `- Cliente: ${p.clientName ?? 'Agenzia (nessun cliente)'}`,
    `- Azione: ${p.actionName}`,
    `- Livello: ${LEVEL_LABEL[p.level]}${p.isPublication ? ' · pubblicazione (la approva solo il Capo)' : ''}`,
    `- Preparata il: ${formatWhen(p.createdAt, tz)}`,
    `- Costo stimato: ${p.estimatedCostEur == null ? 'nessuno' : euro(p.estimatedCostEur)}`,
  ];
  if (p.estimatedImpact) lines.push(`- Impatto stimato: ${p.estimatedImpact}`);
  lines.push(
    '',
    '## Perché',
    '',
    p.rationale.trim() || '—',
    '',
    '## Contenuto proposto',
    '',
    payloadMarkdown(p.payload),
  );
  if (p.files.length > 0)
    lines.push('', '## File preparati', '', ...p.files.map((f) => `- [${f.name}](${f.url})`));
  if (p.sources?.length) lines.push('', '## Fonti', '', ...p.sources.map((s) => `- ${s}`));
  lines.push(
    '',
    '---',
    'Questa è la proposta dell’agente. Si decide in HQ, in Approvazioni: l’esito arriverà in un file accanto a questo.',
  );
  return `${lines.join('\n')}\n`;
}

export interface DraftOutcomeInput {
  title: string;
  status: DraftStatus;
  agentName: string;
  clientName: string | null;
  actionName: string;
  deciderName: string;
  decidedAt: Date | string;
  reason: string | null;
  payload: JsonValue;
  originalPayload: JsonValue | null;
  diff: string | null;
  /** La scheda della bozza su Drive, se c'è. */
  sheet: DriveLink | null;
  timeZone?: string;
}

/** Esito della decisione, scritto su Drive dal computer di chi ha deciso (decisione 448). */
export function draftOutcomeMarkdown(p: DraftOutcomeInput): string {
  const tz = p.timeZone ?? DEFAULT_TIME_ZONE;
  const rejected = p.status === 'rejected';
  const lines = [
    `# Esito: ${p.title}`,
    '',
    `- Decisione: ${STATUS_LABEL[p.status]}`,
    `- Chi ha deciso: ${p.deciderName}`,
    `- Quando: ${formatWhen(p.decidedAt, tz)}`,
    `- Agente: ${p.agentName}`,
    `- Cliente: ${p.clientName ?? 'Agenzia (nessun cliente)'}`,
    `- Azione: ${p.actionName}`,
  ];
  if (p.reason?.trim()) lines.push(`- Motivo: ${p.reason.trim()}`);
  if (p.sheet) lines.push(`- Proposta dell’agente: [${p.sheet.name}](${p.sheet.url})`);
  if (rejected) {
    lines.push('', '## Proposta rifiutata', '', payloadMarkdown(p.payload));
  } else {
    lines.push('', '## Versione finale approvata', '', payloadMarkdown(p.payload));
    if (p.diff?.trim())
      lines.push('', '## Modifiche rispetto alla proposta', '', '```diff', p.diff.trim(), '```');
  }
  return `${lines.join('\n')}\n`;
}

export interface RunRecapInput {
  agentName: string;
  clientName: string | null;
  what: string;
  summary: string;
  alerts: ReadonlyArray<{ severity: string; title: string; body: string }>;
  questions: readonly string[];
  sources: readonly string[];
  drafts: ReadonlyArray<{ title: string; link: DriveLink | null }>;
  at: Date;
  timeZone?: string;
}

/** Resoconto di una run che non ha un report: ogni output lascia una traccia su Drive (decisione 449). */
export function runRecapMarkdown(p: RunRecapInput): string {
  const tz = p.timeZone ?? DEFAULT_TIME_ZONE;
  const lines = [
    `# ${p.what}`,
    '',
    `- Agente: ${p.agentName}`,
    `- Cliente: ${p.clientName ?? 'Agenzia (nessun cliente)'}`,
    `- Quando: ${formatWhen(p.at, tz)}`,
    '',
    '## Cosa ha fatto',
    '',
    p.summary.trim(),
  ];
  if (p.drafts.length > 0)
    lines.push(
      '',
      '## Bozze preparate',
      '',
      ...p.drafts.map((d) => (d.link ? `- [${d.title}](${d.link.url})` : `- ${d.title}`)),
    );
  if (p.alerts.length > 0)
    lines.push(
      '',
      '## Avvisi',
      '',
      ...p.alerts.map(
        (a) => `- ${a.severity === 'critical' ? '⚠️ ' : ''}${a.title}${a.body ? `: ${a.body}` : ''}`,
      ),
    );
  if (p.questions.length > 0) lines.push('', '## Domande per te', '', ...p.questions.map((q) => `- ${q}`));
  if (p.sources.length > 0) lines.push('', '## Fonti', '', ...p.sources.map((s) => `- ${s}`));
  return `${lines.join('\n')}\n`;
}
