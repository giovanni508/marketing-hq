import { type PlayRequest, startPlay } from './play-store';

/**
 * Il filo tra i pulsanti «Gioca» (fuori dalla scena) e la stanza 3D: se la stanza c'è, l'agente può prima scavalcare il
 * bancone per farsi vedere; se non c'è (telefono, vista 2D) la mossa parte subito.
 */
type Director = (r: PlayRequest) => boolean;
let director: Director | null = null;
export const setDirector = (d: Director | null): void => {
  director = d;
};
export function requestPlay(r: PlayRequest): void {
  if (!director?.(r)) startPlay(r);
}
