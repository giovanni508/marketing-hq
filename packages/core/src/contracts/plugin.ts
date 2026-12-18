import { z } from 'zod';
import { ActionLevel, MemberRole, Slug } from './common.ts';

/** Manifest `plugins/<id>/plugin.json`: schermate, azioni, report o job aggiuntivi. */
export const PluginManifest = z.object({
  contractsVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  id: Slug,
  name: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  description: z.string().default(''),
  kinds: z.array(z.enum(['screen', 'action', 'report', 'job'])).min(1),
  /** Modulo d'ingresso relativo alla cartella del plugin. */
  entry: z.string().min(1),
  menu: z
    .object({ label: z.string().min(1), path: z.string().startsWith('/'), icon: z.string().optional() })
    .optional(),
  permissions: z.object({
    /** Ruoli che vedono/usano il plugin. */
    roles: z.array(MemberRole).min(1),
    /** Livelli massimi delle azioni che può proporre. */
    levels: z.array(ActionLevel).default(['read']),
  }),
  requires: z.object({ mcp: z.array(z.string()).default([]) }).default({ mcp: [] }),
});
export type PluginManifest = z.infer<typeof PluginManifest>;
