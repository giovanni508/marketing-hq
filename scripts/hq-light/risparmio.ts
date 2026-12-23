/**
 * HQ Light: quanto sarebbe costata una squadra di persone senior per il lavoro di un mese (decisione 583).
 *
 *   node risparmio.mjs            il mese in corso
 *   node risparmio.mjs 2026-12    un altro mese
 *
 * Il conto è quello della web (`monthSavings`). Chi ha consegnato si legge in `registro/AAAA-MM-GG.md` e nei nomi delle
 * bozze del mese, la spesa nelle bozze eseguite, stipendi diversi e abbonamenti Claude in `memoria/squadra.md`. Legge e
 * basta: non scrive e non manda niente.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type MonthSavings,
  monthSavings,
  parseEuro,
  SALARY_SOURCE,
} from '../../packages/core/src/team/salaries.ts';

/** Gli eroi, dal catalogo: li scrive il generatore. */
declare const EROI: ReadonlyArray<{ slug: string; nome: string }>;

const norma = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

function slugDi(nome: string): string | null {
  const n = norma(nome);
  // nel registro la Regia può firmarsi così
  if (n === 'regia') return 'nick-fury';
  return EROI.find((e) => norma(e.nome) === n)?.slug ?? null;
}

const elenco = (cartella: string): string[] => {
  try {
    return readdirSync(cartella);
  } catch {
    return [];
  }
};
const leggi = (file: string): string => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

const ANDATA_MALE = /fallit|non[ -]riuscit/i;
const CONSEGNATO = /\b(?:pront|finit|consegnat|eseguit|completat|programmat)/i;
const NON_CONSEGNATO =
  /\b(?:partit|inizi|cominci|saltat|ferm[ao]|fermat|annullat|eliminat|bloccat|domanda|in corso)/i;
/** Una riga del registro che racconta un lavoro arrivato in fondo, non uno partito, saltato o fermo. */
export const consegna = (testo: string): boolean =>
  !ANDATA_MALE.test(testo) && (CONSEGNATO.test(testo) || !NON_CONSEGNATO.test(testo));

/** Quanti lavori ha consegnato ogni agente nel mese. */
export function lavori(cartella: string, mese: string): Record<string, number> {
  const righe: Record<string, number> = {};
  for (const f of elenco(join(cartella, 'registro'))) {
    if (!f.startsWith(`${mese}-`) || !/^\d{4}-\d{2}-\d{2}\.md$/.test(f)) continue;
    for (const riga of leggi(join(cartella, 'registro', f)).split(/\r?\n/)) {
      const m = /^\s*[-*]\s*\d{1,2}[:.]\d{2}\s*[·|]\s*@?([^·|]+?)\s*[·|]\s*(.+)$/.exec(riga);
      const slug = m ? slugDi(m[1] as string) : null;
      if (slug && consegna(m?.[2] as string)) righe[slug] = (righe[slug] ?? 0) + 1;
    }
  }
  // chi ha lasciato una bozza ha consegnato, anche se si è dimenticato la riga
  const bozze: Record<string, number> = {};
  for (const f of elenco(join(cartella, 'bozze'))) {
    const slug = f.startsWith(`${mese}-`) ? slugDi(/^\d{4}-\d{2}-\d{2}-([^-.]+)/.exec(f)?.[1] ?? '') : null;
    if (slug) bozze[slug] = (bozze[slug] ?? 0) + 1;
  }
  for (const [slug, n] of Object.entries(bozze)) righe[slug] = Math.max(righe[slug] ?? 0, n);
  return righe;
}

const campo = (bozza: string, nome: string): string =>
  new RegExp(`^${nome}:[ \\t]*(.*)$`, 'm').exec(bozza.split(/^---[ \t]*$/m)[1] ?? '')?.[1]?.trim() ?? '';

