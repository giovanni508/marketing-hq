/**
 * Id deterministici: seed SQL, fixture e test usano gli stessi valori,
 * così i dati finti del frontend coincidono con il DB locale.
 */

/** UUID v4 "formale" derivato da una chiave (FNV-1a a 4 semi). Non crittografico: solo per seed e fixture. */
export function stableId(key: string): string {
  const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  const parts = seeds.map((seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < key.length; i++) {
      h = (h ^ key.charCodeAt(i)) >>> 0;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    h = (h ^ (h >>> 15)) >>> 0;
    h = Math.imul(h, 0x2c1b3c6d) >>> 0;
    h = (h ^ (h >>> 12)) >>> 0;
    return h.toString(16).padStart(8, '0');
  });
  const hex = parts.join('');
  const variant = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Workspace di partenza. */
export const WORKSPACE_IDS = {
  giovanni: '00000000-0000-4000-8000-000000000001',
  salesProcess: '00000000-0000-4000-8000-000000000002',
} as const;

/** Utenti finti (solo seed demo e test; le persone vere arrivano da Supabase Auth). */
export const DEMO_USER_IDS = {
  giovanni: '00000000-0000-4000-8000-0000000000a1',
  socio: '00000000-0000-4000-8000-0000000000a2',
  operatore: '00000000-0000-4000-8000-0000000000a3',
  ospite: '00000000-0000-4000-8000-0000000000a4',
} as const;

/** Cliente pilota finto. */
export const PILOT_CLIENT_ID = '00000000-0000-4000-8000-0000000000c1';

export function sectorId(workspaceId: string, slug: string): string {
  return stableId(`sector:${workspaceId}:${slug}`);
}
