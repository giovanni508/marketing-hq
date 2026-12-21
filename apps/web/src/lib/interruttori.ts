/**
 * Interruttori della web (decisioni 441-443): salvataggio con rilettura, messaggio d'errore chiaro, «Accendi tutti»
 * che sposta subito gli interruttori. Funzioni pure: l'interruttore (`Toggle` di `@hq/ui`) fa la sua parte da solo.
 */

/** Il motivo di un errore, come frase finita (i messaggi del server sono già in italiano). */
export function reasonOf(error: unknown): string {
  const m = error instanceof Error ? error.message.trim() : '';
  if (!m) return 'Riprova tra un momento.';
  return /[.!?…]$/.test(m) ? m : `${m}.`;
}

/** «Nilo non si è acceso per Sales Process. Non riesco a raggiungere il server…» */
export function switchFailedText(
  o: { name: string; wanted: boolean; feminine?: boolean; forWhom?: string },
  error: unknown,
): string {
  const state = o.wanted ? (o.feminine ? 'accesa' : 'acceso') : o.feminine ? 'spenta' : 'spento';
  return `${o.name} non si è ${state}${o.forWhom ? ` per ${o.forWhom}` : ''}. ${reasonOf(error)}`;
}

/**
 * Salva un interruttore e poi rilegge la pagina, così ciò che dipende dall'interruttore (per esempio le automazioni,
 * che si accendono solo con l'agente acceso) cambia subito, senza aspettare il tempo reale. Restituisce la promessa
 * che `Toggle` aspetta: true = salvato (anche se la rilettura non riesce: arriverà col tempo reale), false = non
 * salvato (l'interruttore torna indietro; `onError` dà il messaggio).
 */
export async function saveSwitch(o: {
  save: () => Promise<unknown>;
  refresh?: (() => Promise<unknown>) | undefined;
  onSaved?: (() => void) | undefined;
  onError: (error: unknown) => void;
}): Promise<boolean> {
  try {
    await o.save();
  } catch (e) {
    o.onError(e);
    return false;
  }
  o.onSaved?.();
  if (o.refresh)
    try {
      await o.refresh();
    } catch {
      /* la rilettura non è riuscita: resta il dato salvato, arriva col tempo reale o con la prossima lettura */
    }
  return true;
}

/**
 * «Accendi tutti» / «Spegni tutti»: gli interruttori da cambiare si spostano subito (`forced`) e girano finché il loro
 * salvataggio non finisce (`waiting`); uno che non riesce torna indietro.
 */
export interface BulkSwitch {
  enabled: boolean;
  forced: readonly string[];
  waiting: readonly string[];
}

export function startBulk(enabled: boolean, keys: readonly string[]): BulkSwitch {
  return { enabled, forced: [...keys], waiting: [...keys] };
}

/** Un interruttore del gruppo ha finito: se non è riuscito torna a mostrare il dato vero. */
export function bulkDone(b: BulkSwitch, key: string, ok: boolean): BulkSwitch {
  return {
    ...b,
    waiting: b.waiting.filter((k) => k !== key),
    forced: ok ? b.forced : b.forced.filter((k) => k !== key),
  };
}

/** Dove sta l'interruttore durante «Accendi tutti»: il valore del gruppo se è tra quelli da cambiare. */
export function bulkShown(b: BulkSwitch | null, key: string, actual: boolean): boolean {
  return b?.forced.includes(key) ? b.enabled : actual;
}

/** Sta ancora salvando dentro «Accendi tutti». */
export function bulkBusy(b: BulkSwitch | null, key: string): boolean {
  return b?.waiting.includes(key) ?? false;
}
