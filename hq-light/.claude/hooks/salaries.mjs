// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// È packages/core/src/team/salaries.ts della web, senza i tipi.

/**
 * Stipendi finti degli agenti e risparmio del mese (decisione 583). Nessuno viene pagato: serve a dire quanto sarebbe
 * costata una squadra di persone senior per lo stesso lavoro. Funzioni pure, usate dalla web e dalla versione light.
 */

/** Da dove vengono le cifre: retribuzione annua lorda, colonna «più di 10 anni» di esperienza. */
export const SALARY_SOURCE = {
  label: 'Michael Page, Studi di retribuzione 2026 (Italia)',
  url: 'https://www.qualenergia.it/wp-content/uploads/2026/05/Studi-di-retribuzione-2026-Michael-Page-Italy.pdf',
}         ;

export const SENIOR_SALARIES                          = [
  { slug: 'nick-fury', job: 'Head of digital', yearlyEur: 72_500 },
  { slug: 'charles-xavier', job: 'Executive assistant senior', yearlyEur: 50_000 },
  { slug: 'bruce-wayne', job: 'Marketing analyst senior', yearlyEur: 50_000 },
  { slug: 'tony-stark', job: 'Performance manager senior', yearlyEur: 65_000 },
  { slug: 'oliver-queen', job: 'Media planner senior', yearlyEur: 45_000 },
  { slug: 'wanda-maximoff', job: 'Social media manager senior', yearlyEur: 41_500 },
  { slug: 'kara-danvers', job: 'Digital PR e influencer manager senior', yearlyEur: 47_500 },
  { slug: 'peter-parker', job: 'SEO manager senior', yearlyEur: 55_000 },
  { slug: 'stephen-strange', job: 'Marketing automation specialist senior', yearlyEur: 45_000 },
  { slug: 'giovanni', job: 'CRM manager senior', yearlyEur: 62_500 },
  { slug: 'bruce-banner', job: 'Digital analyst senior', yearlyEur: 65_000 },
  { slug: 'clark-kent', job: 'Customer satisfaction specialist senior', yearlyEur: 35_000 },
  { slug: 'steve-rogers', job: 'Customer service specialist senior', yearlyEur: 40_000 },
  { slug: 'natasha-romanoff', job: 'Amministrazione vendite senior', yearlyEur: 40_000 },
  { slug: 'barry-allen', job: 'Office assistant senior', yearlyEur: 40_000 },
  { slug: 'dinah-lance', job: 'Speaker e voce senior', yearlyEur: 36_000, estimated: true },
  { slug: 'diana-prince', job: 'Traduzioni, profilo senior', yearlyEur: 36_000, estimated: true },
  { slug: 'victor-stone', job: 'Web developer senior', yearlyEur: 50_000 },
  { slug: 'alfred', job: 'Data analyst senior', yearlyEur: 50_000 },
];

const BY_SLUG = new Map(SENIOR_SALARIES.map((s) => [s.slug, s]));

/** Il più alto che si può scrivere: oltre è quasi certamente uno zero di troppo. */
export const SALARY_MAX_EUR = 50_000;

/**
 * Un importo come lo scrive una persona: «5400», «5.400», «5400,50». `null` = campo vuoto, `undefined` = non si capisce
 * o è fuori misura.
 */
export function parseEuro(text        , max = SALARY_MAX_EUR)                            {
  const t = text.replace(/[€\s]/g, '');
  if (!t) return null;
  const plain = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t) ? t.replace(/\./g, '') : t;
  if (!/^\d+([.,]\d{1,2})?$/.test(plain)) return undefined;
  const n = Number(plain.replace(',', '.'));
  return n <= max ? n : undefined;
}

/** Un dodicesimo del lordo annuo, arrotondato ai cento euro. */
export const monthlyOf = (yearlyEur        )         => Math.round(yearlyEur / 1200) * 100;

export const salaryJob = (slug        )         => BY_SLUG.get(slug)?.job ?? 'Professionista senior';

/** Lo stipendio al mese: quello scritto dal Capo, altrimenti quello di partenza. */
export function salaryOf(slug        , custom                                   = {})         {
  const own = Object.hasOwn(custom, slug) ? custom[slug] : undefined;
  return own ?? monthlyOf(BY_SLUG.get(slug)?.yearlyEur ?? 0);
}

/** Quanto costerebbe al mese la squadra intera. */
export const teamSalaryEur = (custom                                   = {})         =>
  SENIOR_SALARIES.reduce((sum, s) => sum + salaryOf(s.slug, custom), 0);

/** Cosa è successo in un mese: lavori consegnati per agente e spesa vera. */

const daysIn = (month        )         => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y          , m          , 0)).getUTCDate();
};
const cents = (n        )         => Math.round(n * 100) / 100;

/**
 * Il risparmio di un mese. Conta lo stipendio solo di chi ha consegnato almeno un lavoro: chi non ha fatto niente non fa
 * risparmiare niente. `today` è il giorno `AAAA-MM-GG` nel fuso dell'agenzia.
 */
export function monthSavings(
  work           ,
  o                                                                                                  ,
)               {
  const running = work.month === o.today.slice(0, 7);
  const share = running ? Number(o.today.slice(8, 10)) / daysIn(work.month) : 1;
  const people = Object.entries(work.runs)
    .filter(([slug, runs]) => runs > 0 && BY_SLUG.has(slug))
    .map(([slug, runs]) => {
      const monthlyEur = salaryOf(slug, o.salaries);
      return { slug, job: salaryJob(slug), monthlyEur, earnedEur: Math.round(monthlyEur * share), runs };
    })
    .sort((a, b) => b.earnedEur - a.earnedEur || b.runs - a.runs || a.slug.localeCompare(b.slug));
  const salariesEur = people.reduce((sum, p) => sum + p.earnedEur, 0);
  const claudeEur = o.claudeMonthlyEur == null ? null : cents(o.claudeMonthlyEur * share);
  const { spentEur } = work;
  return {
    month: work.month,
    running,
    people,
    salariesEur,
    claudeEur,
    spentEur,
    savedEur: cents(salariesEur - spentEur - (claudeEur ?? 0)),
  };
}
