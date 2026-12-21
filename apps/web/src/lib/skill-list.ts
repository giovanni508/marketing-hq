import type { InventorySkill } from '@hq/core/browser';
import type { SkillsSnapshot } from '@/data/types';

/**
 * Elenco preciso delle skill (pagina Skill): una riga per skill, con dove c'è, chi la usa e lo stato.
 * Funzioni pure, solo metadati dell'inventario: mai contenuti delle skill.
 */

export type SkillOriginKey = InventorySkill['origin'];

/** Stato di una skill su un computer. `unknown` = non si può dire (inventario non riportato o vista ridotta). */
export type SkillPresence = 'active' | 'off' | 'missing' | 'unknown';

export interface SkillComputerState {
  deviceId: string;
  deviceName: string;
  userName: string;
  state: SkillPresence;
  /** Vista nelle run di HQ: `true` sì, `false` no, `null` non verificato. */
  inRuns: boolean | null;
}

/** `ok` = attiva su tutti i computer noti; `partial` = manca o è spenta su qualcuno; `nowhere` = su nessuno. */
export type SkillStatus = 'ok' | 'partial' | 'nowhere';

export interface SkillItem {
  name: string;
  description: string | null;
  /** `null` = dichiarata da un agente ma non trovata in nessun inventario. */
  origin: SkillOriginKey | null;
  plugin: string | null;
  version: string | null;
  usedBy: string[];
  computers: SkillComputerState[];
  status: SkillStatus;
  /** Quanti computer con inventario noto hanno la skill attiva, e su quanti si può dire. */
  activeOn: number;
  knownOn: number;
}

export const ORIGIN_TEXT: Record<SkillOriginKey, string> = {
  project: 'Di progetto',
  user: 'Tua (utente)',
  plugin: 'Di un plugin',
};
export const NO_ORIGIN_TEXT = 'Origine sconosciuta';

export const STATUS_TEXT: Record<SkillStatus, string> = {
  ok: 'Disponibile',
  partial: 'Manca su qualche computer',
  nowhere: 'Non trovata',
};

export const PRESENCE_TEXT: Record<SkillPresence, string> = {
  active: 'attiva',
  off: 'presente ma spenta',
  missing: 'manca',
  unknown: 'non si sa',
};

export function originText(o: SkillOriginKey | null, plugin?: string | null): string {
  if (!o) return NO_ORIGIN_TEXT;
  return o === 'plugin' && plugin ? `Plugin ${plugin}` : ORIGIN_TEXT[o];
}

export function buildSkillItems(snap: SkillsSnapshot): SkillItem[] {
  const names = new Set<string>(Object.keys(snap.usedBy));
  for (const c of snap.computers) for (const s of c.inventory?.skills ?? []) names.add(s.name);
  const items: SkillItem[] = [];
  for (const name of names) {
    let description: string | null = null;
    let origin: SkillOriginKey | null = null;
    let plugin: string | null = null;
    let version: string | null = null;
    const usedBy = snap.usedBy[name] ?? [];
    const computers: SkillComputerState[] = snap.computers.map((c) => {
      const base = { deviceId: c.deviceId, deviceName: c.deviceName, userName: c.userName };
      if (!c.inventory) return { ...base, state: 'unknown', inRuns: null };
      const s = c.inventory.skills.find((x) => x.name === name);
      if (!s) {
        // Vista ridotta con skill nascoste (app su un database senza la migrazione della decisione 430): del computer
        // si vedono solo le skill degli agenti, il resto non si può dire. Con l'elenco intero, assente = manca.
        const state = c.hidden && c.hidden.skills > 0 && usedBy.length === 0 ? 'unknown' : 'missing';
        return { ...base, state, inRuns: null };
      }
      description ??= s.description;
      origin ??= s.origin;
      plugin ??= s.plugin ?? null;
      version ??= s.version ?? null;
      return { ...base, state: s.enabled ? 'active' : 'off', inRuns: s.inRuns };
    });
    const known = computers.filter((c) => c.state !== 'unknown');
    const activeOn = known.filter((c) => c.state === 'active').length;
    const status: SkillStatus =
      known.length === 0 || activeOn === 0 ? 'nowhere' : activeOn === known.length ? 'ok' : 'partial';
    items.push({
      name,
      description,
      origin,
      plugin,
      version,
      usedBy,
      computers,
      status,
      activeOn,
      knownOn: known.length,
    });
  }
  return items.sort(byName);
}

