import { type Id, type RunEvent, RunEvent as RunEventSchema } from '@hq/core';
import { f, type Gateway } from '@hq/db/supabase';
import { parseRows } from './util.ts';

/** Supabase non restituisce più di 1000 righe per lettura. */
export const EVENTS_PAGE = 1000;

/**
 * Gli ultimi eventi di una run, dal più vecchio al più nuovo. Si parte dal fondo: letti dall'inizio, di una run lunga
 * arriverebbero solo i primi 1000 e chi la guarda la vedrebbe ferma. Oltre una pagina si torna indietro fino a `max`.
 */
export async function latestRunEvents(
  gw: Pick<Gateway, 'select'>,
  ws: Id,
  runId: Id,
  o: { max?: number; kinds?: readonly RunEvent['kind'][] } = {},
): Promise<RunEvent[]> {
  const max = o.max ?? EVENTS_PAGE;
  let events: RunEvent[] = [];
  while (events.length < max) {
    const limit = Math.min(EVENTS_PAGE, max - events.length);
    const oldest = events[0];
    const rows = await gw.select('run_events', {
      where: [
        f.eq('workspace_id', ws),
        f.eq('run_id', runId),
        ...(o.kinds ? [f.in('kind', o.kinds)] : []),
        ...(oldest ? [f.lt('seq', oldest.seq)] : []),
      ],
      order: [{ column: 'seq', desc: true }],
      limit,
    });
    events = [...parseRows(RunEventSchema, rows).reverse(), ...events];
    if (rows.length < limit) break;
  }
  return events;
}