/** Quanto è costato davvero ciò che è stato eseguito nel mese. */
export function spesa(cartella: string, mese: string): number {
  let totale = 0;
  for (const f of elenco(join(cartella, 'bozze'))) {
    if (!f.endsWith('.md') || f.startsWith('_')) continue;
    const testo = leggi(join(cartella, 'bozze', f));
    if (campo(testo, 'stato') !== 'eseguita' || !campo(testo, 'eseguita_il').startsWith(mese)) continue;
    totale += parseEuro(campo(testo, 'costo_stimato_eur'), 1_000_000) ?? 0;
  }
  return Math.round(totale * 100) / 100;
}

/** Quello che il Capo ha detto a voce: l'ultima riga scritta vale più delle altre. */
export function impostazioni(cartella: string): {
  stipendi: Record<string, number>;
  claude: number | null;
} {
  const testo = leggi(join(cartella, 'memoria', 'squadra.md'));
  const cifra = (s: string | undefined, max?: number) =>
    parseEuro((s ?? '').replace(/[.,]+$/, ''), max) ?? null;
  const stipendi: Record<string, number> = {};
  for (const m of testo.matchAll(/stipendio di\s+(\p{L}+)\s*:\s*(\d[\d.,]*)/giu)) {
    const slug = slugDi(m[1] as string);
    const n = cifra(m[2]);
    if (slug && n !== null) stipendi[slug] = n;
  }
  const claude = [...testo.matchAll(/abbonament[oi] claude\s*:\s*(\d[\d.,]*)/gi)].at(-1);
  return { stipendi, claude: cifra(claude?.[1], 100_000) };
}

const euro = (n: number): string =>
  `${n.toLocaleString('it-IT', {
    useGrouping: 'always',
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })} €`;
const nomeMese = (mese: string): string =>
  new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${mese}-15T00:00:00Z`),
  );

export function risparmio(cartella: string, mese: string, oggi: string): MonthSavings {
  const { stipendi, claude } = impostazioni(cartella);
  return monthSavings(
    { month: mese, runs: lavori(cartella, mese), spentEur: spesa(cartella, mese) },
    { salaries: stipendi, claudeMonthlyEur: claude, today: oggi },
  );
}

/** Il conto come lo legge il Capo. */
export function racconta(r: MonthSavings, oggi: string): string {
  const quando = `${nomeMese(r.month)}${r.running ? `, fino al ${Number(oggi.slice(8, 10))}` : ''}`;
  if (r.people.length === 0)
    return `${quando}: nel registro non c'è nessun lavoro consegnato, quindi non c'è ancora un risparmio da contare.`;
  const uno = r.people.length === 1;
  return [
    `Risparmio di ${quando}: ${euro(r.savedEur)}`,
    '',
    `${uno ? 'Una persona senior' : `${r.people.length} persone senior`}, per lo stesso lavoro: ${euro(r.salariesEur)}`,
    ...r.people.map((p) => {
      const nome = EROI.find((e) => e.slug === p.slug)?.nome ?? p.slug;
      return `- ${nome}, ${p.job}: ${euro(p.earnedEur)} (${p.runs === 1 ? '1 lavoro' : `${p.runs} lavori`})`;
    }),
    `Servizi a consumo: ${euro(r.spentEur)}`,
    `Abbonamenti Claude: ${r.claudeEur === null ? 'non indicati' : euro(r.claudeEur)}`,
    '',
    `È un confronto, non una spesa. Cifre lorde da ${SALARY_SOURCE.label}: ${SALARY_SOURCE.url}`,
  ].join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const adesso = new Date();
  const due = (n: number) => String(n).padStart(2, '0');
  const oggi = `${adesso.getFullYear()}-${due(adesso.getMonth() + 1)}-${due(adesso.getDate())}`;
  const mese = process.argv[2] ?? oggi.slice(0, 7);
  if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(mese) || mese > oggi.slice(0, 7)) {
    console.log('Scrivi il mese così: node risparmio.mjs 2026-12. Vale il mese in corso o uno passato.');
    process.exitCode = 1;
  } else console.log(racconta(risparmio(dirname(fileURLToPath(import.meta.url)), mese, oggi), oggi));
}
