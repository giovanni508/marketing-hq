/**
 * Ultimo codice generato in questa scheda, solo in memoria (si perde ricaricando la pagina).
 * Serve al telefono simulato per proporre il comando già pronto a chi l'ha appena generato; non va mai su disco.
 */
type Remembered = { kind: 'user' | 'group'; command: string; expiresAt: string };
let last: Remembered | null = null;

export function rememberCode(c: Remembered): void {
  last = c;
}
export function forgetCode(): void {
  last = null;
}
export function recentCommand(now: Date): Remembered | null {
  return last && new Date(last.expiresAt).getTime() > now.getTime() ? last : null;
}
