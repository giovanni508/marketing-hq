import type { FolderTemplateNode } from '@hq/core/browser';

/** Lunghezza massima del nome di una cartella (la stessa del contratto `FolderTemplateNode`). */
export const FOLDER_NAME_MAX = 120;

/** Cambia la cartella al percorso dato; se `fn` risponde null la toglie, con tutto ciò che contiene. */
export function updateFolder(
  nodes: FolderTemplateNode[],
  path: number[],
  fn: (n: FolderTemplateNode) => FolderTemplateNode | null,
): FolderTemplateNode[] {
  const [i, ...rest] = path;
  if (i == null) return nodes;
  return nodes.flatMap((n, idx) => {
    if (idx !== i) return [n];
    if (rest.length === 0) {
      const r = fn(n);
      return r ? [r] : [];
    }
    return [{ ...n, children: updateFolder(n.children ?? [], rest, fn) }];
  });
}

/** Il percorso della prima cartella senza nome, a qualunque livello; null se hanno tutte un nome. */
export function firstUnnamed(nodes: FolderTemplateNode[], at: number[] = []): number[] | null {
  for (const [i, n] of nodes.entries()) {
    if (!n.name.trim()) return [...at, i];
    const inside = n.children ? firstUnnamed(n.children, [...at, i]) : null;
    if (inside) return inside;
  }
  return null;
}
