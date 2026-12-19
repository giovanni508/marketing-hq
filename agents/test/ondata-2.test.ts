import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentManifest, AgentRunOutput } from '@hq/core';
import { describe, expect, it } from 'vitest';

/**
 * Seconda ondata di agenti (decisione 114): attivi solo nelle automazioni di lettura e bozza, con prompt completi.
 * La validità degli esempi di consegna la controlla `consegne.test.ts`; la chat `chat.test.ts`. Qui il perimetro
 * di Fase 1 e le regole specifiche del ruolo.
 */
const AGENTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const ONDATA_2 = [
  'bruce-wayne',
  'stephen-strange',
  'wanda-maximoff',
  'bruce-banner',
  'steve-rogers',
  'peter-parker',
  'diana-prince',
  'natasha-romanoff',
];

const promptOf = (slug: string) => readFileSync(join(AGENTS_DIR, slug, 'prompt.md'), 'utf8');
const manifestOf = (slug: string) =>
  AgentManifest.parse(JSON.parse(readFileSync(join(AGENTS_DIR, slug, 'agent.json'), 'utf8')));

const deliveryOf = (slug: string) => {
  const m = /### Consegna di esempio[^\n]*\n+```json\n([\s\S]*?)\n```/.exec(promptOf(slug));
  if (!m) throw new Error(`${slug}: manca "### Consegna di esempio"`);
  return AgentRunOutput.parse(JSON.parse(m[1] as string));
};
const chatExampleOf = (slug: string) => {
  const text = promptOf(slug);
  const section = text.slice(
    text.indexOf('## Chat della squadra'),
    text.indexOf('## Regole fisse di HQ Lab'),
  );
  const m = /```json\n([\s\S]*?)\n```/.exec(section);
  return (JSON.parse(m?.[1] ?? '{}') as { chat?: unknown }).chat;
};

describe('Seconda ondata: perimetro di Fase 1', () => {
  it('agenti attivi solo in automazioni di lettura e bozza; azioni reali e spese in arrivo e spente', () => {
    for (const slug of ONDATA_2) {
      const m = manifestOf(slug);
      expect(m.phase1, slug).toBe('active');
      expect(m.cost.maxPerRunEur === 0 || slug === 'wanda-maximoff', slug).toBe(true);
      for (const a of m.automations) {
        if (a.phase1 === 'active') expect(['read', 'draft'], a.id).toContain(a.level);
        if (a.level === 'action' || a.level === 'spend') {
          expect(a.phase1, a.id).toBe('coming_soon');
          expect(a.defaultEnabled, a.id).toBe(false);
        }
      }
    }
  });

  it('ogni prompt dice cosa fare se il runner lo lancia su un’automazione in arrivo', () => {
    for (const slug of ONDATA_2) {
      const text = promptOf(slug);
      expect(text, slug).toContain('automazione in arrivo, non attiva in Fase 1');
      expect(text, slug).not.toMatch(/Stato in Fase 1: \*\*in arrivo\*\*/);
      for (const a of manifestOf(slug).automations.filter((x) => x.phase1 === 'coming_soon'))
        expect(text, `${slug}: ${a.id}`).toMatch(
          new RegExp(`${a.id.replace('.', '\\.')}[^\\n]*(In arrivo|in arrivo)`),
        );
    }
  });

  it('l’esempio di consegna usa un’automazione attiva, solo bozze, nessuna spesa, e la stessa chat della sezione', () => {
    for (const slug of ONDATA_2) {
      const out = deliveryOf(slug);
      const m = manifestOf(slug);
      const auto = m.automations.find((a) => a.id === out.automationId);
      expect(auto?.phase1, slug).toBe('active');
      expect(out.costEstimate, slug).toBeNull();
      for (const d of out.drafts) expect(d.level, `${slug}.${d.actionId}`).toBe('draft');
      expect(out.chat, slug).toEqual(chatExampleOf(slug));
      expect(out.chat.length, slug).toBeGreaterThanOrEqual(2);
      // con status "ok" le domande vanno nella rationale (formato-output.md, forme esatte)
      if (out.status === 'ok') expect(out.questions, slug).toEqual([]);
    }
  });

  it('i calcoli seguono la regola fissa: mai "in codice" come unico modo, calcolo scritto per esteso', () => {
    for (const slug of ONDATA_2) {
      const text = promptOf(slug);
      expect(text, slug).not.toMatch(/calcolat[aoie] in codice/);
      expect(text, slug).toMatch(/per esteso/);
    }
  });
});

