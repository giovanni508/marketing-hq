// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// È packages/core/src/guard/json-equal.ts della web, senza i tipi.

const isObj = (v         )                               =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Uguaglianza strutturale di due valori JSON (ordine delle chiavi indifferente). */
export function jsonEqual(a         , b         )          {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => jsonEqual(x, b[i]));
  }
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]));
  }
  return false;
}
