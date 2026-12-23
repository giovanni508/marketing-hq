import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '../lib/cronologia.ts';
import { HistoryDays } from './cronologia.tsx';

const item = (over: Partial<HistoryItem>): HistoryItem => ({
  id: 'a',
  at: '2026-12-23T10:05:00Z',
  text: 'Giovanni ha approvato la bozza di Kai',
  kind: 'ok',
  clientName: 'Palestra Demo',
  href: '/approvazioni?bozza=a',
  ...over,
});
const html = (items: HistoryItem[], showClient = true) =>
  renderToStaticMarkup(
    <HistoryDays items={items} now={new Date('2026-12-23T12:00:00Z')} showClient={showClient} />,
  );

describe('righe della cronologia', () => {
  it('giorno, ora di Roma, cliente e collegamento', () => {
    const h = html([item({})]);
    expect(h).toContain('Oggi');
    expect(h).toContain('11:05');
    expect(h).toContain('Palestra Demo');
    expect(h).toContain('href="/approvazioni?bozza=a"');
  });
  it('non ripete il cliente se è già scelto o già nella frase; senza meta non è un collegamento', () => {
    expect(html([item({})], false)).not.toContain('Palestra Demo');
    expect(html([item({ text: 'Creato Palestra Demo' })]).match(/Palestra Demo/g)).toHaveLength(1);
    expect(html([item({ href: null })])).not.toContain('<a ');
  });
});
