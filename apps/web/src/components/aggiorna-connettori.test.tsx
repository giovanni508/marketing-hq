import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GIVE_UP_TEXT, RefreshConnectorsView } from './aggiorna-connettori';

const NOW = Date.parse('2026-12-21T10:00:00.000Z');
const view = (over: Partial<Parameters<typeof RefreshConnectorsView>[0]> = {}) =>
  renderToStaticMarkup(
    <RefreshConnectorsView
      pending={false}
      busy={false}
      lastCheckedAt={new Date(NOW - 3 * 60_000).toISOString()}
      nowMs={NOW}
      error={null}
      onRefresh={() => {}}
      {...over}
    />,
  );

describe('pulsante «Aggiorna i connettori»', () => {
  it('a riposo: il pulsante attivo e l\u2019ora dell\u2019ultimo controllo', () => {
    const html = view();
    expect(html).toContain('Aggiorna i connettori');
    expect(html).not.toMatch(/<button[^>]*\sdisabled=""/);
    expect(html).toContain('Ultimo controllo: 3 minuti fa');
    expect(html).not.toContain('Controllo in corso');
  });

  it('mentre aspetta: pulsante spento e «Controllo in corso… (circa un minuto)»', () => {
    for (const over of [{ pending: true }, { busy: true }]) {
      const html = view(over);
      expect(html).toMatch(/<button[^>]*\sdisabled=""/);
      expect(html).toContain('Controllo in corso… (circa un minuto)');
      expect(html).not.toContain('Ultimo controllo');
    }
  });

  it('mai controllato, ed errori in chiaro', () => {
    expect(view({ lastCheckedAt: null })).toContain('Non ancora controllato');
    const html = view({ error: GIVE_UP_TEXT });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Il computer non ha ancora risposto');
  });
});
