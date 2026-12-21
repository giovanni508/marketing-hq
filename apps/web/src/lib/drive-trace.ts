import { type Draft, type DriveMissReason, driveMissMessage } from '@hq/core/browser';

/**
 * Cosa mostrare su Drive per una bozza o una run (decisioni 447-452: ogni output e ogni approvazione su Drive).
 * Funzioni pure: le usano Approvazioni e Live.
 */

export interface DriveFileLink {
  name: string;
  url: string;
}

const isHttps = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u);

export interface DraftDriveState {
  /** Scheda della bozza, file preparati ed esito: in quest'ordine, come li salva il DB. */
  links: DriveFileLink[];
  /** Avviso rosso: la bozza non ha nessun file su Drive. */
  missing: string | null;
  /** Esito della decisione su Drive: non dovuto, in attesa del computer di chi ha deciso, salvato. */
  outcome: 'none' | 'waiting' | 'saved';
}

export function draftDriveState(
  draft: Pick<Draft, 'driveLinks' | 'clientId' | 'outcomeDue' | 'outcomeFileAt'>,
): DraftDriveState {
  const links = draft.driveLinks.filter((l) => isHttps(l.url)).map((l) => ({ name: l.name, url: l.url }));
  return {
    links,
    missing: links.length === 0 ? driveMissMessage('no_folder', draft.clientId != null) : null,
    outcome: draft.outcomeFileAt ? 'saved' : draft.outcomeDue ? 'waiting' : 'none',
  };
}

export interface RunDriveState {
  links: DriveFileLink[];
  /** Avviso rosso con i titoli rimasti solo in HQ, o null. */
  missing: { message: string; titles: string[] } | null;
  /** Run di controllo frequente senza novità: nessun file voluto. */
  quiet: boolean;
}

/** Legge `run.output` (il summary del runner) senza fidarsi della forma: run vecchie non hanno `drive`. */
export function runDriveState(output: unknown, hasClient: boolean): RunDriveState | null {
  if (!output || typeof output !== 'object') return null;
  const o = output as { files?: unknown; drive?: unknown };
  const links: DriveFileLink[] = Array.isArray(o.files)
    ? o.files.flatMap((f) => {
        const x = f as { name?: unknown; url?: unknown };
        return typeof x.name === 'string' && isHttps(x.url) ? [{ name: x.name, url: x.url }] : [];
      })
    : [];
  const d = (o.drive && typeof o.drive === 'object' ? o.drive : null) as {
    notSaved?: unknown;
    reason?: unknown;
    skipped?: unknown;
  } | null;
  if (!d) return links.length > 0 ? { links, missing: null, quiet: false } : null;
  const titles = Array.isArray(d.notSaved)
    ? d.notSaved.filter((t): t is string => typeof t === 'string')
    : [];
  const reason = (['no_folder', 'no_writer', 'error'] as const).find((r) => r === d.reason) ?? null;
  return {
    links,
    missing:
      titles.length > 0
        ? { message: driveMissMessage(reason as DriveMissReason | null, hasClient), titles }
        : null,
    quiet: d.skipped === 'quiet',
  };
}
