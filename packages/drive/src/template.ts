import type {
  DriveClient,
  DriveFolderRef,
  EnsureTemplateResult,
  FolderTemplate,
  FolderTemplateNode,
} from '@hq/core';
import { DriveError } from './errors.ts';

/**
 * Crea le sottocartelle mancanti del template senza toccare né duplicare quelle esistenti.
 * Idempotente: si appoggia a `ensureFolder` del client (che confronta i nomi in modo robusto).
 */
export async function ensureTemplateWith(
  drive: Pick<DriveClient, 'getFolder' | 'ensureFolder'>,
  rootFolderId: string,
  template: FolderTemplate,
): Promise<EnsureTemplateResult> {
  const root = await drive.getFolder(rootFolderId);
  if (!root)
    throw new DriveError('not_found', `cartella radice ${rootFolderId} non trovata o non accessibile`);
  const result: EnsureTemplateResult = { created: [], existing: [] };
  const walk = async (nodes: FolderTemplateNode[], parent: DriveFolderRef, prefix: string) => {
    for (const node of nodes) {
      const logicalPath = prefix ? `${prefix}/${node.name}` : node.name;
      const { folder, created } = await drive.ensureFolder(parent.id, node.name);
      (created ? result.created : result.existing).push({ logicalPath, folder });
      if (node.children?.length) await walk(node.children, folder, logicalPath);
    }
  };
  await walk(template.folders, root, '');
  return result;
}