// ---- Filtri, ordinamento, indirizzo ----

export type SkillSort = 'nome' | 'usate';
export type SkillStatusFilter = '' | SkillStatus;

export interface SkillQuery {
  q: string;
  origine: '' | SkillOriginKey;
  agente: string;
  /** Id del computer: con questo filtro "stato" si legge su quel computer. */
  pc: string;
  stato: SkillStatusFilter;
  ordine: SkillSort;
}

export const EMPTY_QUERY: SkillQuery = { q: '', origine: '', agente: '', pc: '', stato: '', ordine: 'nome' };

const ORIGINS: readonly string[] = ['project', 'user', 'plugin'];
const STATUSES: readonly string[] = ['ok', 'partial', 'nowhere'];

/** Legge i filtri da un indirizzo (`?q=…&agente=…`), ignorando i valori non validi. */
export function parseSkillQuery(p: { get(k: string): string | null }): SkillQuery {
  const origine = p.get('origine') ?? '';
  const stato = p.get('stato') ?? '';
  return {
    q: p.get('q') ?? '',
    origine: ORIGINS.includes(origine) ? (origine as SkillOriginKey) : '',
    agente: p.get('agente') ?? '',
    pc: p.get('pc') ?? '',
    stato: STATUSES.includes(stato) ? (stato as SkillStatus) : '',
    ordine: p.get('ordine') === 'usate' ? 'usate' : 'nome',
  };
}

/** Parte `?…` dell'indirizzo con i soli filtri attivi (vuota se non ce n'è). */
export function skillQueryString(f: SkillQuery): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.origine) p.set('origine', f.origine);
  if (f.agente) p.set('agente', f.agente);
  if (f.pc) p.set('pc', f.pc);
  if (f.stato) p.set('stato', f.stato);
  if (f.ordine !== 'nome') p.set('ordine', f.ordine);
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Quanti filtri (ordinamento escluso) sono attivi. */
export function activeFilterCount(f: SkillQuery): number {
  return [f.q.trim(), f.origine, f.agente, f.pc, f.stato].filter(Boolean).length;
}

const byName = (a: SkillItem, b: SkillItem) => a.name.localeCompare(b.name, 'it');

export function filterSkills(items: SkillItem[], f: SkillQuery): SkillItem[] {
  const t = f.q.trim().toLowerCase();
  const out = items.filter((s) => {
    if (t && !`${s.name} ${s.description ?? ''}`.toLowerCase().includes(t)) return false;
    if (f.origine && s.origin !== f.origine) return false;
    if (f.agente && !s.usedBy.includes(f.agente)) return false;
    const here = f.pc ? s.computers.find((c) => c.deviceId === f.pc) : null;
    if (f.pc && f.stato === '') return here?.state === 'active';
    if (f.pc) {
      // Stato letto su quel computer.
      if (f.stato === 'ok') return here?.state === 'active';
      if (f.stato === 'partial') return here?.state === 'missing' || here?.state === 'off';
      return here?.state !== 'active';
    }
    return !f.stato || s.status === f.stato;
  });
  return out.sort(
    f.ordine === 'usate' ? (a, b) => b.usedBy.length - a.usedBy.length || byName(a, b) : byName,
  );
}

export const skillAgents = (items: SkillItem[]): string[] =>
  [...new Set(items.flatMap((s) => s.usedBy))].sort((a, b) => a.localeCompare(b, 'it'));

/** "N di M skill". */
export function countText(shown: number, total: number): string {
  return `${shown} di ${total} skill`;
}
