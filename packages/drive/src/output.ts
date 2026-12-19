import {
  type Actor,
  type AgentOutputWriter,
  type DriveClient,
  type DriveFolderRef,
  type DriveLink,
  outputFileName,
  zonedDay,
} from '@hq/core';
import { DriveError } from './errors.ts';
import { joinLogicalPath, splitLogicalPath } from './names.ts';
import type { DriveStore } from './structure.ts';

/** Cartelle in cui gli output vanno in una sottocartella AAAA-MM (report mensili, briefing, piani editoriali). */
export const MONTHLY_FOLDERS: readonly string[] = [
  '06_Report',
  '06_Report/Briefing',
  '04_Social/Piani editoriali',
];

export function isMonthlyFolder(logicalPath: string): boolean {
  return MONTHLY_FOLDERS.some(
    (f) => f.toLowerCase() === splitLogicalPath(logicalPath).join('/').toLowerCase(),
  );
}

/** Data (e mese) nel fuso del workspace, come "AAAA-MM-GG" e "AAAA-MM". */
function zonedDateParts(date: Date, timeZone: string): { day: string; month: string; asUtcMidnight: Date } {
  const parts = zonedDay(date, timeZone);
  return { day: parts, month: parts.slice(0, 7), asUtcMidnight: new Date(`${parts}T00:00:00Z`) };
}

export interface WriteOutputInput {
  workspaceId: string;
  /** Null = output di workspace (cartella Drive del workspace): non entra nell'indice dei materiali del cliente. */
  clientId: string | null;
  rootFolderId: string;
  agentSlug: string;
  title: string;
  content: string | Uint8Array;
  /** Cartella dichiarata dall'agente (`output.folder`), es. "03_Marketing/Ads Meta". */
  folder: string;
  mimeType?: string;
  /** Estensione senza punto, default `md`. */
  extension?: string;
  /** Forza o esclude la sottocartella AAAA-MM; di default dipende dalla cartella. */
  monthly?: boolean;
  date?: Date;
  timeZone?: string;
  runId?: string | null;
  draftId?: string | null;
  actor?: Actor;
}

export interface WriteOutputResult {
  link: DriveLink;
  folder: DriveFolderRef;
  logicalPath: string;
}

const MIME_BY_EXT: Record<string, string> = {
  md: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
};

/**
 * Scrive l'output di un agente nella sottocartella dichiarata, con nome `AAAA-MM-GG_<agente>_<titolo>`,
 * creando i pezzi mancanti del percorso (compresa la cartella AAAA-MM), e registra il link su Supabase.
 */
export async function writeAgentOutput(
  deps: { drive: DriveClient; store?: Pick<DriveStore, 'upsertDriveFiles'> },
  input: WriteOutputInput,
): Promise<WriteOutputResult> {
  const folderParts = splitLogicalPath(input.folder);
  if (folderParts.length === 0)
    throw new DriveError('invalid_input', "l'agente non dichiara una cartella di output");
  const { month, asUtcMidnight } = zonedDateParts(input.date ?? new Date(), input.timeZone ?? 'Europe/Rome');
  const monthly = input.monthly ?? isMonthlyFolder(input.folder);
  const parts = monthly ? [...folderParts, month] : folderParts;

  let current = await deps.drive.getFolder(input.rootFolderId);
  if (!current) throw new DriveError('not_found', 'cartella del cliente non trovata o non accessibile');
  for (const part of parts) current = (await deps.drive.ensureFolder(current.id, part)).folder;

  const ext = (input.extension ?? 'md').replace(/^\./, '');
  const name = `${outputFileName(asUtcMidnight, input.agentSlug, input.title)}.${ext}`;
  const logicalPath = joinLogicalPath(...parts);
  const link = await deps.drive.upload({
    parentId: current.id,
    name,
    mimeType: input.mimeType ?? MIME_BY_EXT[ext] ?? 'application/octet-stream',
    content: input.content,
    logicalPath,
  });

  if (deps.store && input.clientId) {
    const size =
      typeof input.content === 'string' ? Buffer.byteLength(input.content) : input.content.byteLength;
    await deps.store.upsertDriveFiles([
      {
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        driveFileId: link.fileId,
        name: link.name,
        mimeType: link.mimeType,
        logicalPath,
        url: link.url,
        sizeBytes: size,
        modifiedAt: link.createdAt ?? new Date().toISOString(),
        uploadedByName: input.actor?.type === 'agent' ? input.actor.agentSlug : input.agentSlug,
        runId: input.runId ?? null,
        draftId: input.draftId ?? null,
      },
    ]);
  }
  return { link, folder: current, logicalPath };
}

/**
 * La porta `AgentOutputWriter` del runner sopra `writeAgentOutput`: cartelle mensili `AAAA-MM`, data nel fuso
 * di Roma, nome `AAAA-MM-GG_<agente>_<titolo>`, link registrato nell'indice del cliente.
 */
export function driveOutputWriter(deps: {
  drive: DriveClient;
  store?: Pick<DriveStore, 'upsertDriveFiles'>;
}): AgentOutputWriter {
  return {
    async write(input) {
      const { link } = await writeAgentOutput(deps, {
        workspaceId: input.workspaceId,
        clientId: input.clientId,
        rootFolderId: input.rootFolderId,
        agentSlug: input.agentSlug,
        title: input.title,
        content: input.content,
        folder: input.folder,
        extension: input.extension,
        runId: input.runId,
        draftId: input.draftId ?? null,
        date: input.date,
        timeZone: input.timeZone,
        actor: { type: 'agent', agentSlug: input.agentSlug },
      });
      return link;
    },
  };
}
