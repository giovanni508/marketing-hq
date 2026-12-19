import { z } from 'zod';
import { Id, IsoDateTime } from './common.ts';

/**
 * Percorso logico di una cartella rispetto alla radice del cliente,
 * con "/" come separatore: es. "03_Marketing/Ads Meta".
 */
export const LogicalPath = z
  .string()
  .min(1)
  .refine(
    (p) => !p.startsWith('/') && !p.endsWith('/') && !p.includes('//'),
    'percorso logico senza "/" iniziali, finali o doppi',
  );
export type LogicalPath = z.infer<typeof LogicalPath>;

/** Nodo del template cartelle (ricorsivo). */
export const FolderTemplateNode = z.object({
  name: z.string().min(1).max(120),
  description: z.string().optional(),
  get children() {
    return z.array(FolderTemplateNode).optional();
  },
});
export type FolderTemplateNode = z.infer<typeof FolderTemplateNode>;

/** Template delle sottocartelle create nella cartella Drive di ogni cliente (modificabile per workspace). */
export const FolderTemplate = z.object({
  version: z.number().int().positive(),
  folders: z.array(FolderTemplateNode).min(1),
});
export type FolderTemplate = z.infer<typeof FolderTemplate>;

/** Elenca tutti i percorsi logici di un template, genitori prima dei figli. */
export function folderTemplatePaths(template: FolderTemplate): string[] {
  const out: string[] = [];
  const walk = (nodes: FolderTemplateNode[], prefix: string) => {
    for (const n of nodes) {
      const path = prefix ? `${prefix}/${n.name}` : n.name;
      out.push(path);
      if (n.children) walk(n.children, path);
    }
  };
  walk(template.folders, '');
  return out;
}

/** Collegamento a un file su Drive (output di un agente o materiale del cliente). I file non passano mai da Supabase. */
export const DriveLink = z.object({
  fileId: z.string().min(1),
  name: z.string().min(1),
  url: z.url(),
  mimeType: z.string().min(1),
  logicalPath: LogicalPath,
  createdAt: IsoDateTime.optional(),
});
export type DriveLink = z.infer<typeof DriveLink>;

/** Cartella Drive di un cliente registrata su Supabase (tabella `drive_folders`). */
export const DriveFolder = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  driveFolderId: z.string().min(1),
  /** "" per la radice del cliente. */
  logicalPath: z.string(),
  url: z.url(),
  isRoot: z.boolean(),
  createdAt: IsoDateTime,
});
export type DriveFolder = z.infer<typeof DriveFolder>;

/** Voce dell'indice dei file Drive di un cliente (tabella `drive_files`, sincronizzata ogni ora). */
export const DriveFileEntry = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  driveFileId: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.string(),
  logicalPath: z.string(),
  url: z.url(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  modifiedAt: IsoDateTime,
  /** Nome di chi l'ha caricato, come lo riporta Drive. */
  uploadedByName: z.string().nullable(),
  /** Output di un agente: run e bozza che l'hanno prodotto. */
  runId: Id.nullable(),
  draftId: Id.nullable(),
  /** Non più presente su Drive all'ultima sincronizzazione (assente o null = presente). */
  deletedAt: IsoDateTime.nullable().optional(),
  indexedAt: IsoDateTime,
});
export type DriveFileEntry = z.infer<typeof DriveFileEntry>;

/** Estrae l'id di una cartella da un link Drive (`/folders/<id>` o `?id=<id>`). Restituisce null se il link non è riconosciuto. */
export function parseDriveFolderUrl(url: string): string | null {
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(url) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(url);
  return m?.[1] ?? null;
}

/** Nome standard di un output: `AAAA-MM-GG_<agente>_<titolo>`. */
export function outputFileName(date: Date, agentSlug: string, title: string): string {
  const d = date.toISOString().slice(0, 10);
  const safe = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ');
  return `${d}_${agentSlug}_${safe}`;
}
