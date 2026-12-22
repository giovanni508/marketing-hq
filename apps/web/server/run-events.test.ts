import type { RunEvent } from '@hq/core';
import type { Row, SelectOptions } from '@hq/db/supabase';
import { describe, expect, it } from 'vitest';
import { latestRunEvents } from './run-events.ts';

const WS = '00000000-0000-4000-8000-000000000001';
const RUN = '00000000-0000-4000-8000-000000000002';

/** Una tabella che si comporta come Supabase: mai più di 1000 righe per lettura. */
function table(count: number) {
  const reads: SelectOptions[] = [];
  const kinds: RunEvent['kind'][] = ['phase', 'text', 'tool_use'];
  const rows: Row[] = Array.from({ length: count }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    workspace_id: WS,
    run_id: RUN,
    seq: i + 1,
    kind: kinds[i % 3],
    message: `evento ${i + 1}`,
    data: null,
    created_at: '2026-12-22T10:00:00.000Z',
  }));
  const select = async (_table: string, o: SelectOptions = {}) => {
    reads.push(o);
    let out = rows.filter((r) =>
      (o.where ?? []).every((w) => {
        if (w.op === 'in') return (w.value as unknown[]).includes(r[w.column]);
        return w.op === 'lt' ? Number(r[w.column]) < Number(w.value) : r[w.column] === w.value;
      }),
    );
    if (o.order?.[0]?.desc) out = out.reverse();
    return out.slice(0, Math.min(o.limit ?? 1000, 1000));
  };
  return { gw: { select }, reads };
}

describe('gli ultimi eventi di una run', () => {
  it('di una run lunga si leggono tutti, in ordine, una pagina alla volta', async () => {
    const { gw, reads } = table(2300);
    const events = await latestRunEvents(gw, WS, RUN, { max: 5000 });
    expect(events.map((e) => e.seq)).toEqual(Array.from({ length: 2300 }, (_, i) => i + 1));
    expect(reads).toHaveLength(3);
  });

  it('con un tetto restano gli ultimi, non i primi', async () => {
    const { gw, reads } = table(2300);
    const events = await latestRunEvents(gw, WS, RUN);
    expect([events.length, events[0]?.seq, events.at(-1)?.seq]).toEqual([1000, 1301, 2300]);
    expect(reads).toHaveLength(1);
    expect((await latestRunEvents(gw, WS, RUN, { max: 1500 })).map((e) => e.seq)[0]).toBe(801);
  });

  it('solo i tipi che servono; una run corta è una lettura sola; una vuota non dà errore', async () => {
    const short = table(6);
    const texts = await latestRunEvents(short.gw, WS, RUN, { kinds: ['text'] });
    expect(texts.map((e) => e.seq)).toEqual([2, 5]);
    expect(short.reads).toHaveLength(1);
    expect(await latestRunEvents(table(0).gw, WS, RUN)).toEqual([]);
  });
});
