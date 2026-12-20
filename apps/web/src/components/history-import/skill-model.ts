import type { InventorySkill } from '@hq/core/browser';
import type { SkillComputerView, SkillsSnapshot } from '@/data/types';

/** Calcoli della pagina Skill (funzioni pure, solo metadati: mai contenuti delle skill). */

export const ORIGIN_LABEL: Record<InventorySkill['origin'], string> = {
  project: 'Progetto HQ Lab',
  user: 'Tua (utente)',
  plugin: 'Plugin',
};

export const MCP_STATUS_LABEL = {
  connected: 'collegato',
  needs_auth: 'da autorizzare',
  failed: 'non funziona',
  unknown: 'sconosciuto',
} as const;

export interface SkillRow {
  name: string;
  description: string | null;
  origin: InventorySkill['origin'];
  usedBy: string[];
  /** Per computer: assente (null), presente e spenta, presente e attiva (con `inRuns`). */
  perComputer: Record<string, { enabled: boolean; inRuns: boolean | null } | null>;
}

export interface SkillFilters {
  origin: InventorySkill['origin'] | '';
  agent: string;
  text: string;
}

/** Tabella skill × computer, con "usata da" dai manifest; le skill dichiarate da un agente ma assenti ovunque ci sono comunque. */
export function skillRows(snap: SkillsSnapshot, f: SkillFilters): SkillRow[] {
  const rows = new Map<string, SkillRow>();
  for (const c of snap.computers)
    for (const s of c.inventory?.skills ?? []) {
      const row = rows.get(s.name) ?? {
        name: s.name,
        description: s.description,
        origin: s.origin,
        usedBy: snap.usedBy[s.name] ?? [],
        perComputer: {},
      };
      row.perComputer[c.deviceId] = { enabled: s.enabled, inRuns: s.inRuns };
      rows.set(s.name, row);
    }
  for (const [name, agents] of Object.entries(snap.usedBy))
    if (!rows.has(name))
      rows.set(name, { name, description: null, origin: 'project', usedBy: agents, perComputer: {} });
  const t = f.text.trim().toLowerCase();
  return [...rows.values()]
    .filter(
      (r) =>
        (!f.origin || r.origin === f.origin) &&
        (!f.agent || r.usedBy.includes(f.agent)) &&
        (!t || `${r.name} ${r.description ?? ''}`.toLowerCase().includes(t)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Testo per lo stato di una skill su un computer (mai "disponibile agli agenti" se non è stato verificato). */
export function cellText(c: SkillRow['perComputer'][string]): string {
  if (!c) return 'manca';
  if (!c.enabled) return 'presente, spenta';
  if (c.inRuns === true) return 'attiva · vista nelle run';
  if (c.inRuns === false) return 'attiva · non negli agenti';
  return 'attiva · negli agenti non verificato';
}

export const agentsOf = (snap: SkillsSnapshot): string[] =>
  [...new Set(Object.values(snap.usedBy).flat())].sort();

export const onlineCount = (cs: SkillComputerView[]): number => cs.filter((c) => c.online).length;
