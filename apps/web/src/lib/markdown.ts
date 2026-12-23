/**
 * Il poco markdown che scrivono gli agenti (titoli, elenchi, tabelle, citazioni, codice), letto in blocchi. Chi disegna
 * crea elementi React: il testo non diventa mai HTML, e un collegamento vale solo se è `https://` o `http://`, oppure
 * `hq://` verso una pagina di HQ che conosciamo (allora `href` comincia con `/`).
 */
export type Inline =
  | { t: 'testo'; text: string }
  | { t: 'forte'; text: string }
  | { t: 'corsivo'; text: string }
  | { t: 'codice'; text: string }
  | { t: 'link'; text: string; href: string };

export interface ListItem {
  text: Inline[];
  depth: number;
}

/** Una riga del tipo «**Cliente:** Palestra Rossi». */
export interface Entry {
  label: string;
  text: Inline[];
}

export type Block =
  | { t: 'titolo'; level: 1 | 2 | 3; text: Inline[] }
  | { t: 'testo'; text: Inline[] }
  | { t: 'voci'; items: Entry[] }
  | { t: 'elenco'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'tabella'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'citazione'; text: Inline[] }
  | { t: 'codice'; text: string }
  | { t: 'linea' };

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Le pagine di HQ che gli agenti citano (decisione 550). Un indirizzo che non conosciamo resta testo. */
export function hqLink(raw: string): { href: string; label: string } | null {
  const [, page, id] = /^hq:\/\/([a-z-]+)(?:\/([^/?#\s]+))?\/?$/i.exec(raw.trim()) ?? [];
  switch (page?.toLowerCase()) {
    case 'approvazioni':
      if (!id) return { href: '/approvazioni', label: 'Approvazioni' };
      return UUID.test(id) ? { href: `/approvazioni?bozza=${id}`, label: 'Apri la bozza' } : null;
    case 'live':
      return id && UUID.test(id) ? { href: `/live/${id}`, label: 'Vedi il lavoro' } : null;
    case 'clienti':
      return id && /^[a-z0-9-]+$/.test(id) ? { href: `/clienti/${id}`, label: 'Scheda cliente' } : null;
    case 'connessioni':
      return id ? null : { href: '/connessioni', label: 'Connessioni' };
    default:
      return null;
  }
}

const safeHref = (raw: string): string | null => {
  if (/^hq:/i.test(raw)) return hqLink(raw)?.href ?? null;
  try {
    const u = new URL(raw);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
};

const INLINE =
  /`([^`\n]+)`|\*\*(.+?)\*\*|__(.+?)__|\[([^\]\n]+)\]\((\S+?)(?:\s+"[^"]*")?\)|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(?<![\w_])_([^_\s][^_\n]*?)_(?![\w_])|((?:https?|hq):\/\/[^\s<>)\]»"”]+[^\s<>)\]»"”.,;:!?])/g;

/** I pezzi di una riga. I segni si tolgono anche quando non li sappiamo disegnare. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const push = (i: Inline) => {
    const last = out.at(-1);
    if (i.t === 'testo' && last?.t === 'testo') last.text += i.text;
    else if (i.text) out.push(i);
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    push({ t: 'testo', text: text.slice(at, m.index) });
    at = m.index + m[0].length;
    const [whole, code, b1, b2, label, href, i1, i2, bare] = m;
    if (code != null) push({ t: 'codice', text: code });
    else if (b1 != null || b2 != null) push({ t: 'forte', text: (b1 ?? b2 ?? '').replace(/[*_`]/g, '') });
    else if (label != null) {
      const ok = safeHref(href ?? '');
      push(ok ? { t: 'link', text: label.replace(/[*_`]/g, ''), href: ok } : { t: 'testo', text: label });
    } else if (i1 != null || i2 != null) push({ t: 'corsivo', text: i1 ?? i2 ?? '' });
    else if (bare != null) {
      const ok = safeHref(bare);
      push(
        ok
          ? { t: 'link', text: hqLink(bare)?.label ?? bare.replace(/^https?:\/\/(www\.)?/, ''), href: ok }
          : { t: 'testo', text: whole },
      );
    }
  }
  push({ t: 'testo', text: text.slice(at) });
  return out;
}

const cells = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').trim());
const isRule = (row: string | undefined): boolean =>
  !!row && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(row);
const BULLET = /^(\s*)(?:[-*+•]|(\d+)[.)])\s+(.*)$/;
/** «**Cliente:** …» o «**Cliente**: …»: chi scrive così va a capo apposta, anche senza riga vuota. */
const ENTRY = /^\*\*([^*\n]{1,60}?)(?::\*\*|\*\*\s*:)\s*(.*)$/;

export function blocks(source: string): Block[] {
  const lines = source
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n');
  const out: Block[] = [];
  /** Il paragrafo aperto: una stringa per ogni riga che chi scrive voleva staccata. */
  let para: string[] = [];
  /** La riga prima finisce con due spazi o una barra: in markdown vuol dire «vai a capo». */
  let split = false;
  const flush = () => {
    const entries = para.map((l) => ENTRY.exec(l));
    if (para.length > 1 && entries.every((e) => e?.[2]))
      out.push({
        t: 'voci',
        items: entries.map((e) => ({ label: (e?.[1] ?? '').trim(), text: inline(e?.[2] ?? '') })),
      });
    else if (para.length) out.push({ t: 'testo', text: inline(para.join('\n')) });
    para = [];
    split = false;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !(lines[i] as string).trimStart().startsWith(fence[1] as string); i++)
        code.push(lines[i] as string);
      out.push({ t: 'codice', text: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const title = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (title) {
      flush();
      out.push({
        t: 'titolo',
        level: Math.min(3, (title[1] as string).length) as 1 | 2 | 3,
        text: inline(title[2] as string),
      });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push({ t: 'linea' });
      continue;
    }
    if (line.includes('|') && isRule(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && (lines[i] as string).includes('|'); i++) {
        const row = cells(lines[i] as string);
        rows.push(head.map((_, c) => inline(row[c] ?? '')));
      }
      i--;
      out.push({ t: 'tabella', head: head.map(inline), rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quote: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i] as string); i++)
        quote.push((lines[i] as string).replace(/^\s*>\s?/, ''));
      i--;
      out.push({ t: 'citazione', text: inline(quote.join(' ').trim()) });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      flush();
      const ordered = bullet[2] != null;
      const list: Extract<Block, { t: 'elenco' }> = {
        t: 'elenco',
        ordered,
        start: ordered ? Number(bullet[2]) : 1,
        items: [],
      };
      const base = (bullet[1] as string).length;
      let open: { depth: number; text: string } | null = null;
      const close = () => {
        if (open) list.items.push({ depth: open.depth, text: inline(open.text) });
        open = null;
      };
      for (; i < lines.length; i++) {
        const row = lines[i] as string;
        const b = BULLET.exec(row);
        if (b && ((b[1] as string).length > base || (b[2] != null) === ordered)) {
          close();
          open = {
            depth: Math.min(2, Math.max(0, Math.floor(((b[1] as string).length - base + 1) / 2))),
            text: b[3] as string,
          };
        } else if (open && row.trim() && /^\s{2,}/.test(row))
          (open as { text: string }).text += ` ${row.trim()}`;
        else break;
      }
      close();
      i--;
      out.push(list);
      continue;
    }
    const text = line.trim().replace(/\\$/, '');
    if (!para.length || split || ENTRY.test(text)) para.push(text);
    else para[para.length - 1] += ` ${text}`;
    split = /(?: {2}|\\)$/.test(line);
  }
  flush();
  return out;
}
