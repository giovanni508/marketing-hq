/**
 * Copia locale di una modifica a una bozza, solo per quando il server non risponde ("Salvata solo sul tuo browser").
 * La chiave è per persona (`hq.draft-edit.<userId>.<draftId>`): sullo stesso computer due persone non si leggono le
 * modifiche, e quando la bozza viene decisa da chiunque la copia si toglie.
 */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIX = 'hq.draft-edit.';
export const draftEditKey = (userId: string, draftId: string) => `${PREFIX}${userId}.${draftId}`;

const browserStore = (): Store | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function readSaved(
  userId: string,
  draftId: string,
  store: Store | null = browserStore(),
): string | null {
  try {
    return store?.getItem(draftEditKey(userId, draftId)) ?? null;
  } catch {
    return null;
  }
}

export function writeSaved(
  userId: string,
  draftId: string,
  text: string | null,
  store: Store | null = browserStore(),
): void {
  try {
    if (!store) return;
    if (text == null) store.removeItem(draftEditKey(userId, draftId));
    else store.setItem(draftEditKey(userId, draftId), text);
  } catch {
    /* storage non disponibile: la modifica resta solo nella pagina */
  }
}

/** Chiave della versione precedente (`hq.draft-edit.<draftId>`, senza persona): la leggeva chiunque usasse il browser. */
const legacyKey = (draftId: string) => `${PREFIX}${draftId}`;

/** Toglie le copie locali delle bozze già decise (da me o da altri) e quelle senza persona (chiave vecchia). */
export function clearDecidedSaved(
  userId: string,
  drafts: readonly { id: string; status: string }[],
  store: Store | null = browserStore(),
): void {
  for (const d of drafts) {
    if (d.status !== 'pending') writeSaved(userId, d.id, null, store);
    try {
      store?.removeItem(legacyKey(d.id));
    } catch {
      /* storage non disponibile */
    }
  }
}
