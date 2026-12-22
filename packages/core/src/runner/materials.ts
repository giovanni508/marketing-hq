import type { DriveFileEntry } from '../contracts/drive.ts';

/** Documenti di cui una run legge il testo, e altri file (foto, video, grafica) di cui dà solo nome e link. */
export const MATERIALS_READ = 8;
export const MATERIALS_LISTED = 12;
/** Fino a qui i documenti entrano nella run con il loro testo; oltre, li riassume prima il modello leggero. */
export const MATERIALS_FULL_CHARS = 24_000;
/** Quanto si legge di ogni documento, nella run o nel riassunto: un listino tagliato a metà dà prezzi sbagliati. */
export const MATERIAL_CHARS = 12_000;

const DOCUMENT_EXT = /\.(txt|md|markdown|csv|json|html?|xml|srt|vtt|pdf|docx|xlsx|pptx)$/i;
const DOCUMENT_MIME = [
  /^text\//,
  /^application\/(json|pdf)$/,
  /^application\/vnd\.google-apps\.(document|presentation|spreadsheet)$/,
  /^application\/vnd\.openxmlformats-officedocument\.(wordprocessingml|spreadsheetml|presentationml)\./,
];

/** Il file ha un testo che `DriveClient.readText` sa estrarre (gli stessi tipi di `detectTextKind` di @hq/drive). */
export function isReadableMaterial(f: Pick<DriveFileEntry, 'name' | 'mimeType'>): boolean {
  const mime = f.mimeType.toLowerCase();
  return DOCUMENT_MIME.some((re) => re.test(mime)) || DOCUMENT_EXT.test(f.name);
}

/**
 * I materiali che entrano in una run: prima i documenti, dal più recente, poi foto e altri file. Senza questa divisione le
 * ultime foto caricate lasciavano fuori il listino e il brand book (decisione 556).
 */
export function pickMaterials(
  files: readonly DriveFileEntry[],
  limits: { read?: number; listed?: number } = {},
): { materials: DriveFileEntry[]; omitted: number } {
  const present = files
    .filter((m) => !m.mimeType.includes('folder') && !m.deletedAt)
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  const materials = [
    ...present.filter((m) => isReadableMaterial(m)).slice(0, limits.read ?? MATERIALS_READ),
    ...present.filter((m) => !isReadableMaterial(m)).slice(0, limits.listed ?? MATERIALS_LISTED),
  ];
  return { materials, omitted: present.length - materials.length };
}
