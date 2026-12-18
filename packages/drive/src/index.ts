/** Modulo Google Drive. Per ora: template e utilità dai contratti; il client lo implementa il backend. */

export type { DriveClient, DriveFileRef, DriveFolderRef, EnsureTemplateResult } from '@hq/core';
export {
  DEFAULT_FOLDER_TEMPLATE,
  DriveLink,
  FolderTemplate,
  folderTemplatePaths,
  outputFileName,
  parseDriveFolderUrl,
} from '@hq/core';
