import { isStyleRunOpen } from '@hq/core/browser';
import type { ClientImportView, RunView, StyleRunView } from '@/data/types';
import { duration } from '@/lib/fmt';

/** Un processo che sta girando (o aspetta il suo turno) per un cliente. */
export interface ClientProcess {
  id: string;
  kind: 'run' | 'import' | 'style';
  /** `working`: sta girando; `waiting`: in coda, aspetta un computer. */
  state: 'working' | 'waiting';
  /** Chi lavora, es. "Kai" (per un import: "Storico"). */
  who: string;
  /** Cosa fa, in parole semplici. */
  what: string;
  color: string | null;
  /** Da quando (ISO). */
  since: string;
  /** Dove guardare da vicino (Live), se esiste. */
  href: string | null;
  /** Solo per le run: la persona la può fermare (Capo; Manager e Operatore le proprie e i clienti assegnati). */
  canStop?: boolean;
}

/** Processi attivi per cliente, ricavati dalle run (in coda o in corso). Le run senza cliente non compaiono. */
export function processesByClient(runs: readonly RunView[]): Map<string, ClientProcess[]> {
  const out = new Map<string, ClientProcess[]>();
  for (const v of runs) {
    const id = v.run.clientId;
    if (!id) continue;
    if (v.run.status !== 'running' && v.run.status !== 'queued') continue;
    const working = v.run.status === 'running';
    const list = out.get(id) ?? [];
    list.push({
      id: v.run.id,
      kind: 'run',
      state: working ? 'working' : 'waiting',
      who: v.agent.hero.name,
      what: working
        ? `(${v.agent.role.toLowerCase()}) al lavoro`
        : `(${v.agent.role.toLowerCase()}) in coda${v.deviceName ? ` su ${v.deviceName}` : ''}`,
      color: v.agent.color,
      since: working ? (v.run.startedAt ?? v.run.createdAt) : v.run.createdAt,
      href: `/live/${v.run.id}`,
      canStop: v.canStop ?? false,
    });
    out.set(id, list);
  }
  for (const list of out.values())
    list.sort((a, b) => Number(a.state === 'waiting') - Number(b.state === 'waiting'));
  return out;
}

/** Import dello storico non ancora finiti, come processi. */
export function importProcesses(imports: readonly ClientImportView[]): ClientProcess[] {
  const out: ClientProcess[] = [];
  for (const v of imports) {
    const s = v.import.status;
    if (s !== 'uploading' && s !== 'queued' && s !== 'running') continue;
    out.push({
      id: `import-${v.import.id}`,
      kind: 'import',
      state: s === 'running' ? 'working' : 'waiting',
      who: 'Storico',
      what:
        s === 'uploading'
          ? 'sta caricando i file'
          : s === 'queued'
            ? `in coda${v.waitingForComputerOf ? `, aspetta il computer di ${v.waitingForComputerOf}` : ''}`
            : 'sta leggendo e riassumendo i file',
      color: null,
      since: v.import.startedAt ?? v.import.createdAt,
      href: null,
    });
  }
  return out;
}

/** La guida di stile in preparazione (decisioni 431-438), come processo. */
export function styleProcesses(run: StyleRunView | null | undefined): ClientProcess[] {
  if (!run || !isStyleRunOpen(run.phase)) return [];
  return [
    {
      id: `style-${run.id}`,
      kind: 'style',
      state: run.phase === 'in_coda' ? 'waiting' : 'working',
      who: 'Guida di stile',
      what:
        run.phase === 'in_coda'
          ? `in coda${run.waitingForComputerOf ? `, aspetta il computer di ${run.waitingForComputerOf}` : ''}`
          : run.phase === 'leggo_ghl'
            ? 'sta leggendo il lavoro già fatto su GoHighLevel'
            : run.phase === 'leggo_esempi'
              ? 'sta leggendo gli esempi'
              : 'sta scrivendo la guida',
      color: null,
      since: run.createdAt,
      href: null,
    },
  ];
}

/** "da 40 s", "da 2 min": da quanto dura (mai negativo, orologi diversi). */
export function sinceText(sinceIso: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - new Date(sinceIso).getTime());
  return ms < 10_000 ? 'da pochi secondi' : `da ${duration(Math.round(ms / 10_000) * 10_000)}`;
}

/** Quante run di questa lista la persona può fermare (per «Ferma tutto»). */
export const stoppableCount = (list: readonly ClientProcess[] | undefined): number =>
  (list ?? []).filter((p) => p.kind === 'run' && p.canStop).length;

/** Riga breve per la lista clienti: "Kai al lavoro", "2 processi in corso". */
export function activitySummary(list: readonly ClientProcess[]): string {
  if (list.length === 0) return '';
  const working = list.filter((p) => p.state === 'working');
  if (list.length === 1) {
    const p = list[0] as ClientProcess;
    return p.state === 'working' ? `${p.who} al lavoro` : `${p.who} in coda`;
  }
  if (working.length === 0) return `${list.length} lavori in coda`;
  return `${list.length} processi attivi`;
}
