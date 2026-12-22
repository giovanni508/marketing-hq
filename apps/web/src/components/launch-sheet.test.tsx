import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { automationsOf } from '@/data/agent-manifests';
import type { AgentDetail, AutomationRow, StartingDraft } from '@/data/types';
import { LaunchForm } from './launch-sheet';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/data/provider', () => ({
  useDataSource: () => ({ now: () => new Date('2026-12-22T10:00:00Z') }),
}));
vi.mock('@/lib/app-context', () => ({ useApp: () => ({ workspaceId: 'w', clientId: 'c' }) }));

const pack: StartingDraft = {
  id: '00000000-0000-4000-8000-0000000000d1',
  title: 'Pacchetto Trimestrale',
  agentSlug: 'tony-stark',
  decidedAt: '2026-12-21T10:00:00Z',
};
const older: StartingDraft = {
  ...pack,
  id: '00000000-0000-4000-8000-0000000000d2',
  title: 'Pacchetto d’autunno',
};

const row = (id: string, startingDrafts?: StartingDraft[]): AutomationRow => {
  const automation = automationsOf(id.split('.')[0] as string).find((a) => a.id === id);
  if (!automation) throw new Error(`manca ${id}`);
  return { automation, enabledForClient: true, lastRun: null, nextRunAt: null, startingDrafts };
};
const form = (...automations: AutomationRow[]) =>
  renderToStaticMarkup(
    <LaunchForm
      d={
        {
          station: {
            entry: { slug: 'tony-stark', name: 'Tony Stark', color: '#f60', hero: { name: 'Kai' } },
          },
          automations,
        } as unknown as AgentDetail
      }
      onClose={vi.fn()}
    />,
  );

describe('foglio «Lancia»: da cosa parte il lavoro', () => {
  it('propone le consegne approvate, con la più recente già scelta, o nessuna', () => {
    const html = form(row('tony-stark.creativita-statiche', [pack, older]));
    expect(html).toContain('Parte da');
    expect(html).toMatch(new RegExp(`<option value="${pack.id}" selected="">Pacchetto Trimestrale \\(Kai`));
    expect(html).toContain(`<option value="${older.id}">`);
    expect(html).toContain('Nessuna: lo spiego qui sotto');
  });

  it('per ciò che segue un ok la bozza ci vuole: «Nessuna» non c’è', () => {
    const html = form(row('tony-stark.caricamento-campagna-pausa', [pack]));
    expect(html).toContain('Pacchetto Trimestrale');
    expect(html).not.toContain('Nessuna: lo spiego');
  });

  it('se non c’è ancora niente di approvato lo dice, invece di un menu vuoto', () => {
    const html = form(row('tony-stark.caricamento-campagna-pausa', []));
    expect(html).toContain('non c’è ancora una consegna approvata da cui partire');
    expect(html).toContain('di Kai');
    expect(html).not.toContain('Parte da<');
  });

  it('i lavori che non partono da una bozza non ne parlano', () => {
    const html = form(row('tony-stark.pacchetto-annunci'));
    expect(html).not.toContain('Parte da');
    expect(html).not.toContain('da cui partire');
  });

  it('dice quali possono partire da soli, senza promettere avvisi che HQ non riceve', () => {
    const own = form(row('tony-stark.caricamento-campagna-pausa', [pack]));
    expect(own).toContain('Parte da solo quando approvi la bozza che lo precede');
    const never = form(row('tony-stark.refresh-creativita'));
    expect(never).toContain('Lancia Kai');
    expect(never).not.toMatch(/partire da solo|Parte da solo/);
  });
});
