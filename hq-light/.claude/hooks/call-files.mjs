// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// È packages/core/src/guard/call-files.ts della web, senza i tipi.

/**
 * File dentro una chiamata MCP approvata (decisione 562).
 *
 * Un'immagine da caricare su GoHighLevel viaggia nella chiamata come testo base64: milioni di caratteri che Claude non
 * può né deve ricopiare. La bozza, e Claude, scrivono un segnaposto; lo scambia la guardia prima che la chiamata parta
 * (`updatedInput` dell'hook `PreToolUse`), e la conversazione non cresce:
 * - `hq:file:<id Drive>` diventa il contenuto del file, in base64;
 * - `hq:upload:<n>` diventa l'indirizzo restituito dalla chiamata n (da 1) della stessa bozza.
 *
 * Caricato dallo script dell'hook: niente dipendenze.
 */

/** Un file della run accanto a `policy.json`: il segnaposto e il nome del file nella cartella della guardia. */

const FILE_REF = /^hq:file:[A-Za-z0-9_-]{1,200}$/;
const UPLOAD_REF = /^hq:upload:([1-9]\d?)$/;
/** Nomi ammessi nella cartella della guardia: mai un percorso. */
const GUARD_FILE_NAME = /^call-file-\d{1,3}$/;

export const callFileRef = (driveFileId        )         => `hq:file:${driveFileId}`;
export const callUploadRef = (call        )         => `hq:upload:${call}`;

/** Nome del file numero `index` (da 0) nella cartella della guardia. */
export const callFileName = (index        )         => `call-file-${index + 1}`;

export const isCallFileRef = (v         )              => typeof v === 'string' && FILE_REF.test(v);

/** Numero (da 1) della chiamata a cui rimanda un segnaposto di caricamento, o `null`. */
export function uploadRefCall(v         )                {
  const m = typeof v === 'string' ? UPLOAD_REF.exec(v) : null;
  return m ? Number(m[1]) : null;
}

/** L'id Drive di un segnaposto di file, o `null`. */
export const callFileId = (v         )                =>
  isCallFileRef(v) ? v.slice('hq:file:'.length) : null;

export const isGuardCallFiles = (v         )                       =>
  Array.isArray(v) &&
  v.every(
    (f) =>
      typeof f === 'object' &&
      f !== null &&
      isCallFileRef((f                 ).ref) &&
      typeof (f                 ).file === 'string' &&
      GUARD_FILE_NAME.test((f                 ).file),
  );

/** Tutti i segnaposto dentro un valore, a qualunque profondità, nell'ordine in cui compaiono. */
export function callRefs(value         , out           = [])           {
  if (typeof value === 'string') {
    if (isCallFileRef(value) || uploadRefCall(value) !== null) out.push(value);
  } else if (Array.isArray(value)) for (const v of value) callRefs(v, out);
  else if (typeof value === 'object' && value !== null)
    for (const v of Object.values(value)) callRefs(v, out);
  return out;
}

/**
 * La chiamata con i segnaposto scambiati. `resolve` dà il valore vero, o `null` se non c'è: allora la chiamata non può
 * partire e si dice quale manca.
 */
export function fillCallRefs(
  value         ,
  resolve                                ,
)                                             {
  let missing                = null;
  const fill = (v         )          => {
    if (typeof v === 'string') {
      if (!isCallFileRef(v) && uploadRefCall(v) === null) return v;
      const real = resolve(v);
      if (real === null) missing ??= v;
      return real ?? v;
    }
    if (Array.isArray(v)) return v.map(fill);
    if (typeof v === 'object' && v !== null)
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    return v;
  };
  const filled = fill(value);
  return { value: filled, missing };
}

/**
 * L'indirizzo del file appena caricato, letto dalla risposta del servizio: `{ fileId, url }`, a volte dentro altri
 * oggetti e spesso come testo JSON. Solo `https`. `null` se la risposta non lo dice: il post non si crea.
 */
export function uploadedUrl(response         , depth = 0)                {
  if (depth > 8) return null;
  if (typeof response === 'string') {
    const text = response.trim();
    if (!text.startsWith('{') && !text.startsWith('[')) return null;
    try {
      return uploadedUrl(JSON.parse(text), depth + 1);
    } catch {
      return null;
    }
  }
  if (Array.isArray(response)) {
    for (const v of response) {
      const found = uploadedUrl(v, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof response !== 'object' || response === null) return null;
  const o = response                           ;
  if (typeof o.url === 'string' && /^https:\/\/[^\s"<>\\]{4,2000}$/.test(o.url)) return o.url;
  for (const v of Object.values(o)) {
    const found = uploadedUrl(v, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * L'id dell'oggetto creato, dalla risposta del servizio (`{ results: { post: { _id } } }`, anche come testo JSON). Serve a
 * ritrovare il post dopo: se la risposta non lo dice, `null`.
 */
export function createdId(response         )                {
  const parse = (v         )          => {
    if (typeof v !== 'string' || !/^\s*[{[]/.test(v)) return v;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  };
  for (const key of ['_id', 'postId', 'id']) {
    let level            = [parse(response)];
    for (let depth = 0; depth < 8 && level.length > 0; depth++) {
      const next            = [];
      for (const v of level) {
        if (typeof v !== 'object' || v === null) continue;
        const id = (v                           )[key];
        if (typeof id === 'string' && /^[A-Za-z0-9_-]{6,100}$/.test(id)) return id;
        next.push(...Object.values(v).map(parse));
      }
      level = next;
    }
  }
  return null;
}