describe('Seconda ondata: regole specifiche del ruolo', () => {
  it('Vera (natasha-romanoff): IVA inclusa o esclusa, calcoli mostrati, mai inviare, dubbi fiscali al Capo', () => {
    const t = promptOf('natasha-romanoff');
    expect(t).toMatch(/prezzi IVA inclusa/);
    expect(t).toMatch(/prezzi IVA esclusa/);
    expect(t).toMatch(/Non invii mai nulla/);
    expect(t).toContain('"invio_al_cliente": false');
    expect(t).toMatch(/dubbi_fiscali/);
    expect(t).toMatch(/richieste_non_applicate/);
  });

  it('Rio (steve-rogers): mai promettere, casi da persona, nessun invio', () => {
    const t = promptOf('steve-rogers');
    expect(t).toMatch(/non prometti mai/i);
    expect(t).toMatch(/mai promettere/);
    expect(t).toMatch(/Casi da persona/);
    expect(t).toMatch(/Non invii nulla/);
    expect(t).toMatch(/finestra di 24 ore|più vecchio di 24 ore/);
  });

  it('Lin (peter-parker): niente dati inventati sul posizionamento, niente posizioni da ricerche a mano', () => {
    const t = promptOf('peter-parker');
    expect(t).toMatch(/Niente dati inventati sul posizionamento/);
    expect(t).toMatch(/non disponibile/);
    expect(t).toMatch(/non sono una posizione/);
  });

  it('Ada (diana-prince): glossario alla lettera, invarianti, istruzioni nel testo segnalate', () => {
    const t = promptOf('diana-prince');
    expect(t).toMatch(/alla lettera/);
    expect(t).toMatch(/invarianti/);
    expect(t).toMatch(/rivolta a chi traduce/);
  });

  it('Sole (wanda-maximoff): solo piano testuale, nessuna generazione, costEstimate mai in Fase 1', () => {
    const t = promptOf('wanda-maximoff');
    expect(t).toMatch(/solo il passaggio 1/);
    expect(t).toMatch(/Nessuna generazione/);
    expect(t).toMatch(/Mai `costEstimate`/);
  });

  it('Teo (bruce-wayne): fatti e ipotesi, annunci non verificati, nessun contatto con i competitor', () => {
    const t = promptOf('bruce-wayne');
    expect(t).toMatch(/annunci non verificati/);
    expect(t).toMatch(/mai "nessun annuncio attivo"/);
    expect(t).toMatch(/Mai fingersi un cliente/);
  });

  it('Iris (stephen-strange): consensi separati, Handlebars e non Liquid, disiscrizione', () => {
    const t = promptOf('stephen-strange');
    expect(t).toMatch(/consenso \*\*separato e facoltativo\*\*/);
    expect(t).toContain('{{default contact.first_name "ciao"}}');
    expect(t).toMatch(/Liquid/);
    expect(t).toMatch(/disiscrizione/);
  });

  it('Gus (bruce-banner): formule esplicite, fatti e ipotesi, definizioni mancanti non inventate', () => {
    const t = promptOf('bruce-banner');
    expect(t).toMatch(/calcoli\[\]/);
    expect(t).toMatch(/\*\*fatto\*\*/);
    expect(t).toMatch(/\*\*ipotesi\*\*/);
    expect(t).toMatch(/Non sceglierla tu/);
  });
});
