import { z } from 'zod';
import { Id, Slug } from './common.ts';

/** Nodo della tassonomia dei settori (albero a due livelli, estendibile dalla UI). */
export const SectorNode = z.object({
  id: Id,
  workspaceId: Id,
  slug: Slug,
  name: z.string().min(1),
  parentId: Id.nullable(),
  description: z.string().nullable(),
});
export type SectorNode = z.infer<typeof SectorNode>;

/** Definizione di un settore senza id, usata per il seed e per i playbook. */
export const SectorDefinition = z.object({
  slug: Slug,
  name: z.string().min(1),
  description: z.string().optional(),
  children: z
    .array(z.object({ slug: Slug, name: z.string().min(1), description: z.string().optional() }))
    .default([]),
});
export type SectorDefinition = z.infer<typeof SectorDefinition>;

export type SectorTree = SectorNode & { children: SectorTree[] };

/** Costruisce l'albero a partire dai nodi piatti (ordine alfabetico per nome). */
export function buildSectorTree(nodes: SectorNode[]): SectorTree[] {
  const byId = new Map<string, SectorTree>();
  for (const n of nodes) byId.set(n.id, { ...n, children: [] });
  const roots: SectorTree[] = [];
  for (const n of byId.values()) {
    const parent = n.parentId ? byId.get(n.parentId) : undefined;
    if (parent) parent.children.push(n);
    else roots.push(n);
  }
  const sort = (list: SectorTree[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name, 'it'));
    for (const n of list) sort(n.children);
  };
  sort(roots);
  return roots;
}
