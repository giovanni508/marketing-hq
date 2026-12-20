import { z } from 'zod';
import { Id, IsoDateTime } from './common.ts';

/**
 * Inventario di Claude Code di un computer (contratti 1.8, sezione "Skill", docs/IMPORT-E-CONNETTORI.md §4, migrazione
 * 20261220000700). Solo nomi, descrizioni brevi, origine, versioni e stati: mai contenuti delle skill, segreti, token,
 * percorsi completi o email. Il runner ripulisce con `sanitizeInventoryText`; il DB rifiuta per forma percorsi ed email.
 */
/** Percorsi (C:\…, /Users/…, /home/…, ~/…) ed email: non entrano mai nell'inventario. */
export const INVENTORY_FORBIDDEN =
  /([a-z]:\\|\/users\/|\/home\/|~\/|\\users\\|[^\s"@]+@[a-z0-9-]+\.[a-z]{2,})/i;

const ShortText = z
  .string()
  .max(200)
  .refine((s) => !INVENTORY_FORBIDDEN.test(s), 'niente percorsi, email o segreti');

export const SkillOrigin = z.enum([
  /** Del repository HQ Lab (`.claude/skills/<nome>`, es. `ghl-builder`). */
  'project',
  /** Della persona (`~/.claude/skills`). */
  'user',
  /** Di un plugin di Claude Code. */
  'plugin',
]);
export type SkillOrigin = z.infer<typeof SkillOrigin>;

export const InventorySkill = z.object({
  name: z.string().min(1).max(120),
  description: ShortText.nullable(),
  origin: SkillOrigin,
  /** Plugin di provenienza (solo il nome, senza marketplace) se `origin = plugin`. */
  plugin: z.string().max(120).nullable().optional(),
  version: z.string().max(40).nullable().optional(),
  /** Installata e accesa per Claude Code su questo computer. */
  enabled: z.boolean(),
  /**
   * Vista nell'evento `init` dell'ultima run di HQ su questo computer: `true` = gli agenti la hanno davvero; `false` =
   * no (es. skill dei plugin, spenti nelle run dalla decisione 68); `null` = non ancora verificato.
   */
  inRuns: z.boolean().nullable(),
});
export type InventorySkill = z.infer<typeof InventorySkill>;

export const InventoryPlugin = z.object({
  name: z.string().min(1).max(120),
  marketplace: z.string().max(120).nullable().optional(),
  version: z.string().max(40).nullable().optional(),
  enabled: z.boolean(),
});
export type InventoryPlugin = z.infer<typeof InventoryPlugin>;

export const InventoryMcpServer = z.object({
  /** Nome come in `claude mcp list` (es. `claude.ai Dropbox`), senza URL né comandi. */
  name: z.string().min(1).max(120),
  /** Connettore di HQ a cui corrisponde (normalizzazione di `@hq/connectors`), se noto. */
  connectorId: z.string().max(64).nullable(),
  status: z.enum(['connected', 'needs_auth', 'failed', 'unknown']),
});
export type InventoryMcpServer = z.infer<typeof InventoryMcpServer>;

export const DeviceInventory = z.object({
  deviceId: Id,
  workspaceId: Id,
  userId: Id,
  claudeVersion: z.string().nullable(),
  skills: z.array(InventorySkill).max(1000),
  plugins: z.array(InventoryPlugin).max(300),
  mcpServers: z.array(InventoryMcpServer).max(200),
  reportedAt: IsoDateTime,
});
export type DeviceInventory = z.infer<typeof DeviceInventory>;

/** Ogni quanto il runner riporta l'inventario (e subito all'avvio): non serve più spesso. */
export const INVENTORY_REPORT_MINUTES = 30;

/** Ripulisce un testo breve per l'inventario: tolti percorsi ed email, spazi compressi, al massimo 200 caratteri. */
export function sanitizeInventoryText(input: string | null | undefined): string | null {
  if (!input) return null;
  const out = input
    .replace(/[a-z]:\\[^\s]*/gi, '…')
    .replace(/(~|\/users|\/home)\/[^\s]*/gi, '…')
    .replace(/\\users\\[^\s]*/gi, '…')
    .replace(/[^\s"@]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}/gi, '…')
    .replace(/\s+/g, ' ')
    .trim();
  if (!out) return null;
  return out.length > 200 ? `${out.slice(0, 199)}…` : out;
}
