import {
  CLASSIFICATION_AUTO_APPLY_THRESHOLD,
  DEFAULT_TAXONOMY,
  type SectorNode,
  sectorId,
  WORKSPACE_IDS,
} from '@hq/core';
import { pilotClient, sectors } from '@hq/core/fixtures';
import { describe, expect, it } from 'vitest';
import { HeuristicClassifier } from '../src/index.ts';

const h = new HeuristicClassifier();
const WS = WORKSPACE_IDS.salesProcess;
const primary = (r: Awaited<ReturnType<typeof h.classify>>) => r.sectors.find((s) => s.isPrimary);

describe('HeuristicClassifier', () => {
  it('cliente pilota (palestra): fitness sopra la soglia', async () => {
    const r = await h.classify(
      {
        name: pilotClient.name,
        website: pilotClient.website,
        description: pilotClient.description,
        services: pilotClient.services,
      },
      sectors,
    );
    expect(primary(r)?.slug).toBe('fitness');
    expect(primary(r)?.confidence).toBeGreaterThanOrEqual(CLASSIFICATION_AUTO_APPLY_THRESHOLD);
  });

  it('un caso per ogni foglia della tassonomia di partenza', async () => {
    const cases: Record<string, { name: string; description: string; services?: string[] }> = {
      bar: {
        name: 'Bar Centrale',
        description: 'Caffetteria con colazione, brioche e aperitivo con cocktail.',
        services: ['Happy hour', 'Colazioni'],
      },
      ristoranti: {
        name: 'Trattoria Da Mario',
        description: 'Ristorante di cucina tipica, prenotazione tavolo online, menu degustazione dello chef.',
      },
      pizzerie: {
        name: 'Pizzeria Napoli',
        description: 'Pizza cotta nel forno a legna, impasto a lunga lievitazione, pizze da asporto.',
        services: ['Pizza', 'Asporto'],
      },
      fitness: {
        name: 'Fit Club',
        description: 'Palestra con sala pesi, corsi di gruppo e personal training.',
        services: ['Abbonamento palestra', 'Crossfit'],
      },
      osteopatia: {
        name: 'Studio Osteopatia Verdi',
        description: 'Osteopata e fisioterapista: mal di schiena, cervicale, terapia manuale.',
        services: ['Osteopatia', 'Fisioterapia'],
      },
      estetica: {
        name: 'Beauty Lab',
        description:
          'Centro estetico: trattamenti viso, epilazione, manicure e massaggi con estetista qualificata.',
        services: ['Epilazione', 'Manicure'],
      },
      'moda-e-accessori': {
        name: 'Boutique Aurora',
        description: 'Abbigliamento donna, nuova collezione di borse, scarpe e accessori moda.',
        services: ['Moda donna'],
      },
      orologi: {
        name: 'Tempo Prezioso',
        description: 'Orologi di lusso: cronografo, automatico, cinturino in pelle. Segnatempo svizzeri.',
        services: ['Orologi'],
      },
      'energia-e-fotovoltaico': {
        name: 'SolEnergia',
        description:
          'Impianto fotovoltaico con batterie di accumulo, pannelli solari e pompa di calore. Meno bolletta.',
        services: ['Fotovoltaico'],
      },
      finanza: {
        name: 'Patrimonio Plus',
        description: 'Consulenza finanziaria indipendente: investimenti, risparmio, mutuo e pensione.',
        services: ['Consulente finanziario'],
      },
      formazione: {
        name: 'Academy Pro',
        description: 'Formazione professionale: corsi, masterclass e webinar con certificazione.',
        services: ['Corso di formazione', 'Masterclass'],
      },
      riparazioni: {
        name: 'Autofficina Bianchi',
        description: 'Officina meccanica: tagliando, revisione, pneumatici, freni e cambio olio.',
        services: ['Tagliando', 'Gomme'],
      },
      carrozzerie: {
        name: 'Carrozzeria Moderna',
        description:
          'Carrozzeria: verniciatura, ammaccature da grandine, raddrizzatura e riparazione carrozzeria dopo sinistro.',
        services: ['Verniciatura'],
      },
    };
    for (const [slug, c] of Object.entries(cases)) {
      const r = await h.classify(
        { name: c.name, description: c.description, services: c.services ?? [] },
        sectors,
      );
      expect(primary(r)?.slug, slug).toBe(slug);
      expect(primary(r)?.confidence, slug).toBeGreaterThanOrEqual(CLASSIFICATION_AUTO_APPLY_THRESHOLD);
    }
    // la tassonomia di partenza è tutta coperta
    expect(Object.keys(cases).sort()).toEqual(
      DEFAULT_TAXONOMY.flatMap((r) => r.children.map((c) => c.slug))
        .filter((s) => s in cases)
        .sort(),
    );
  });

  it('più settori: palestra con e-commerce di integratori', async () => {
    const r = await h.classify(
      {
        name: 'Iron Gym',
        description:
          'Palestra con sala pesi e personal training. Negozio online di integratori con spedizione gratuita e carrello.',
        services: ['Abbonamento palestra', 'Shop online'],
      },
      sectors,
    );
    expect(r.sectors.map((s) => s.slug)).toEqual(['fitness', 'e-commerce']);
    expect(r.sectors[1]?.isPrimary).toBe(false);
  });

  it('un padre non si somma ai figli', async () => {
    const r = await h.classify(
      {
        name: 'Orologi Online',
        description: 'Negozio online di orologi: cronografo, quarzo, cinturino. Spedizione gratuita.',
      },
      sectors,
    );
    expect(r.sectors.map((s) => s.slug)).toContain('orologi');
    expect(r.sectors.map((s) => s.slug)).not.toContain('e-commerce');
  });

  it('profilo generico: nessun settore, quindi serve una persona', async () => {
    const r = await h.classify(
      { name: 'Studio Bianchi', description: 'Soluzioni su misura per te.' },
      sectors,
    );
    expect(r.sectors).toEqual([]);
  });

  it('profilo ambiguo: confidenza sotto la soglia', async () => {
    const r = await h.classify(
      { name: 'Centro Benessere Sole', description: 'Massaggi, osteopata e una piccola palestra.' },
      sectors,
    );
    expect(primary(r)).toBeDefined();
    expect(primary(r)?.confidence).toBeLessThan(CLASSIFICATION_AUTO_APPLY_THRESHOLD);
  });

  it('ignora accenti, maiuscole e punteggiatura; parole intere (bar non è "barca")', async () => {
    const a = await h.classify({ name: 'CAFFÈ & BAR', description: 'APERITIVO e cocktail!' }, sectors);
    expect(primary(a)?.slug).toBe('bar');
    const b = await h.classify({ name: 'Noleggio barche', description: 'Gite in barca e banco' }, sectors);
    expect(b.sectors.map((s) => s.slug)).not.toContain('bar');
  });

  it('usa testo del sito e annunci, e conta meno le ripetizioni', async () => {
    const withSite = await h.classify(
      {
        name: 'Studio Verdi',
        websiteText:
          'Osteopatia e fisioterapia a Milano. Osteopata specializzato in mal di schiena e terapia manuale.',
      },
      sectors,
    );
    expect(primary(withSite)?.slug).toBe('osteopatia');
    const once = await h.classify({ name: 'X', description: 'palestra' }, sectors);
    const spam = await h.classify({ name: 'X', description: 'palestra '.repeat(50) }, sectors);
    expect(primary(spam)?.confidence ?? 0).toBeLessThan(0.8);
    expect(primary(spam)?.confidence ?? 0).toBeGreaterThan(primary(once)?.confidence ?? 1);
  });

  it('settori aggiunti dalla UI: parole ricavate da nome e descrizione', async () => {
    const custom: SectorNode = {
      id: sectorId(WS, 'riprese-con-droni'),
      workspaceId: WS,
      slug: 'riprese-con-droni',
      name: 'Riprese con droni',
      parentId: null,
      description: 'Fotografia aerea e video con droni',
    };
    const r = await h.classify(
      {
        name: 'SkyView',
        description: 'Riprese aeree con droni per eventi e immobili, fotografia aerea.',
        services: ['Riprese con droni'],
      },
      [...sectors, custom],
    );
    expect(primary(r)?.slug).toBe('riprese-con-droni');
  });
});
