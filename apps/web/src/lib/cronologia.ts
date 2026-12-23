import type { ActivityEvent, Id } from '@hq/core/browser';

/** Cronologia delle cose fatte (decisione 581): cosa si mostra del feed, come si sfoglia e dove porta ogni riga. */

export type HistoryKind = 'fatto' | 'ok' | 'no' | 'uscito' | 'errore' | 'cliente' | 'file' | 'altro';

export interface HistoryItem {
  id: Id;
  at: string;
  text: string;
  kind: HistoryKind;
  clientName: string | null;
  /** Dove guardare da vicino: la bozza, il lavoro o il cliente. */
  href: string | null;
}

/** L'ultima riga vista: da lì si continua a leggere all'indietro. */
export interface HistoryCursor {
  at: string;
  id: Id;
}

export interface HistoryPage {
  items: HistoryItem[];
  /** Null = si è arrivati all'inizio. */
  next: HistoryCursor | null;
}

/** Partenze, attese, interruttori e avvisi di servizio: sono nel feed, ma non sono cose fatte. */
const NOT_DONE = new Set([
  'run.started',
  'run.progress',
  'run.needs_input',
  'job.claimed',
  'job.needs_device',
  'draft.execution_queued',
  'automation.queued',
  'automation.not_started',
  'plan.not_started',
  'automations.toggled',
  'client_agent.toggled',
  'client_automation.toggled',
  'connector.status_changed',
  'settings.updated',
  'device.paused',
  'chat.message_posted',
  'system.db_size_warning',
]);

export const isDone = (type: string): boolean => !NOT_DONE.has(type);

export function historyKind(a: Pick<ActivityEvent, 'type' | 'summary'>): HistoryKind {
  const [area, what = ''] = a.type.split('.');
  if (/fail|blocked|unverified|alert|injection/.test(what) || /non riuscita/i.test(a.summary))
    return 'errore';
  if (a.type === 'social.published') return 'uscito';
  if (/approved/.test(what)) return 'ok';
  if (/rejected|deleted|removed|cancelled|stopped|declined|purged/.test(what)) return 'no';
  if (area === 'drive') return 'file';
  if (area === 'draft' || area === 'run' || area === 'social' || area === 'lesson') return 'fatto';
  return area === 'client' || area === 'client_import' ? 'cliente' : 'altro';
}

export function historyHref(
  a: Pick<ActivityEvent, 'type' | 'subject'>,
  clientSlug: string | null,
): string | null {
  if (a.subject?.type === 'draft' && a.type !== 'draft.deleted')
    return `/approvazioni?bozza=${encodeURIComponent(a.subject.id)}`;
  if (a.subject?.type === 'run') return `/live/${encodeURIComponent(a.subject.id)}`;
  return clientSlug ? `/clienti/${encodeURIComponent(clientSlug)}` : null;
}

export const HISTORY_PAGE = 30;
/** Quante righe del feed si leggono per volta: fra queste ci sono anche quelle che non si mostrano. */
const BATCH = 100;
/** Oltre queste letture ci si ferma e si lascia «Vedi prima»: un feed di soli interruttori non blocca la pagina. */
const MAX_READS = 4;
/** Due computer accesi possono raccontare la stessa cosa: a distanza così breve è una riga sola. */
const SAME_MS = 120_000;

/**
 * Una pagina di cronologia. `read` dà le righe del feed fino a quell'istante compreso, dalla più recente. Il database
 * conta i microsecondi e qui arrivano i millesimi: si rilegge un millesimo in più e si riparte dopo l'ultima già vista.
 */
export async function readHistory(o: {
  read: (upTo: string | null, limit: number) => Promise<ActivityEvent[]>;
  before?: HistoryCursor | null | undefined;
  client: (id: Id) => { name: string; slug: string } | null;
}): Promise<HistoryPage> {
  const items: HistoryItem[] = [];
  let cursor = o.before ?? null;
  for (let n = 0; n < MAX_READS; n++) {
    const upTo = cursor ? new Date(new Date(cursor.at).getTime() + 1).toISOString() : null;
    const rows = await o.read(upTo, BATCH);
    const seen = cursor ? rows.findIndex((r) => r.id === cursor?.id) : -1;
    for (const a of rows.slice(seen + 1)) {
      cursor = { at: a.createdAt, id: a.id };
      if (!isDone(a.type)) continue;
      const last = items.at(-1);
      if (last?.text === a.summary && Date.parse(last.at) - Date.parse(a.createdAt) < SAME_MS) continue;
      const c = a.clientId ? o.client(a.clientId) : null;
      items.push({
        id: a.id,
        at: a.createdAt,
        text: a.summary,
        kind: historyKind(a),
        clientName: c?.name ?? null,
        href: historyHref(a, c?.slug ?? null),
      });
      if (items.length === HISTORY_PAGE) return { items, next: cursor };
    }
    if (rows.length < BATCH) return { items, next: null };
  }
  return { items, next: cursor };
}

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' });
const labelFmt = new Intl.DateTimeFormat('it-IT', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'Europe/Rome',
});

/** Le righe divise per giorno: «Oggi», «Ieri», «Lunedì 21 dicembre». */
export function byDay(items: readonly HistoryItem[], now: Date) {
  const today = dayFmt.format(now);
  // mezzogiorno di ieri: 24 ore esatte prima sbaglierebbero giorno quando cambia l'ora
  const yesterday = dayFmt.format(new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000));
  const out: { day: string; label: string; items: HistoryItem[] }[] = [];
  for (const i of items) {
    const day = dayFmt.format(new Date(i.at));
    const last = out.at(-1);
    if (last?.day === day) {
      last.items.push(i);
      continue;
    }
    const long = labelFmt.format(new Date(i.at));
    const label =
      day === today ? 'Oggi' : day === yesterday ? 'Ieri' : long.charAt(0).toUpperCase() + long.slice(1);
    out.push({ day, label, items: [i] });
  }
  return out;
}

const timeFmt = new Intl.DateTimeFormat('it-IT', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Rome',
});
export const hourOf = (iso: string): string => timeFmt.format(new Date(iso));
