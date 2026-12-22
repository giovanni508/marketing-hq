/**
 * Lettura di un JSON che sta ancora arrivando: restituisce ciò che c'è finora, stringhe troncate comprese, e dice dove
 * si è interrotto. Non lancia mai: davanti a un testo che non è JSON si ferma a ciò che ha capito.
 */
export interface PartialJson {
  value: unknown;
  /** Percorso del valore rimasto a metà (null: il JSON è chiuso o si è interrotto tra due valori). */
  open: Array<string | number> | null;
  /** Percorso del contenitore più interno ancora aperto. */
  at: Array<string | number>;
  /** Il testo va avanti ma da un certo punto non è più JSON: ciò che segue non si è potuto leggere. */
  broken: boolean;
}

/** Oltre questa profondità ci si ferma: una consegna vera non ci arriva, un testo senza senso esaurirebbe lo stack. */
const MAX_DEPTH = 100;
/** Inizio di un letterale che può ancora completarsi (`tru`, `-12.`). */
const LITERAL_START =
  /^(?:t(?:r(?:ue?)?)?|f(?:a(?:l(?:se?)?)?)?|n(?:u(?:ll?)?)?|-?\d*(?:\.\d*)?(?:[eE][+-]?\d*)?)$/;

const ESCAPES: Record<string, string> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  '"': '"',
  '\\': '\\',
  '/': '/',
};

export function parsePartialJson(source: string): PartialJson {
  let i = 0;
  let stopped = false;
  let open: Array<string | number> | null = null;
  let at: Array<string | number> = [];

  const space = () => {
    while (i < source.length && ' \n\r\t'.includes(source[i] as string)) i++;
  };
  const stop = (path: Array<string | number>) => {
    if (!stopped) at = path;
    stopped = true;
  };

  /** Dopo la virgoletta aperta. `closed: false` se il testo finisce prima. */
  const string = (): { text: string; closed: boolean } => {
    let out = '';
    let from = i;
    while (i < source.length) {
      const c = source[i];
      if (c === '"') {
        out += source.slice(from, i);
        i++;
        return { text: out, closed: true };
      }
      if (c !== '\\') {
        i++;
        continue;
      }
      out += source.slice(from, i);
      const e = source[i + 1];
      if (e === 'u') {
        const hex = source.slice(i + 2, i + 6);
        if (hex.length < 4) {
          i = source.length;
          from = i;
          break;
        }
        out += String.fromCharCode(Number.parseInt(hex, 16) || 0);
        i += 6;
      } else if (e === undefined) {
        i = source.length;
        from = i;
        break;
      } else {
        out += ESCAPES[e] ?? e;
        i += 2;
      }
      from = i;
    }
    out += source.slice(from, i);
    // una coppia surrogata spezzata (emoji a metà) non si mostra
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
    return { text: out, closed: false };
  };

  const value = (path: Array<string | number>, parent: Array<string | number>): unknown => {
    space();
    const c = source[i];
    if (path.length > MAX_DEPTH) {
      stop(parent);
      return undefined;
    }
    if (c === '"') {
      i++;
      const s = string();
      if (!s.closed) {
        open = path;
        stop(parent);
      }
      return s.text;
    }
    if (c === '{' || c === '[') {
      i++;
      const list: unknown[] = [];
      const obj: Record<string, unknown> = {};
      const close = c === '{' ? '}' : ']';
      const result = () => (c === '{' ? obj : list);
      while (!stopped) {
        space();
        if (source[i] === ',') {
          i++;
          continue;
        }
        if (source[i] === close) {
          i++;
          return result();
        }
        if (i >= source.length) break;
        if (c === '[') {
          const before = i;
          const item = value([...path, list.length], path);
          if (item !== undefined) list.push(item);
          if (i === before) break;
          continue;
        }
        if (source[i] !== '"') break;
        i++;
        const key = string();
        if (!key.closed) break;
        space();
        if (source[i] !== ':') break;
        i++;
        const before = i;
        const item = value([...path, key.text], path);
        if (item !== undefined && key.text !== '__proto__') obj[key.text] = item;
        if (i === before) break;
      }
      stop(path);
      return result();
    }
    const literal = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
      source.slice(i, i + 40),
    )?.[0];
    if (literal && i + literal.length < source.length) {
      i += literal.length;
      return JSON.parse(literal) as unknown;
    }
    stop(parent);
    return undefined;
  };

  const root = value([], []);
  const broken = stopped && i < source.length && !LITERAL_START.test(source.slice(i, i + 40));
  return { value: root, open, at, broken };
}
