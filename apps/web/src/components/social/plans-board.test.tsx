import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { demoSocialMonths } from '@/data/fixture-social';
import type { ClientSocialPlans } from '@/data/types';
import { agendaOf, rowOf, sortRows } from '@/lib/piani';
import { weeksOf } from '@/lib/piano-cliente';
import { BoardCalendar, BoardLegend, ClientPlans } from './plans-board';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const PILOTA = '00000000-0000-4000-8000-0000000000c1';
const row = (id: string, name: string): ClientSocialPlans => ({
  client: { id, slug: id, name, website: null },
  social: {
    months: demoSocialMonths(PILOTA),
    accounts: [],
    next: null,
    computerOn: true,
    canLead: true,
    canPublish: true,
    canPrepare: true,
  },
  agentsOn: ['wanda-maximoff', 'kara-danvers'],
  canTurnOn: true,
});
const calendar = (rows: ClientSocialPlans[]) => {
  const mine = agendaOf(rows).filter((e) => e.day.startsWith('2026-12'));
  return renderToStaticMarkup(
    <BoardCalendar
      period="2026-12"
      weeks={weeksOf('2026-12', mine, '2026-12-18')}
      many={rows.length > 1}
      picked={null}
      onPick={() => {}}
      onOpen={() => {}}
    />,
  );
};

describe('il mese grande', () => {
  it('ogni uscita è un pulsante che dice di chi è, cosa esce e quando', () => {
    const h = calendar([row('a', 'Palestra Pilota')]);
    expect(h).toMatch(/aria-label="Palestra Pilota, [^"]+ alle 18:30, [^"]+"/);
    expect(h).toContain('Calendario di dicembre 2026');
    // con un cliente solo si legge il tema, non il suo nome
    expect(h).not.toContain('>PP<');
  });

  it('con più clienti ogni uscita porta il nome, e ciò che non ci sta si conta', () => {
    const h = calendar([
      row('a', 'Palestra Pilota'),
      row('b', 'Il Gelso'),
      row('c', 'Studio Osteo'),
      row('d', 'Orologi'),
    ]);
    // alla stessa ora si leggono in ordine alfabetico: i primi due sono Il Gelso e Orologi
    expect(h).toContain('>IG<');
    expect(h).toContain('>Il Gelso<');
    expect(h).not.toContain('>PP<');
    // quattro uscite lo stesso giorno: due si leggono, due stanno dietro al «+2»
    expect(h).toMatch(/\+2<span class="sr-only"> uscite di /);
  });
});

describe('i clienti a sinistra', () => {
  const rows = [row('a', 'Palestra Pilota'), row('b', 'Il Gelso')];
  const html = (picked: string | null) =>
    renderToStaticMarkup(
      <ClientPlans
        rows={sortRows(rows.map((r) => rowOf(r, '2026-12')))}
        total={24}
        picked={picked}
        onPick={() => {}}
        onConnect={() => {}}
      />,
    );

  it('il primo è «Tutti i clienti», acceso finché non se ne sceglie uno', () => {
    expect(html(null).match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html(null)).toMatch(/^<ul[^>]*><li[^>]*><button[^>]*aria-pressed="true"/);
    expect(html('b')).toMatch(/^<ul[^>]*><li[^>]*><button[^>]*aria-pressed="false"/);
  });

  // il testo per chi ascolta è fuori dal flusso: senza un contenitore fermo allargherebbe la pagina del telefono
  it('la striscia del telefono tiene dentro i testi nascosti', () => {
    expect(html(null)).toMatch(/^<ul class="relative /);
  });

  // decisione 589: un pulsante dentro un altro non si potrebbe premere
  it('sotto ogni cliente c’è il suo Instagram, o un pulsante a parte per collegarlo', () => {
    const h = html(null);
    expect(h.match(/aria-label="Collega Instagram di [^"]+"/g)).toHaveLength(2);
    expect(h).not.toMatch(/<button(?:(?!<\/button>).)*<button/);
    const ig = { service: 'ghl', kind: 'instagram', externalId: 'x', label: 'gelso.prova' };
    const linked = row('b', 'Il Gelso');
    linked.social.accounts = [ig as unknown as ClientSocialPlans['social']['accounts'][number]];
    const one = renderToStaticMarkup(
      <ClientPlans
        rows={[rowOf(linked, '2026-12')]}
        total={1}
        picked={null}
        onPick={() => {}}
        onConnect={() => {}}
      />,
    );
    expect(one).toContain('gelso.prova');
    expect(one).not.toContain('Collega Instagram');
  });

  it('chi aspetta te si vede anche dove resta solo il nome', () => {
    expect(html(null).match(/aspetta te/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('la legenda', () => {
  it('spiega solo i colori che ci sono', () => {
    const h = renderToStaticMarkup(<BoardLegend tones={new Set(['signal', 'ok'] as const)} />);
    expect(h).toContain('tocca a te');
    expect(h).toContain('programmata o uscita');
    expect(h).not.toContain('non riuscita');
  });
});
