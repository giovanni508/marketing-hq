import { lineFor, STILL } from './lines';
import type { MoveId } from './moves';
import type { PlayRequest, Prank } from './play-store';

/** Le mosse che si possono chiedere a un agente, nell'ordine in cui compaiono. */
export const EMOTES: readonly { id: MoveId; label: string }[] = [
  { id: 'saluto', label: 'Saluta' },
  { id: 'inchino', label: 'Inchino' },
  { id: 'capriola', label: 'Salto mortale' },
  { id: 'giravolta', label: 'Giravolta' },
  { id: 'dondolo', label: 'Ballo morbido' },
  { id: 'saltelli', label: 'Ballo a saltelli' },
  { id: 'robot', label: 'Robot' },
  { id: 'flessioni', label: 'Flessioni' },
];

/** Millisecondi tra il clic e lo schiocco (la frusta deve prima arrivare). */
export const CRACK_MS = 340;
/** Millisecondi, dall'inizio della mossa, in cui la mano incontra quella dell'agente. */
export const CLAP_MS = 500;
/** Schiocchi più vicini di così sono «di fila». */
export const ROW_MS = 9000;

/** Come reagisce allo schiocco numero `n` di fila: salta, corre sul posto, si offende, alza le spalle, poi ci balla sopra. */
export function whipMove(n: number): MoveId {
  const first: readonly MoveId[] = ['sobbalzo', 'corsetta', 'broncio', 'spallucce'];
  const dance: readonly MoveId[] = ['dondolo', 'saltelli', 'robot'];
  return first[n - 1] ?? (dance[(n - 5) % dance.length] as MoveId);
}

/** Quante volte di fila, per agente e scherzo. */
export interface Row {
  at: number;
  n: number;
  picks: number;
}
export function nextRow(prev: Row | undefined, now: number): Row {
  const inRow = prev !== undefined && now - prev.at < ROW_MS;
  return { at: now, n: inRow ? prev.n + 1 : 1, picks: (prev?.picks ?? -1) + 1 };
}

export function prankRequest(slug: string, prank: Prank, row: Row, reduced: boolean): PlayRequest {
  const whip = prank === 'frusta';
  return {
    slug,
    prank,
    move: reduced ? null : whip ? whipMove(row.n) : prank,
    line: lineFor(slug, prank, whip ? row.n : 1, row.picks),
    ...(whip && !reduced ? { delay: CRACK_MS } : {}),
  };
}
export function emoteRequest(slug: string, move: MoveId, reduced: boolean): PlayRequest {
  return { slug, prank: null, move: reduced ? null : move, line: reduced ? (STILL[move] ?? null) : null };
}
