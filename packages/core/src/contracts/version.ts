/**
 * Versione dei contratti condivisi (semver).
 * - MAJOR: cambio incompatibile (campo rimosso o rinominato, enum ristretto).
 * - MINOR: aggiunta compatibile (campo facoltativo, nuovo evento, nuovo valore di enum).
 * - PATCH: solo documentazione o validazioni più precise.
 * Ogni modulo (agente, plugin) dichiara la versione che supporta; vedi `isContractsVersionSupported`.
 */
export const CONTRACTS_VERSION = '1.16.0' as const;

/** Un modulo che dichiara `1.x` è compatibile con qualsiasi `1.y` con y >= x. */
export function isContractsVersionSupported(declared: string, current: string = CONTRACTS_VERSION): boolean {
  const [dMaj, dMin] = declared.split('.').map(Number);
  const [cMaj, cMin] = current.split('.').map(Number);
  if (dMaj === undefined || dMin === undefined || cMaj === undefined || cMin === undefined) return false;
  if (Number.isNaN(dMaj) || Number.isNaN(dMin)) return false;
  return dMaj === cMaj && dMin <= cMin;
}
