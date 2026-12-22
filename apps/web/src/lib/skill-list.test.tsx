import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SkillList } from '@/components/skill-list';
import type { SkillsSnapshot } from '@/data/types';
import {
  activeFilterCount,
  buildSkillItems,
  EMPTY_QUERY,
  filterSkills,
  parseSkillQuery,
  type SkillQuery,
  skillAgents,
  skillQueryString,
} from './skill-list';

const inv = (
  deviceId: string,
  skills: NonNullable<SkillsSnapshot['computers'][0]['inventory']>['skills'],
) => ({
  deviceId,
  workspaceId: 'w',
  userId: 'u',
  claudeVersion: '2.1.301',
  skills,
  plugins: [],
  mcpServers: [],
  reportedAt: '2026-12-20T10:00:00.000Z',
});
const snap: SkillsSnapshot = {
  computers: [
    {
      deviceId: 'd1',
      deviceName: 'PC ufficio',
      userId: 'u1',
      userName: 'Giovanni',
      online: true,
      inventory: inv('d1', [
        { name: 'ghl-builder', description: 'Funnel su GHL', origin: 'project', enabled: true, inRuns: true },
        { name: 'pdf', description: 'Leggere PDF', origin: 'user', enabled: true, inRuns: null },
        {
          name: 'frontend-design',
          description: 'Interfacce curate',
          origin: 'plugin',
          plugin: 'fd',
          version: '1.2.0',
          enabled: true,
          inRuns: false,
        },
      ]),
    },
    {
      deviceId: 'd2',
      deviceName: 'Portatile',
      userId: 'u2',
      userName: 'Socio',
      online: false,
      inventory: inv('d2', [
        { name: 'ghl-builder', description: 'Funnel su GHL', origin: 'project', enabled: true, inRuns: null },
        { name: 'pdf', description: 'Leggere PDF', origin: 'user', enabled: false, inRuns: null },
      ]),
    },
    { deviceId: 'd3', deviceName: 'Nuovo', userId: 'u3', userName: 'Ada', online: true, inventory: null },
  ],
  usedBy: { 'ghl-builder': ['Bruno', 'Kai'], pdf: ['Kai'], fantasma: ['Zeno'] },
  missing: [],
};
const q = (p: Partial<SkillQuery>): SkillQuery => ({ ...EMPTY_QUERY, ...p });
const names = (p: Partial<SkillQuery>) => filterSkills(buildSkillItems(snap), q(p)).map((s) => s.name);

describe('elenco skill: righe', () => {
  const items = buildSkillItems(snap);
  it('una riga per skill, ordinata per nome, con dichiarate ma assenti', () => {
    expect(items.map((s) => s.name)).toEqual(
      ['frontend-design', 'ghl-builder', 'fantasma', 'pdf'].sort((a, b) => a.localeCompare(b, 'it')),
    );
  });
  it('origine, plugin, versione e stato per computer', () => {
    const fd = items.find((s) => s.name === 'frontend-design');
    expect(fd).toMatchObject({ origin: 'plugin', plugin: 'fd', version: '1.2.0', status: 'partial' });
    expect(fd?.computers.map((c) => c.state)).toEqual(['active', 'missing', 'unknown']);
  });
  it('il computer senza inventario non conta come "manca"', () => {
    const ghl = items.find((s) => s.name === 'ghl-builder');
    expect(ghl).toMatchObject({ status: 'ok', activeOn: 2, knownOn: 2 });
  });
  it('spenta su un computer = manca qualcosa; dichiarata e assente ovunque = non trovata', () => {
    expect(items.find((s) => s.name === 'pdf')?.status).toBe('partial');
    expect(items.find((s) => s.name === 'fantasma')).toMatchObject({ status: 'nowhere', origin: null });
  });
  it('vista ridotta: una skill non dichiarata non si dà per mancante', () => {
    const hid: SkillsSnapshot = {
      ...snap,
      computers: [
        {
          ...(snap.computers[1] as SkillsSnapshot['computers'][0]),
          hidden: { skills: 4, plugins: 0, mcpServers: 0 },
        },
      ],
      usedBy: { 'ghl-builder': ['Kai'] },
    };
    const it2 = buildSkillItems({ ...hid, usedBy: { 'ghl-builder': ['Kai'], altra: [] } });
    expect(it2.find((s) => s.name === 'altra')?.computers[0]?.state).toBe('unknown');
  });
  it('elenco intero (decisione 430): nessuna skill nascosta, quindi una skill assente manca davvero', () => {
    const full: SkillsSnapshot = {
      ...snap,
      computers: [
        {
          ...(snap.computers[1] as SkillsSnapshot['computers'][0]),
          hidden: { skills: 0, plugins: 2, mcpServers: 1 },
        },
      ],
      usedBy: { 'ghl-builder': ['Kai'], altra: [] },
    };
    expect(buildSkillItems(full).find((s) => s.name === 'altra')?.computers[0]?.state).toBe('missing');
  });
});

