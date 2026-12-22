import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_CATALOG, CHAT_AGENT_TEXT_MAX, CHAT_AGENT_TEXT_TARGET } from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * Difetti visti con Opus 5.6 e confermati da Giovanni (decisione 498): testi stringati e difficili da seguire, limiti
 * superati, conti sbagliati. Le regole dei prompt che li causavano non devono tornare.
 */
const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SLUGS = AGENT_CATALOG.map((a) => a.slug);
const leggi = (slug: string, file: string) => readFileSync(join(AGENTS_DIR, slug, file), 'utf8');
/** Ciò che è scritto solo per quell'agente, senza le regole comuni in fondo. */
const proprio = (slug: string) => leggi(slug, 'prompt.md').split('## Regole fisse di HQ Lab')[0] ?? '';

/** Regole che tagliano la grammatica per brevità: davano appunti invece di testi. */
const BREVITA = [
  /frasi (?:brevi|corte)/gi,
  /\bin (?:una|due|tre|\d+) rig(?:a|he)\b/gi,
  /(?:si legge|leggibile) in \d+ (?:minuti|secondi)/gi,
];
/** Qui la brevità è il formato: i testi di Eco si ascoltano, la prima sezione del briefing di Mira è una riga. */
const FORMATO_VERO: Record<string, RegExp> = {
  'dinah-lance': /^frasi brevi$/i,
  'charles-xavier': /^in una riga$/i,
};

describe('Stile dei prompt', () => {
  it('nessuna regola che chiede frasi corte o un numero di righe, dove non è un vero formato', () => {
    const trovate: string[] = [];
    for (const slug of SLUGS)
      for (const re of BREVITA)
        for (const m of proprio(slug).matchAll(re))
          if (!FORMATO_VERO[slug]?.test(m[0])) trovate.push(`${slug}: «${m[0]}»`);
    expect(trovate).toEqual([]);
  });

  it('i conti si scrivono per esteso: nessun prompt o manifest chiede di farli «in codice»', () => {
    for (const slug of SLUGS)
      for (const file of ['prompt.md', 'agent.json'])
        expect(leggi(slug, file), `${slug}/${file}`).not.toMatch(/\bin codice\b/i);
  });

  it('Iris: in pagina «non è incluso» si scrive solo con una fonte', () => {
    expect(proprio('stephen-strange')).toMatch(
      /Cosa \*\*non\*\* è incluso si scrive solo se lo dicono listino, scheda o brief/,
    );
  });
});

describe('Limiti rigidi: a quanto puntare', () => {
  // «entro 45 caratteri (punta a circa 30)», «al massimo 40 battute, punta a circa 28», «15 secondi (punta a circa 10»
  const PUNTA = /(\d+)(?: [a-zà-ù]+){0,2}(?:,| \() ?punta a (?:circa )?(\d+)/g;
  const obiettivi = (slug: string) => [...proprio(slug).matchAll(PUNTA)].map((m) => [m[0], m[1], m[2]]);

  it('la chat lo dice a tutti e 19', () => {
    for (const slug of SLUGS)
      expect(proprio(slug), slug).toContain(
        `al massimo ${CHAT_AGENT_TEXT_MAX} caratteri ciascuno, punta a circa ${CHAT_AGENT_TEXT_TARGET}`,
      );
  });

  it('sempre circa il 70% del massimo', () => {
    for (const slug of SLUGS)
      for (const [testo, massimo, punta] of obiettivi(slug)) {
        const quota = Number(punta) / Number(massimo);
        expect(quota, `${slug}: «${testo}»`).toBeGreaterThan(0.64);
        expect(quota, `${slug}: «${testo}»`).toBeLessThan(0.76);
      }
  });

  it('i limiti che una piattaforma taglia davvero hanno il loro obiettivo', () => {
    const di = (slug: string) => obiettivi(slug).map(([, massimo, punta]) => `${massimo}/${punta}`);
    // oggetto e anteprima delle email; promessa, titolo e testo in immagine degli annunci
    expect(di('stephen-strange')).toEqual(expect.arrayContaining(['45/30', '90/60']));
    expect(di('tony-stark')).toEqual(expect.arrayContaining(['125/90', '40/28', '7/5']));
    // battuta al telefono (secondi) e titolo di un post su Google
    expect(di('dinah-lance')).toContain('15/10');
    expect(di('peter-parker')).toContain('58/40');
  });
});
