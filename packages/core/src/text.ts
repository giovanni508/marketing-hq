/**
 * Toglie le metà di un'emoji rimaste sole (un taglio può cadere in mezzo alla coppia) e i caratteri nulli: Postgres
 * rifiuta la riga che li contiene e un messaggio di Realtime con dentro una metà sola non è JSON valido per il server.
 */
export const wellFormed = (s: string): string => s.replace(/\p{Surrogate}/gu, '').replaceAll('\0', '');

/** I primi `max` caratteri, senza spezzare un'emoji. */
export const cutText = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const last = s.charCodeAt(max - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
};
