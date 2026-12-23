/** Argomenti di `cli.ts`: il modo vero consuma l'abbonamento, quindi parte solo con la conferma scritta. */
export const FASI = ['P0', 'P1', 'P2', 'P3', 'P4', 'P4S', 'P5', 'P6', 'P7', 'P8', 'P9'] as const;
export type Fase = (typeof FASI)[number];

export interface Argomenti {
  modo: 'finto' | 'reale';
  fasi: Fase[];
  out: string | null;
  /** Solo queste automazioni di P4 (e la loro esecuzione in P6). */
  solo: string[] | null;
}

export function leggiArgomenti(argv: readonly string[]): Argomenti {
  let modo: Argomenti['modo'] = 'finto';
  let fasi: Fase[] = [...FASI];
  let fasiScelte = false;
  let solo: string[] | null = null;
  let out: string | null = null;
  let confermato = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const valore = () => {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`${a} vuole un valore`);
      return v;
    };
    if (a === '--') continue;
    if (a === '--modo') {
      const v = valore();
      if (v !== 'finto' && v !== 'reale') throw new Error('--modo è finto o reale');
      modo = v;
    } else if (a === '--fasi') {
      const scelte = valore()
        .split(',')
        .map((x) => x.trim().toUpperCase());
      const ignote = scelte.filter((x) => !(FASI as readonly string[]).includes(x));
      if (ignote.length) throw new Error(`fasi sconosciute: ${ignote.join(', ')}`);
      fasi = FASI.filter((f) => scelte.includes(f));
      fasiScelte = true;
    } else if (a === '--solo')
      solo = valore()
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    else if (a === '--out') out = valore();
    else if (a === '--confermo-consumo') confermato = true;
    else throw new Error(`argomento sconosciuto: ${a}`);
  }
  if (modo === 'reale' && !confermato)
    throw new Error('il modo reale consuma l’abbonamento Claude: aggiungi --confermo-consumo');
  // un giro parziale: il cliente (P1), le automazioni scelte e la loro esecuzione
  if (solo && !fasiScelte) fasi = ['P0', 'P1', 'P4', 'P6', 'P9'];
  if (solo && !fasi.includes('P4'))
    throw new Error('--solo sceglie tra le automazioni di P4: tienila nelle fasi');
  return { modo, fasi, out, solo };
}
