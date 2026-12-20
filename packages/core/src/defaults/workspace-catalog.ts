import { AGENT_CATALOG } from '../catalog/agents.ts';
import type { WorkspaceCatalog } from '../contracts/workspace.ts';
import { DEFAULT_FOLDER_TEMPLATE } from './folder-template.ts';
import { DEFAULT_TAXONOMY } from './taxonomy.ts';

/**
 * Catalogo con cui nasce un workspace nuovo (contratti 1.8, RPC `create_workspace`): righe degli agenti dal catalogo,
 * tassonomia di partenza e template delle cartelle Drive. Stessa fonte del seed (`pnpm db:seed:gen`), così un workspace
 * creato dall'app in produzione è uguale a quelli del seed, senza dati demo.
 */
export function buildWorkspaceCatalog(): WorkspaceCatalog {
  return {
    agents: AGENT_CATALOG.map((a) => ({
      slug: a.slug,
      name: a.name,
      role: a.role,
      color: a.color,
      station: a.station.slug,
      phase1: a.phase1,
    })),
    sectors: DEFAULT_TAXONOMY.flatMap((root) => [
      { slug: root.slug, name: root.name, parentSlug: null },
      ...root.children.map((c) => ({ slug: c.slug, name: c.name, parentSlug: root.slug })),
    ]),
    folderTemplate: DEFAULT_FOLDER_TEMPLATE,
  };
}
