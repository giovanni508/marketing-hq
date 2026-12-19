/** Modulo Google Drive: client (reale e simulato), struttura cartelle, indice materiali, output degli agenti. */

export type { DriveClient, DriveFileRef, DriveFolderRef, EnsureTemplateResult } from '@hq/core';
export {
  DEFAULT_FOLDER_TEMPLATE,
  DriveLink,
  FolderTemplate,
  folderTemplatePaths,
  outputFileName,
  parseDriveFolderUrl,
} from '@hq/core';
export {
  type AccessReport,
  applySharingProposal,
  checkMembersAccess,
  type SharingProposal,
  type TeamMemberRef,
} from './access.ts';
export { DriveError, type DriveErrorCode } from './errors.ts';
export { makeEvent } from './events.ts';
export { escapeQueryValue, GoogleDriveClient, type GoogleDriveClientOptions } from './google.ts';
export {
  INDEXED_PATHS,
  type IndexInput,
  type IndexResult,
  indexClientMaterials,
  type NewMaterial,
  summarizeNewMaterials,
} from './indexing.ts';
export { guessMimeType, LocalFsDrive, type LocalFsDriveOptions } from './local-fs.ts';
export { joinLogicalPath, normalizeFolderName, sameFolderName, splitLogicalPath } from './names.ts';
export {
  type ConnectOptions,
  connectGoogleAccount,
  createGoogleDriveClient,
  disconnectGoogleAccount,
  GOOGLE_DRIVE_SCOPES,
  type LoadOptions,
  loadAuthorizedClient,
  type OAuthClientLike,
  type OAuthCredentials,
} from './oauth.ts';
export {
  driveOutputWriter,
  isMonthlyFolder,
  MONTHLY_FOLDERS,
  type WriteOutputInput,
  type WriteOutputResult,
  writeAgentOutput,
} from './output.ts';
export {
  type DriveStore,
  type EnsureStructureInput,
  type EnsureStructureResult,
  ensureClientFolderStructure,
  resolveClientRootFolder,
} from './structure.ts';
export { ensureTemplateWith } from './template.ts';
export {
  assertZipWithinLimit,
  DEFAULT_TEXT_LIMITS,
  defaultExtractors,
  detectTextKind,
  extractText,
  type TextExtractors,
  type TextKind,
  type TextLimits,
} from './text.ts';
export {
  KEYRING_SERVICE,
  type KeyringEntryFactory,
  type KeyringEntryLike,
  KeyringTokenStore,
  MemoryTokenStore,
  type StoredGoogleTokens,
  type TokenStore,
} from './tokens.ts';
export { FOLDER_MIME, type ShareableDriveClient } from './types.ts';