describe('elenco skill: filtri e ordine', () => {
  it('ricerca su nome e descrizione, senza badare alle maiuscole', () => {
    expect(names({ q: 'FUNNEL' })).toEqual(['ghl-builder']);
    expect(names({ q: 'pdf' })).toEqual(['pdf']);
  });
  it('origine e agente', () => {
    expect(names({ origine: 'plugin' })).toEqual(['frontend-design']);
    expect(names({ agente: 'Kai' })).toEqual(['ghl-builder', 'pdf']);
  });
  it('stato', () => {
    expect(names({ stato: 'ok' })).toEqual(['ghl-builder']);
    expect(names({ stato: 'partial' })).toEqual(['frontend-design', 'pdf']);
    expect(names({ stato: 'nowhere' })).toEqual(['fantasma']);
  });
  it('computer: disponibili lì; con stato "mancanti" si legge su quel computer', () => {
    expect(names({ pc: 'd2' })).toEqual(['ghl-builder']);
    expect(names({ pc: 'd2', stato: 'partial' })).toEqual(['fantasma', 'frontend-design', 'pdf']);
  });
  it('filtri combinati e nessun risultato', () => {
    expect(names({ agente: 'Kai', stato: 'ok' })).toEqual(['ghl-builder']);
    expect(names({ q: 'zzz' })).toEqual([]);
  });
  it('ordine per più usate', () => {
    expect(names({ ordine: 'usate' })[0]).toBe('ghl-builder');
  });
  it('elenco degli agenti', () => {
    expect(skillAgents(buildSkillItems(snap))).toEqual(['Bruno', 'Kai', 'Zeno']);
  });
});

describe('elenco skill: indirizzo', () => {
  it('scrive solo i filtri attivi e rilegge lo stesso', () => {
    expect(skillQueryString(EMPTY_QUERY)).toBe('');
    const f = q({ q: ' pdf ', agente: 'Kai', stato: 'partial', ordine: 'usate' });
    const s = skillQueryString(f);
    expect(s).toBe('?q=pdf&agente=Kai&stato=partial&ordine=usate');
    expect(parseSkillQuery(new URLSearchParams(s))).toEqual({ ...f, q: 'pdf' });
    expect(activeFilterCount(f)).toBe(3);
  });
  it('ignora valori non validi', () => {
    expect(parseSkillQuery(new URLSearchParams('?origine=x&stato=y&ordine=z'))).toEqual(EMPTY_QUERY);
  });
});

describe('elenco skill: vista', () => {
  const html = (query = EMPTY_QUERY) =>
    renderToStaticMarkup(<SkillList snap={snap} query={query} onQuery={() => {}} />);
  it('conteggio, righe, filtri e bersagli da 44 px', () => {
    const h = html();
    expect(h).toContain('4 di 4 skill');
    expect(h).toContain('ghl-builder');
    expect(h).toContain('Manca su qualche computer');
    expect(h).toContain('Computer o persona');
    expect(h).toContain('min-h-11');
    expect(h).not.toContain('Azzera filtri');
  });
  it('con filtri attivi mostra "N di M" e "Azzera filtri"', () => {
    const h = html(q({ origine: 'plugin' }));
    expect(h).toContain('1 di 4 skill');
    expect(h).toContain('Azzera filtri');
    expect(h).toContain('Filtri (1)');
  });
  it('la ricerca non conta tra i filtri scelti (si vede già nel suo campo), ma si azzera con loro', () => {
    const h = html(q({ q: 'pdf' }));
    expect(h).not.toContain('Filtri (');
    expect(h).toContain('Azzera filtri');
  });
  it('se un computer non ha ancora risposto, «su tutti» si dice solo di quelli che hanno risposto', () => {
    expect(html()).toContain('Su tutti i computer che hanno risposto');
    expect(html()).toContain('su 2 di 2');
    const all: SkillsSnapshot = { ...snap, computers: snap.computers.slice(0, 2) };
    const h = renderToStaticMarkup(<SkillList snap={all} query={EMPTY_QUERY} onQuery={() => {}} />);
    expect(h).toContain('Su tutti i computer');
    expect(h).not.toContain('che hanno risposto');
  });
  it('stato vuoto chiaro', () => {
    const h = html(q({ q: 'zzz' }));
    expect(h).toContain('0 di 4 skill');
    expect(h).toContain('Nessuna skill con questi filtri');
  });
});
