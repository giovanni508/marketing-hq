import { sceneOf, sectionOf } from '../cave/stage-geometry';

/** Una scheda aperta: la sezione e l'ultima pagina vista lì dentro. */
export interface Sheet {
  section: string;
  href: string;
}

/** Quante schede spuntano dietro a quella attiva. */
export const BEHIND = 2;

const pathOf = (href: string): string => href.split(/[?#]/)[0] ?? href;

/**
 * Le schede aperte, la più recente in testa: la prima è quella che si sta guardando, le altre spuntano dietro. Una
 * sezione compare una volta sola, con l'ultima pagina vista (il cliente aperto, l'agente aperto). La Caverna non è una
 * scheda: è la stanza dietro a tutte.
 */
export function visit(stack: readonly Sheet[], href: string): Sheet[] {
  const section = sectionOf(pathOf(href));
  if (section === 'caverna') return [...stack];
  return [{ section, href }, ...stack.filter((s) => s.section !== section)].slice(0, BEHIND + 1);
}

/** Le schede da mostrare dietro a `section` (nella Caverna: quelle lasciate aperte). */
export function behind(stack: readonly Sheet[], section: string): Sheet[] {
  return stack.filter((s) => s.section !== section).slice(0, BEHIND);
}

/**
 * Quale lastra occupa lo schermo. L'elenco degli agenti e la pagina di un agente sono due lastre diverse: la seconda
 * è più stretta, perché accanto si vede l'eroe.
 */
export const slabOf = (pathname: string): string =>
  sceneOf(pathname).view === 'agente' ? 'agente' : sectionOf(pathname);

/**
 * Schermate con l'elenco accanto al dettaglio: aprire un'altra riga cambia l'indirizzo ma non la schermata, che resta
 * montata (niente passaggio e niente elenco che riparte dall'alto).
 */
export const pageOf = (pathname: string): string => (sectionOf(pathname) === 'live' ? '/live' : pathname);

/**
 * Come arriva la schermata nuova:
 *   entra   la lastra sale da sotto e quella di prima arretra tra le schede dietro
 *   avanti  era già tra le schede dietro: viene avanti, e quella di prima scende via
 *   lato    la pagina di un agente si apre di lato, accanto all'eroe
 *   stanza  si torna nella Caverna: la lastra scende e la nebbia si dirada
 *   dentro, fuori   stessa lastra: cambia solo il contenuto, un passo più dentro o più fuori
 */
export type Passage = 'entra' | 'avanti' | 'lato' | 'stanza' | 'dentro' | 'fuori';

const depth = (pathname: string): number => pathname.split('/').filter(Boolean).length;

export function passageOf(from: string, to: string, stack: readonly Sheet[]): Passage {
  const a = slabOf(from);
  const b = slabOf(to);
  if (a === b) return depth(to) < depth(from) ? 'fuori' : 'dentro';
  if (b === 'caverna') return 'stanza';
  if (b === 'agente') return 'lato';
  // dalla pagina di un agente all'elenco: l'elenco stava dietro
  if (a === 'agente' && b === 'agenti') return 'avanti';
  if (a !== 'caverna' && behind(stack, sectionOf(from)).some((s) => s.section === sectionOf(to)))
    return 'avanti';
  return 'entra';
}

/** Legge le schede salvate: scarta ciò che non è una scheda valida. */
export function parseStack(raw: string | null): Sheet[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v
      .filter(
        (s): s is Sheet =>
          typeof s === 'object' &&
          s !== null &&
          typeof (s as Sheet).section === 'string' &&
          typeof (s as Sheet).href === 'string' &&
          (s as Sheet).href.startsWith('/') &&
          !(s as Sheet).href.startsWith('//') &&
          sectionOf(pathOf((s as Sheet).href)) === (s as Sheet).section,
      )
      .slice(0, BEHIND + 1);
  } catch {
    return [];
  }
}
