import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PageRefreshView } from '@/components/aggiorna-pagina';
import {
  AUTO_REFRESH_MS,
  REFRESH_FAILED_TEXT,
  RefreshBus,
  refreshedText,
  shouldAutoRefresh,
} from './aggiorna-pagina';

/** "Aggiorna" della pagina Collega Claude (decisione 439). */
describe('RefreshBus: rilegge tutte le letture della pagina insieme', () => {
  it('lancia ogni lettura iscritta e conta quelle fallite', async () => {
    const bus = new RefreshBus();
    const done: string[] = [];
    bus.add(async () => void done.push('matrice'));
    const offDrive = bus.add(async () => void done.push('drive'));
    bus.add(async () => {
      throw new Error('rete');
    });
    expect(bus.size).toBe(3);
    expect(await bus.refreshAll()).toBe(1);
    expect(done.sort()).toEqual(['drive', 'matrice']);

    offDrive();
    done.length = 0;
    await bus.refreshAll();
    expect(done).toEqual(['matrice']);
  });

  it('senza letture non fa nulla e non fallisce', async () => {
    expect(await new RefreshBus().refreshAll()).toBe(0);
  });
});

describe('aggiornamento automatico', () => {
  const t0 = 1_000_000;
  it('ogni 30 secondi, solo con la scheda in vista e senza una lettura già in corso', () => {
    expect(shouldAutoRefresh({ visible: true, busy: false, lastAtMs: t0, nowMs: t0 + AUTO_REFRESH_MS })).toBe(
      true,
    );
    expect(shouldAutoRefresh({ visible: true, busy: false, lastAtMs: t0, nowMs: t0 + 29_000 })).toBe(false);
    expect(shouldAutoRefresh({ visible: false, busy: false, lastAtMs: t0, nowMs: t0 + 60_000 })).toBe(false);
    expect(shouldAutoRefresh({ visible: true, busy: true, lastAtMs: t0, nowMs: t0 + 60_000 })).toBe(false);
    expect(shouldAutoRefresh({ visible: true, busy: false, lastAtMs: null, nowMs: t0 })).toBe(true);
  });

  it('dice da quanto è aggiornata, in parole', () => {
    expect(refreshedText(t0, t0 + 2_000)).toBe('Aggiornata adesso');
    expect(refreshedText(t0, t0 + 25_000)).toBe('Aggiornata 25 s fa');
    expect(refreshedText(t0, t0 + 3 * 60_000)).toBe('Aggiornata 3 min fa');
    expect(refreshedText(t0, t0 + 2 * 3_600_000)).toMatch(/^Aggiornata alle \d{2}:\d{2}$/);
    expect(refreshedText(null, t0)).toBe('Si aggiorna da sola ogni 30 secondi');
  });
});

describe('pulsante Aggiorna', () => {
  const view = (over: Partial<Parameters<typeof PageRefreshView>[0]> = {}) =>
    renderToStaticMarkup(
      <PageRefreshView
        busy={false}
        failed={false}
        lastAtMs={0}
        nowMs={10_000}
        onRefresh={() => {}}
        {...over}
      />,
    );

  it("mostra il pulsante e quando è stata letta l'ultima volta", () => {
    const html = view();
    expect(html).toContain('Aggiorna');
    expect(html).toContain('aria-label="Aggiorna la pagina"');
    expect(html).toContain('Aggiornata 10 s fa');
    expect(html).not.toContain(REFRESH_FAILED_TEXT);
  });

  it('mentre legge: "Aggiorno…", pulsante occupato', () => {
    const html = view({ busy: true });
    expect(html).toContain('Aggiorno…');
    expect(html).toContain('aria-busy="true"');
  });

  it('se una lettura non riesce lo dice, senza cancellare la pagina', () => {
    expect(view({ failed: true })).toContain(REFRESH_FAILED_TEXT);
  });
});
