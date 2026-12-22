import { describe, expect, it } from 'vitest';
import type { PlanRunView } from '../data/types.ts';
import {
  isZenoPlan,
  launchGate,
  planStatusLine,
  planSteps,
  planStepTitle,
  stepInstructions,
} from './zeno-plan';

const step = (n: number, agente: string, automationId: string, extra: Record<string, unknown> = {}) => ({
  n,
  agente,
  eroe: 'Eroe',
  automationId,
  livello: 'draft',
  avvio: 'manuale: Lancia in Caverna',
  approvazione: 'bozza da approvare',
  costo: { eur_max: 0 },
  ...extra,
});

describe('piano di Zeno: passi', () => {
  it('solo le automazioni attive in Fase 1 si lanciano; le altre restano senza pulsante, con il motivo', () => {
    const steps = planSteps({
      passi: [
        step(1, 'bruce-wayne', 'bruce-wayne.analisi-gap-opportunita'),
        step(2, 'giovanni', 'giovanni.test-end-to-end'),
        step(3, 'bruce-wayne', 'inventata.automazione'),
        step(4, 'tony-stark', 'bruce-wayne.analisi-gap-opportunita'),
      ],
    });
    expect(steps.map((s) => s.launchable)).toEqual([true, false, false, false]);
    expect(steps[1]?.notLaunchableWhy).toMatch(/in arrivo/);
    expect(steps[2]?.notLaunchableWhy).toMatch(/non riconosciuta/);
    expect(steps[3]?.notLaunchableWhy).toMatch(/non appartiene/);
  });

  it('riconosce l’avvio automatico e legge il costo massimo', () => {
    const [s] = planSteps({
      passi: [
        step(5, 'tony-stark', 'tony-stark.caricamento-campagna-pausa', {
          avvio: "automatico dopo l'approvazione del pacchetto",
          costo: { eur_max: 2.5 },
        }),
      ],
    });
    expect(s?.automaticStart).toBe(true);
    expect(s?.costMaxEur).toBe(2.5);
  });

  it('numeri doppi, mancanti o fuori misura: si rinumera tutto il piano, così «riprendi dal passo N» indica un passo solo', () => {
    const numeri = (...ns: unknown[]) =>
      planSteps({
        passi: ns.map((n) => ({ ...step(1, 'bruce-wayne', 'bruce-wayne.analisi-gap-opportunita'), n })),
      }).map((s) => s.n);
    expect(numeri(1, 2, 2)).toEqual([1, 2, 3]);
    expect(numeri(1, 2.5, 3)).toEqual([1, 2, 3]);
    expect(numeri(0, 1)).toEqual([1, 2]);
    expect(numeri(1, 100)).toEqual([1, 2]);
    expect(numeri(2, undefined)).toEqual([1, 2]);
    // numeri buoni ma con un buco (un passo tolto dal piano): restano quelli che il Capo ha letto
    expect(numeri(1, 3, 4)).toEqual([1, 3, 4]);
  });

  it('un onboarding usa prime_analisi; payload malformati non rompono nulla', () => {
    expect(
      planSteps({ prime_analisi: [step(1, 'bruce-wayne', 'bruce-wayne.analisi-gap-opportunita')] }),
    ).toHaveLength(1);
    for (const bad of [null, 'x', 4, [], {}, { passi: 'no' }, { passi: [null, 3, {}] }])
      expect(planSteps(bad)).toEqual([]);
  });

  it('è un piano solo se è di Zeno e ha dei passi', () => {
    const payload = { passi: [step(1, 'bruce-wayne', 'bruce-wayne.analisi-gap-opportunita')] };
    expect(isZenoPlan({ agentSlug: 'nick-fury', payload })).toBe(true);
    expect(isZenoPlan({ agentSlug: 'tony-stark', payload })).toBe(false);
    expect(isZenoPlan({ agentSlug: 'nick-fury', payload: {} })).toBe(false);
  });

  it('le istruzioni di un passo restano sotto il tetto dell’RPC', () => {
    const [s] = planSteps({
      passi: [
        step(2, 'bruce-wayne', 'bruce-wayne.analisi-gap-opportunita', { output_atteso: 'x'.repeat(3000) }),
      ],
    });
    const text = stepInstructions('Campagna di febbraio', s as NonNullable<typeof s>);
    expect(text.startsWith('Passo 2 del piano "Campagna di febbraio".')).toBe(true);
    expect(text.length).toBeLessThanOrEqual(1000);
  });
});

describe('piano di Zeno: quando si lancia', () => {
  it('mai prima dell’approvazione del piano, mai a un Viewer', () => {
    expect(launchGate('pending', 'capo').ok).toBe(false);
    expect(launchGate('rejected', 'capo').ok).toBe(false);
    expect(launchGate('approved', 'viewer').ok).toBe(false);
    for (const st of ['approved', 'edited', 'executed'] as const)
      expect(launchGate(st, 'operatore').ok).toBe(true);
  });
});

describe('piano di Zeno in sequenza: come si legge lo stato', () => {
  const st = (n: number, state: PlanRunView['steps'][number]['state'], pending = 0) => ({
    position: n - 1,
    n,
    agentSlug: 'bruce-wayne',
    automationId: 'bruce-wayne.analisi-gap-opportunita',
    title: `Teo: passo ${n}`,
    state,
    reason: null,
    question: null,
    launchable: true,
    liveId: null,
    startedAt: null,
    finishedAt: null,
    attempt: 0,
    drafts: Array.from({ length: pending }, (_, i) => ({
      id: `d${n}${i}`,
      title: 'Bozza',
      status: 'pending' as const,
    })),
  });
  it('in corso dice a che passo è; finito conta le bozze da approvare; fallito dice perché', () => {
    expect(planStatusLine({ status: 'running', error: null, steps: [st(1, 'done'), st(2, 'running')] })).toBe(
      'Il piano è in corso: ora tocca al passo 2.',
    );
    expect(
      planStatusLine({ status: 'awaiting_approval', error: null, steps: [st(1, 'awaiting_approval', 2)] }),
    ).toBe('Piano finito: 2 bozze aspettano la tua approvazione.');
    expect(planStatusLine({ status: 'done', error: null, steps: [st(1, 'done')] })).toBe(
      'Piano finito: niente da approvare.',
    );
    expect(planStatusLine({ status: 'failed', error: 'Passo 1 non riuscito: Meta giù', steps: [] })).toBe(
      'Passo 1 non riuscito: Meta giù',
    );
  });
  it('il titolo di un passo è eroe e automazione', () => {
    expect(planStepTitle({ hero: 'Teo', automationName: 'Analisi dei gap' })).toBe('Teo: Analisi dei gap');
  });
});
