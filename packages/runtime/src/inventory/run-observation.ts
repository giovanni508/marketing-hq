/**
 * Cosa Claude Code ha caricato davvero in una run, dall'evento `init` dello stream (decisione 253): serve a dire
 * "disponibile agli agenti" solo quando lo si è visto. Senza osservazione resta `null` (non verificato).
 */
export interface InitObservation {
  skills: string[] | null;
  plugins: string[] | null;
}

/** Estrae l'osservazione da una riga dello stream-json (`{"type":"system","subtype":"init",…}`); altro = null. */
export function parseInitLine(line: string): InitObservation | null {
  let ev: unknown;
  try {
    ev = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof ev !== 'object' || ev === null) return null;
  const o = ev as { type?: unknown; subtype?: unknown; skills?: unknown; plugins?: unknown };
  if (o.type !== 'system' || o.subtype !== 'init') return null;
  const names = (v: unknown): string[] | null =>
    Array.isArray(v)
      ? v
          .map((x) =>
            typeof x === 'string'
              ? x
              : typeof x === 'object' && x !== null
                ? (x as { name?: unknown }).name
                : null,
          )
          .filter((x): x is string => typeof x === 'string')
      : null;
  return { skills: names(o.skills), plugins: names(o.plugins) };
}

export class RunObservation {
  private last: InitObservation | null = null;

  /** Registra l'`init` dell'ultima run su questo computer. */
  observe(init: InitObservation): void {
    this.last = init;
  }

  get seen(): boolean {
    return this.last !== null;
  }

  /** `true`/`false` se l'ultima run riportava l'elenco delle skill; `null` se non lo sappiamo. */
  inRuns(skillName: string): boolean | null {
    const skills = this.last?.skills;
    if (!skills) return null;
    // le skill di plugin compaiono come `plugin:nome`: si confronta anche il nome corto
    return skills.some((s) => s === skillName || s.endsWith(`:${skillName}`));
  }
}
