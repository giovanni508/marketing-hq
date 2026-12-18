/**
 * Confronto robusto dei nomi di cartella: ignora maiuscole, accenti, spazi doppi o non separabili,
 * normalizzazione Unicode (macOS salva i nomi in NFD, Windows in NFC) e spazi finali.
 */
export function normalizeFolderName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

export function sameFolderName(a: string, b: string): boolean {
  return normalizeFolderName(a) === normalizeFolderName(b);
}

/** Percorso logico "03_Marketing/Ads Meta" → ["03_Marketing", "Ads Meta"]. */
export function splitLogicalPath(path: string): string[] {
  return path.split('/').filter((s) => s.length > 0);
}

export function joinLogicalPath(...parts: Array<string | null | undefined>): string {
  return parts.flatMap((p) => (p ? splitLogicalPath(p) : [])).join('/');
}
