import type { ActivityEvent } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
  byDay,
  HISTORY_PAGE,
  type HistoryCursor,
  type HistoryItem,
  historyHref,
  historyKind,
  readHistory,
} from './cronologia.ts';

const row = (n: number, over: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  workspaceId: '00000000-0000-4000-8000-0000000000aa',
  clientId: null,
  actor: { type: 'system' },
  type: 'draft.created',
  summary: `Riga ${n}`,
  subject: null,
  payload: {},
  createdAt: new Date(Date.UTC(2026, 11, 23, 12) - n * 60_000).toISOString(),
  ...over,
});
const reader = (rows: ActivityEvent[]) => {
  const calls: (string | null)[] = [];
  return {
    calls,
    read: async (upTo: string | null, limit: number) => {
      calls.push(upTo);
      return rows.filter((r) => !upTo || r.createdAt <= upTo).slice(0, limit);
    },
    client: () => null,
  };
};
const readAll = async (rows: ActivityEvent[]): Promise<string[]> => {
  const out: string[] = [];
  let before: HistoryCursor | null = null;
  for (let i = 0; i < 50; i++) {
    const p = await readHistory({ ...reader(rows), before });
    out.push(...p.items.map((x) => x.text));
    if (!p.next) return out;
    before = p.next;
  }
  throw new Error('non finisce mai');
};

describe('cronologia, pagine', () => {
  it('sfoglia tutto senza saltare e senza ripetere, anche righe dello stesso istante', async () => {
    const same = row(40).createdAt;
    const rows = Array.from({ length: 95 }, (_, n) =>
      row(n, n >= 25 && n <= 45 ? { createdAt: same } : {}),
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const seen = await readAll(rows);
    expect(seen).toHaveLength(95);
    expect(new Set(seen).size).toBe(95);
  });

  it('partenze e interruttori non si vedono; se ci sono solo quelli si ferma e lascia andare avanti', async () => {
    const rows = [
      row(0, { type: 'run.started' }),
      row(1),
      row(2, { type: 'client_agent.toggled' }),
      row(3, { type: 'settings.updated' }),
    ];
    expect(await readAll(rows)).toEqual(['Riga 1']);
    const noise = Array.from({ length: 900 }, (_, n) => row(n, { type: 'client_agent.toggled' }));
    const r = reader(noise);
    const p = await readHistory(r);
    expect(p.items).toEqual([]);
    expect(p.next).not.toBeNull();
    expect(r.calls.length).toBeLessThanOrEqual(4);
  });

  it('due computer che raccontano la stessa cosa fanno una riga sola', async () => {
    const rows = [
      row(0, { summary: 'Post uscito' }),
      row(1, { summary: 'Post uscito' }),
      row(9, { summary: 'Post uscito' }),
    ];
    expect(await readAll(rows)).toEqual(['Post uscito', 'Post uscito']);
  });

  it('una pagina piena dice da dove continuare', async () => {
    const p = await readHistory(reader(Array.from({ length: 40 }, (_, n) => row(n))));
    expect(p.items).toHaveLength(HISTORY_PAGE);
    expect(p.next?.id).toBe(p.items.at(-1)?.id);
  });
});

describe('cronologia, righe', () => {
  it('ogni riga porta dove serve; una bozza eliminata non porta a niente di rotto', () => {
    const draft = { type: 'draft', id: 'd1' };
    expect(historyHref({ type: 'draft.approved', subject: draft }, 'palestra')).toBe(
      '/approvazioni?bozza=d1',
    );
    expect(historyHref({ type: 'draft.deleted', subject: draft }, 'palestra')).toBe('/clienti/palestra');
    expect(historyHref({ type: 'draft.deleted', subject: draft }, null)).toBeNull();
    expect(historyHref({ type: 'run.cancelled', subject: { type: 'run', id: 'r1' } }, null)).toBe('/live/r1');
  });

  it('il segno dice com’è andata', () => {
    const k = (type: string, summary = 'x') => historyKind({ type, summary });
    expect(k('draft.approved')).toBe('ok');
    expect(k('draft.executed')).toBe('fatto');
    expect(k('draft.executed', 'Azione non riuscita: Post')).toBe('errore');
    expect(k('social.published')).toBe('uscito');
    expect(k('social.publish_failed')).toBe('errore');
    expect(k('draft.rejected')).toBe('no');
    expect(k('drive.materials_added')).toBe('file');
    expect(k('client.created')).toBe('cliente');
    expect(k('member.joined')).toBe('altro');
  });

  it('divide per giorno nel fuso di Roma', () => {
    const at = (iso: string, id = iso): HistoryItem => ({
      id,
      at: iso,
      text: id,
      kind: 'fatto',
      clientName: null,
      href: null,
    });
    // le 23:30 UTC del 22 a Roma sono già il 23
    const days = byDay(
      [
        at('2026-12-23T10:00:00Z'),
        at('2026-12-22T23:30:00Z'),
        at('2026-12-22T10:00:00Z'),
        at('2026-12-21T10:00:00Z'),
      ],
      new Date('2026-12-23T11:00:00Z'),
    );
    expect(days.map((d) => [d.label, d.items.length])).toEqual([
      ['Oggi', 2],
      ['Ieri', 1],
      ['Lunedì 21 dicembre', 1],
    ]);
  });
});
