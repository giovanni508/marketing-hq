import { heroNameOf } from '@hq/core/browser';
import type { OfficinaView, SourceLink, TalkLine } from '../../lib/officina.ts';

/** Funzioni pure della schermata Officina: chi lavora, cosa si legge nella conversazione, com'è finito un lavoro. */

/** «Iris sta lavorando», «Iris e Kai stanno lavorando», «Iris, Kai e altri 2 stanno lavorando». */
export function atWork(slugs: readonly string[]): string {
  const names = [...new Set(slugs.map((s) => heroNameOf(s)))];
  const last = names.at(-1);
  if (!last) return 'In questo momento non lavora nessuno';
  if (names.length === 1) return `${last} sta lavorando`;
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} e ${last} stanno lavorando`;
  return `${names.slice(0, 2).join(', ')} e altri ${names.length - 2} stanno lavorando`;
}

/**
 * Le righe da leggere: tutte, o solo quelle di un lavoro. Della chat della squadra entrano solo i messaggi legati a un
 * lavoro o rivolti a qualcuno: gli altri si leggono già nella chat accanto.
 */
export const talkOf = (talk: readonly TalkLine[], runId: string | null): TalkLine[] =>
  talk.filter((l) => (runId ? l.runId === runId : !l.id.startsWith('chat:') || l.runId || l.to));

const TOGETHER_MS = 4 * 60_000;

const speaker = (l: TalkLine): string =>
  l.who.kind === 'sistema'
    ? 'sistema'
    : `${l.who.kind}:${l.who.kind === 'persona' ? l.who.name : l.who.slug}:${l.to ?? ''}`;

/** Le righe di seguito della stessa voce stanno insieme: nome e avatar si vedono una volta. */
export function groupTalk(lines: readonly TalkLine[]): Array<{ id: string; lines: TalkLine[] }> {
  const out: Array<{ id: string; lines: TalkLine[] }> = [];
  for (const l of lines) {
    const group = out.at(-1);
    const before = group?.lines.at(-1);
    if (
      group &&
      before &&
      speaker(before) === speaker(l) &&
      before.runId === l.runId &&
      Date.parse(l.at) - Date.parse(before.at) < TOGETHER_MS
    )
      group.lines.push(l);
    else out.push({ id: l.id, lines: [l] });
  }
  return out;
}

/** Un lavoro che ha lasciato il banco: consegnato (aspetta te o è già a posto), non riuscito o fermato. */
export interface Done {
  runId: string;
  agentSlug: string;
  clientName: string | null;
  title: string;
  outcome: 'da approvare' | 'riuscito' | 'non riuscito' | 'fermato';
  at: string | null;
  summary: string | null;
  drafts: Array<{ id: string; title: string }>;
  files: Array<{ name: string; url: string }>;
  sources: SourceLink[];
}

const OUTCOME = { succeeded: 'riuscito', failed: 'non riuscito', cancelled: 'fermato' } as const;

export function doneOf(view: OfficinaView, runId: string | null): Done | null {
  if (!runId) return null;
  const w = view.waiting.find((x) => x.runId === runId && x.kind === 'approvazione');
  if (w) return { ...w, runId, outcome: 'da approvare', at: w.since, summary: null, files: [] };
  const f = view.finished.find((x) => x.runId === runId);
  return f ? { ...f, outcome: OUTCOME[f.status], at: f.finishedAt } : null;
}

/**
 * Quale lavoro guardare. Finché quello scelto è al banco non si cambia; quando finisce si resta un momento sulla
 * consegna, poi si passa al prossimo: prima chi continua lo stesso piano, poi chi lavora da più tempo.
 */
export function nextBench(
  view: OfficinaView,
  shown: string | null,
  planDraftId: string | null,
): string | null {
  if (shown && view.benches.some((b) => b.runId === shown)) return null;
  const next =
    (planDraftId ? view.benches.find((b) => b.plan?.draftId === planDraftId) : undefined) ?? view.benches[0];
  return next?.runId ?? null;
}

/** Le domande arrivano in una riga sola: ognuna va letta per conto suo. */
export const questionsIn = (text: string): string[] =>
  text
    .split(/\n+| · /)
    .map((q) => q.trim())
    .filter(Boolean);
