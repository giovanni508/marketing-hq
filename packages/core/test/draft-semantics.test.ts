import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type ActionSpec,
  budgetRebalanceIssues,
  checkDraftSemantics,
  checkPayload,
  type SpendPricer,
} from '../src/index.ts';

const ROOT = fileURLToPath(new URL('../../../agents/', import.meta.url));
const action = (key: string): ActionSpec => {
  const [agent, id] = key.split('.') as [string, string];
  const j = JSON.parse(readFileSync(`${ROOT}${agent}/agent.json`, 'utf8'));
  return j.actions.find((a: ActionSpec) => a.id === id);
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** Listino finto: flux 0,03 a immagine, kling 0,40 a clip, eleven 0,08 ogni 1000 caratteri, il resto sconosciuto. */
const pricer: SpendPricer = (q) => {
  if (q.model === 'flux-kontext-pro-t2i') return { eur: 0.03 * (q.count ?? 1), unverified: true };
  if (q.model === 'kling-v2.1-pro-i2v') return { eur: 0.4 * (q.count ?? 1), unverified: true };
  if (q.model === 'eleven_multilingual_v2')
    return { eur: 0.08 * ((q.characters ?? 0) / 1000), unverified: true };
  return { eur: null, unverified: true };
};

const modifica = (over: Record<string, unknown> = {}) => ({
  livello: 'campagna',
  id: '120200000001',
  nome: 'Estate',
  campagna: 'Estate',
  tipo_budget: 'giornaliero',
  prima_eur: 20,
  dopo_eur: 24,
  variazione_percentuale: 20,
  in_apprendimento: false,
  metriche: { periodo: 'ultimi 14 giorni', spesa_eur: 100, risultati: 10 },
  motivo: 'CPA più basso',
  ...over,
});
const ribil = (mods: unknown[], net: number) => ({
  periodo_analisi: { da: '2026-12-01', a: '2026-12-14', fonte: 'Insight Meta' },
  modifiche: mods,
  variazione_netta_giornaliera_eur: net,
  budget_mensile: { tetto_eur: 1000, speso_eur: 300, proiezione_eur: 800 },
  effetto_atteso: 'ipotesi',
  istruzioni_operatore: ['Apri Gestione inserzioni'],
});

describe('ribilanciamento-budget: la variazione si ricalcola in codice', () => {
  const a = action('oliver-queen.ribilanciamento-budget');
  const check = (p: unknown) => checkDraftSemantics(a, p as never, { stage: 'creazione' }).issues.join(' | ');

  it('una modifica coerente passa (schema compreso)', () => {
    const p = ribil([modifica()], 4);
    expect(checkPayload(a, p as never)).toEqual([]);
    expect(check(p)).toBe('');
  });

  it('20 → 100 € dichiarato +20%: il payload passa lo schema ma è rifiutato (reale +400%)', () => {
    const p = ribil([modifica({ prima_eur: 20, dopo_eur: 100, variazione_percentuale: 20 })], 80);
    expect(checkPayload(a, p as never)).toEqual([]);
    const msg = check(p);
    expect(msg).toMatch(/oltre il limite di ±50%/);
    expect(msg).toMatch(/dichiarata 20%/);
  });

  it('prima_eur = 0: rifiutato, da 0 non si calcola una variazione', () => {
    expect(check(ribil([modifica({ prima_eur: 0, dopo_eur: 10, variazione_percentuale: 50 })], 10))).toMatch(
      /prima_eur deve essere maggiore di 0/,
    );
  });

  it('il limite è ±50% sul valore reale, in aumento e in diminuzione', () => {
    expect(check(ribil([modifica({ prima_eur: 20, dopo_eur: 30, variazione_percentuale: 50 })], 10))).toBe(
      '',
    );
    expect(check(ribil([modifica({ prima_eur: 20, dopo_eur: 10, variazione_percentuale: -50 })], -10))).toBe(
      '',
    );
    // 20 → 9,9 = -50,5%, anche se dichiarato -50
    expect(
      check(ribil([modifica({ prima_eur: 20, dopo_eur: 9.9, variazione_percentuale: -50 })], -10.1)),
    ).toMatch(/oltre il limite/);
  });

  it('percentuale dichiarata diversa da quella reale: rifiutata; arrotondamento piccolo: ammesso', () => {
    expect(check(ribil([modifica({ prima_eur: 20, dopo_eur: 24, variazione_percentuale: 10 })], 4))).toMatch(
      /variazione_percentuale dichiarata 10%/,
    );
    expect(check(ribil([modifica({ prima_eur: 30, dopo_eur: 40, variazione_percentuale: 33.3 })], 10))).toBe(
      '',
    );
  });

  it('la variazione netta dichiarata deve essere la somma delle modifiche', () => {
    const mods = [
      modifica({ prima_eur: 20, dopo_eur: 24, variazione_percentuale: 20 }),
      modifica({ id: '120200000002', prima_eur: 30, dopo_eur: 27, variazione_percentuale: -10 }),
    ];
    expect(check(ribil(mods, 1))).toBe('');
    expect(check(ribil(mods, 4))).toMatch(/variazione_netta_giornaliera_eur dichiarata 4 € ma la somma/);
    expect(budgetRebalanceIssues(ribil(mods, 1) as never)).toEqual([]);
  });
});

describe('spese con voci di costo: tetto, conteggi e ricalcolo dal listino', () => {
  const pkg = { titolo: 'Pacchetto', stato: 'in-approvazione' };
  const statiche = (over: Record<string, unknown> = {}) => ({
    idVarianti: ['V1', 'V2'],
    formati: ['1080x1350', '1080x1920'],
    immagini: 4,
    servizio: 'muapi',
    modello: 'flux-kontext-pro-t2i',
    pacchetto: pkg,
    ...over,
  });

  it('creativita-statiche: costo dal listino (4 × 0,03 = 0,12) e conteggio immagini ricalcolato', () => {
    const a = action('tony-stark.creativita-statiche');
    expect(checkPayload(a, statiche() as never)).toEqual([]);
    const ok = checkDraftSemantics(a, statiche() as never, {
      stage: 'creazione',
      estimatedCostEur: 0.12,
      pricer,
    });
    expect(ok).toMatchObject({ issues: [], costEur: 0.12, costUnknown: false });
    const bad = checkDraftSemantics(a, statiche({ immagini: 6 }) as never, {
      stage: 'creazione',
      estimatedCostEur: 0.12,
      pricer,
    });
    expect(bad.issues.join(' ')).toMatch(/immagini dichiarate 6 ma varianti × formati = 2 × 2 = 4/);
  });

  it('una stima dichiarata più bassa del listino è rifiutata; più alta è ammessa (il costo salvato è quello del listino)', () => {
    const a = action('tony-stark.creativita-statiche');
    const low = checkDraftSemantics(a, statiche() as never, {
      stage: 'creazione',
      estimatedCostEur: 0.02,
      pricer,
    });
    expect(low.issues.join(' ')).toMatch(/sotto quello ricalcolato/);
    const high = checkDraftSemantics(a, statiche() as never, {
      stage: 'creazione',
      estimatedCostEur: 0.2,
      pricer,
    });
    expect(high).toMatchObject({ issues: [], costEur: 0.12 });
  });

  it('fuori tetto (cost.maxEur) rifiutata alla creazione, all’approvazione e all’esecuzione', () => {
    const a = action('tony-stark.creativita-statiche'); // tetto 2,5 €
    const big: SpendPricer = () => ({ eur: 3, unverified: false });
    for (const stage of ['creazione', 'approvazione', 'esecuzione'] as const) {
      const r = checkDraftSemantics(a, statiche() as never, { stage, estimatedCostEur: 3, pricer: big });
      expect(r.issues.join(' ')).toMatch(/fuori tetto/);
    }
  });

  it('modello fuori listino: stima sconosciuta (conferma del Capo), si usa la stima dichiarata e vale il tetto', () => {
    const a = action('tony-stark.creativita-statiche');
    const p = statiche({ modello: 'modello-nuovo' });
    const r = checkDraftSemantics(a, p as never, { stage: 'creazione', estimatedCostEur: 0.5, pricer });
    expect(r).toMatchObject({ issues: [], costEur: 0.5, costUnknown: true });
    const over = checkDraftSemantics(a, p as never, { stage: 'creazione', estimatedCostEur: 9, pricer });
    expect(over.issues.join(' ')).toMatch(/fuori tetto/);
    const none = checkDraftSemantics(a, p as never, { stage: 'creazione', estimatedCostEur: null, pricer });
    expect(none.issues.join(' ')).toMatch(/non è determinabile/);
  });

  it('senza listino (nessun pricer) il costo è sconosciuto ma il tetto vale lo stesso', () => {
    const a = action('tony-stark.creativita-statiche');
    const r = checkDraftSemantics(a, statiche() as never, { stage: 'approvazione', estimatedCostEur: 5 });
    expect(r.costUnknown).toBe(true);
    expect(r.issues.join(' ')).toMatch(/fuori tetto/);
  });

  it('script-video-ads: somma dei costi per voce = estimatedCostEur, tetto 10 € sul totale', () => {
    const a = action('tony-stark.script-video-ads');
    const gen = (cost: number, model = 'kling-v2.1-pro-i2v') => ({
      scene: [1],
      modello: model,
      prompt: 'p',
      durata_secondi: 5,
      costo_stimato_eur: cost,
    });
    const p = (gens: unknown[]) => ({ servizio: 'muapi', generazioni: gens });
    const ok = checkDraftSemantics(a, p([gen(0.4), gen(0.4)]) as never, {
      stage: 'creazione',
      estimatedCostEur: 0.8,
      pricer,
    });
    expect(ok).toMatchObject({ issues: [], costEur: 0.8 });
    const mismatch = checkDraftSemantics(a, p([gen(0.4), gen(0.4)]) as never, {
      stage: 'creazione',
      estimatedCostEur: 0.5,
      pricer: undefined,
    });
    expect(mismatch.issues.join(' ')).toMatch(/non è la somma dei costi per voce/);
    // tre clip da 4 € dichiarate (modello sconosciuto): 12 € > 10 €
    const over = checkDraftSemantics(a, p([gen(4, 'x'), gen(4, 'x'), gen(4, 'x')]) as never, {
      stage: 'creazione',
      estimatedCostEur: 12,
      pricer,
    });
    expect(over.issues.join(' ')).toMatch(/fuori tetto/);
    expect(over.costUnknown).toBe(true);
  });

  it('produzione-reel: stesso calcolo sulle clip', () => {
    const a = action('kara-danvers.produzione-reel');
    const p = {
      servizio: 'muapi',
      generazioni: [
        { scena: 1, modello: 'kling-v2.1-pro-i2v', prompt: 'p', durata_secondi: 5, costo_stimato_eur: 0.4 },
      ],
    };
    expect(
      checkDraftSemantics(a, p as never, { stage: 'creazione', estimatedCostEur: 0.4, pricer }),
    ).toMatchObject({
      issues: [],
      costEur: 0.4,
    });
  });

  it('visual-e-caption: foto del cliente a 0 €, immagini generate ricalcolate, tetto 5 €', () => {
    const a = action('wanda-maximoff.visual-e-caption');
    const c = (visual: unknown, cost: number) => ({ itemRef: 'it1', visual, costo_stimato_eur: cost });
    const p = {
      servizio: 'muapi',
      contenuti: [
        c(
          {
            fonte: 'foto-cliente',
            formato: '1080x1350',
            immagini: 1,
            materiali_drive: ['drive://01_x/a.jpg'],
          },
          0,
        ),
        c(
          {
            fonte: 'generata',
            formato: '1080x1350',
            immagini: 3,
            modello: 'flux-kontext-pro-t2i',
            prompt: 'p',
          },
          0.09,
        ),
      ],
    };
    expect(
      checkDraftSemantics(a, p as never, { stage: 'creazione', estimatedCostEur: 0.09, pricer }),
    ).toMatchObject({
      issues: [],
      costEur: 0.09,
    });
    const lie = clone(p);
    lie.contenuti[0] = c({ fonte: 'foto-cliente', formato: '1080x1350', immagini: 1 }, 1);
    expect(
      checkDraftSemantics(a, lie as never, {
        stage: 'creazione',
        estimatedCostEur: 1.09,
        pricer,
      }).issues.join(' '),
    ).toMatch(/usa solo foto del cliente/);
  });

  it('voiceover: i caratteri si ricontano dallo script; costo dal listino; tetto 1 €', () => {
    const a = action('dinah-lance.voiceover');
    const script = 'Ciao a tutti. '.repeat(10).trim();
    const p = (n: number, model = 'eleven_multilingual_v2') => ({ script, caratteri: n, modello: model });
    const n = [...script].length;
    expect(
      checkDraftSemantics(a, p(n) as never, { stage: 'creazione', estimatedCostEur: 0.02, pricer }),
    ).toMatchObject({
      issues: [],
    });
    expect(
      checkDraftSemantics(a, p(n + 1) as never, {
        stage: 'creazione',
        estimatedCostEur: 0.02,
        pricer,
      }).issues.join(' '),
    ).toMatch(/caratteri dichiarati/);
    // 20.000 caratteri a 0,08/1000 = 1,6 € > 1 €
    const long = { script: 'a'.repeat(20000), caratteri: 20000, modello: 'eleven_multilingual_v2' };
    expect(
      checkDraftSemantics(a, long as never, {
        stage: 'creazione',
        estimatedCostEur: 1.6,
        pricer,
      }).issues.join(' '),
    ).toMatch(/fuori tetto/);
  });

  it('vocali-lead: caratteri per vocale e caratteri_totali ricalcolati', () => {
    const a = action('dinah-lance.vocali-lead');
    const v = (testo: string, caratteri: number) => ({ testo, caratteri });
    const p = (vocali: unknown[], tot: number) => ({
      modello: 'eleven_multilingual_v2',
      vocali,
      caratteri_totali: tot,
    });
    const ok = checkDraftSemantics(a, p([v('Ciao Anna', 9), v('Buongiorno', 10)], 19) as never, {
      stage: 'creazione',
      estimatedCostEur: 0.01,
      pricer,
    });
    expect(ok.issues).toEqual([]);
    const bad = checkDraftSemantics(a, p([v('Ciao Anna', 8), v('Buongiorno', 10)], 20) as never, {
      stage: 'creazione',
      estimatedCostEur: 0.01,
      pricer,
    });
    expect(bad.issues.join(' ')).toMatch(/vocale 1: caratteri dichiarati 8 ma il testo ne ha 9/);
    expect(bad.issues.join(' ')).toMatch(/caratteri_totali dichiarati 20 ma la somma dei vocali è 19/);
  });

  it('azioni di spesa senza voci note: vale comunque il tetto dell’azione', () => {
    const a = {
      id: 'altra',
      level: 'spend',
      cost: { service: 'muapi', unit: 'image', maxEur: 2 },
    } as ActionSpec;
    expect(checkDraftSemantics(a, {}, { stage: 'creazione', estimatedCostEur: 3 }).issues.join(' ')).toMatch(
      /fuori tetto/,
    );
    expect(checkDraftSemantics(a, {}, { stage: 'creazione', estimatedCostEur: 1 }).issues).toEqual([]);
  });

  it('dopo la creazione il costo del payload non può superare la stima salvata sulla bozza', () => {
    const a = action('tony-stark.creativita-statiche');
    const r = checkDraftSemantics(a, statiche({ idVarianti: ['V1', 'V2', 'V3'], immagini: 6 }) as never, {
      stage: 'approvazione',
      estimatedCostEur: 0.12,
      pricer,
    });
    expect(r.issues.join(' ')).toMatch(/supera la stima salvata/);
  });
});

describe('revisione di backend 4: tolleranze e arrotondamenti', () => {
  it('ribilanciamento: 0,1 punti di scarto sono ammessi anche con la virgola mobile (50 − 49,9 = 0,10000000000000142)', () => {
    const one = (prima: number, dopo: number, v: number) =>
      budgetRebalanceIssues(
        ribil(
          [modifica({ prima_eur: prima, dopo_eur: dopo, variazione_percentuale: v })],
          dopo - prima,
        ) as never,
      );
    expect(one(20, 30, 49.9)).toEqual([]);
    expect(one(20, 30, 50.1)).toEqual([]);
    expect(one(0.3, 0.45, 49.9)).toEqual([]);
    expect(one(20, 30, 49.89).join(' ')).toMatch(/dichiarata 49,89%/);
    // la tolleranza sulla percentuale dichiarata non allarga il limite del ±50% reale
    expect(one(20, 30.02, 50).join(' ')).toMatch(/oltre il limite/);
  });

  it('il tetto si confronta con il costo non arrotondato: 10,004 € non sta sotto 10 €', () => {
    const a = action('tony-stark.script-video-ads'); // tetto 10 €
    const half: SpendPricer = () => ({ eur: 5.002, unverified: true });
    const gen = { scene: [1], modello: 'k', prompt: 'p', durata_secondi: 5, costo_stimato_eur: 5 };
    const p = { servizio: 'muapi', generazioni: [gen, { ...gen, scene: [2] }] };
    for (const stage of ['creazione', 'approvazione', 'esecuzione'] as const) {
      const r = checkDraftSemantics(a, p as never, { stage, estimatedCostEur: 10, pricer: half });
      expect(r.issues.join(' '), stage).toMatch(/10,004 €.*fuori tetto/);
    }
    // 4,999 × 2 = 9,998 € resta sotto il tetto
    const ok: SpendPricer = () => ({ eur: 4.999, unverified: true });
    expect(
      checkDraftSemantics(a, p as never, { stage: 'creazione', estimatedCostEur: 10, pricer: ok }).issues,
    ).toEqual([]);
  });

  it('dopo la creazione nessun margine del 5% sopra la stima salvata: basta un centesimo in più', () => {
    const a = action('tony-stark.script-video-ads');
    const gen = (n: number) => ({
      scene: [n],
      modello: 'kling-v2.1-pro-i2v',
      prompt: 'p',
      durata_secondi: 5,
      costo_stimato_eur: 0.4,
    });
    // 3 clip × 0,40 = 1,20 € dal listino; stima salvata 1,15 € (+4,3%): prima passava, ora la modifica va rifatta
    const p = { servizio: 'muapi', generazioni: [gen(1), gen(2), gen(3)] };
    for (const stage of ['approvazione', 'esecuzione'] as const) {
      const r = checkDraftSemantics(a, p as never, { stage, estimatedCostEur: 1.15, pricer });
      expect(r.issues.join(' '), stage).toMatch(/supera la stima salvata/);
    }
    // entro l'arrotondamento al centesimo passa
    expect(
      checkDraftSemantics(a, p as never, { stage: 'approvazione', estimatedCostEur: 1.19, pricer }).issues,
    ).toEqual([]);
  });
});
