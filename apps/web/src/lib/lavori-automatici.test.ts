import { AGENT_CATALOG } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { automationsOf } from '../data/agent-manifests.ts';
import type { AutomationsOverview, DraftFollowUp } from '../data/types.ts';
import {
  aloneText,
  followUpText,
  frequencyText,
  heroOf,
  loadText,
  missingAccountText,
  nextText,
  startsAlone,
  waitsForSwitch,
} from './lavori-automatici.ts';

const ON = { automations: true, clientPlans: true };
const OFF = { automations: false, clientPlans: true };

const follow = (over: Partial<DraftFollowUp> = {}): DraftFollowUp => ({
  agentSlug: 'tony-stark',
  automationId: 'tony-stark.caricamento-campagna-pausa',
  name: 'Caricamento campagna in pausa',
  missing: null,
  ...over,
});
const mail = follow({
  agentSlug: 'giovanni',
  automationId: 'giovanni.montaggio-email',
  name: 'Montaggio email in GoHighLevel',
});

describe('cosa parte da solo dopo l’ok', () => {
  it('niente da dire se non parte niente', () => {
    expect(followUpText(undefined)).toBe('');
    expect(followUpText([])).toBe('');
  });

  it('uno solo, o più di uno, con il nome di chi lo fa', () => {
    expect(followUpText([follow()])).toBe('Subito dopo parte Kai: caricamento campagna in pausa.');
    expect(followUpText([follow(), mail])).toBe(
      'Subito dopo partono Kai (caricamento campagna in pausa) e Bruno (montaggio email in GoHighLevel).',
    );
  });

  it('ciò che aspetta i file o il sì del cliente non si promette subito', () => {
    expect(followUpText([follow({ afterFiles: true })])).toMatch(/^Quando i file sono pronti parte Kai/);
    expect(followUpText([follow({ afterClient: true }), mail])).toMatch(/^Quando il cliente dice sì partono/);
    const sole = follow({ agentSlug: 'wanda-maximoff', automationId: 'x.visual', afterClient: true });
    const pia = follow({
      agentSlug: 'kara-danvers',
      automationId: 'kara-danvers.produzione-reel',
      afterClient: true,
    });
    expect(followUpText([sole, pia])).toBe(
      'Quando il cliente dice sì, Sole prepara immagini e testi e Pia prepara i reel.',
    );
  });

  it('se al cliente manca un account lo dice, e non promette che parte', () => {
    const text = followUpText([follow({ missing: 'meta-ads' })]);
    expect(text).toBe(
      'Dopo toccherebbe a Kai (caricamento campagna in pausa), ma al cliente manca l’account Meta.',
    );
    expect(text).not.toMatch(/Subito dopo/);
    const both = followUpText([follow(), { ...mail, missing: 'ghl' }]);
    expect(both).toContain('Subito dopo parte Kai');
    expect(both).toContain('al cliente manca la Location di GoHighLevel');
  });

  it('un servizio che non conosce lo nomina comunque', () => {
    expect(missingAccountText('tiktok')).toBe('l’account di tiktok');
    expect(missingAccountText('')).toBe('un account');
    expect(heroOf('non-esiste')).toBe('non-esiste');
  });
});

describe('quanto lavorano da soli', () => {
  const item = { agentSlug: 'bruce-banner', automationId: 'x', name: 'x', when: 'x', clients: 1, perWeek: 1 };
  const o = (over: Partial<AutomationsOverview>) =>
    ({ onSince: null, perWeek: 0, items: [item], ...over }) as AutomationsOverview;

  it('accesi fanno, spenti farebbero', () => {
    expect(loadText(o({ onSince: '2026-12-22T08:00:00Z', perWeek: 80.6 }))).toBe(
      'Con gli agenti accesi adesso fanno circa 81 lavori a settimana.',
    );
    expect(loadText(o({ perWeek: 12.2 }))).toBe(
      'Con gli agenti accesi adesso farebbero circa 12 lavori a settimana.',
    );
  });

  it('poco non diventa zero, uno resta al singolare', () => {
    expect(loadText(o({ perWeek: 0.2 }))).toContain('circa 1 lavoro a settimana');
    expect(loadText(o({ perWeek: 1 }))).toContain('circa 1 lavoro a settimana');
  });

  it('senza lavori a orario non si parla di numeri', () => {
    expect(loadText(o({ items: [] }))).toMatch(/accendendoli non parte ancora niente/);
    expect(loadText(o({ items: [], onSince: '2026-12-22T08:00:00Z' }))).toMatch(/^Per ora non parte niente/);
  });

  it('la frequenza si legge: a settimana, o al mese se è rara', () => {
    expect(frequencyText(5)).toBe('5 a settimana');
    expect(frequencyText(0.98)).toBe('1 a settimana');
    expect(frequencyText(0.25)).toBe('1 al mese');
    expect(frequencyText(0.5)).toBe('2 al mese');
    expect(frequencyText(0.01)).toBe('1 al mese');
  });
});

describe('quando parte la prossima volta', () => {
  const job = (
    trigger: { type: string; event?: string },
    nextRunAt: string | null = null,
    id = 'agente.lavoro',
  ) => ({
    nextRunAt,
    automation: { id, trigger },
  });
  it('il piano editoriale segue il suo interruttore, non i lavori a orario', () => {
    const plan = job({ type: 'schedule' }, null, 'wanda-maximoff.piano-editoriale');
    expect(nextText(plan, OFF, day)).toBe('da sola, appena a un cliente manca il piano');
    expect(nextText(plan, { automations: true, clientPlans: false }, day)).toBe(
      'quando accendi i piani automatici',
    );
  });
  const day = (iso: string) => `il ${iso.slice(0, 10)}`;

  it('con una data la mostra', () => {
    expect(nextText(job({ type: 'schedule' }, '2026-12-28T07:00:00Z'), ON, day)).toBe('il 2026-12-28');
  });

  it('senza data dice da cosa dipende', () => {
    expect(nextText(job({ type: 'schedule' }), OFF, day)).toBe('quando accendi i lavori a orario');
    expect(nextText(job({ type: 'schedule' }), ON, day)).toBe('non pianificata');
    expect(nextText(job({ type: 'after_approval' }), OFF, day)).toBe(
      'subito dopo l’ok alla bozza che la precede',
    );
    expect(nextText(job({ type: 'manual' }), ON, day)).toBe('a richiesta');
  });

  it('un avviso che HQ non riceve ancora non si promette', () => {
    expect(nextText(job({ type: 'event', event: 'client.created' }), ON, day)).toBe('quando succede');
    expect(nextText(job({ type: 'event', event: 'meta.ctr_drop' }), ON, day)).toBe(
      'per ora solo a richiesta',
    );
    expect(startsAlone({ type: 'event', event: 'client.created' })).toBe(true);
    expect(startsAlone({ type: 'event', event: 'ghl.handoff_needed' })).toBe(false);
    expect(startsAlone({ type: 'event' })).toBe(false);
    expect(startsAlone({ type: 'manual' })).toBe(false);
    expect(startsAlone({ type: 'schedule' })).toBe(true);
    expect(startsAlone({ type: 'after_approval' })).toBe(true);
  });
});

describe('accanto a un lavoro da lanciare', () => {
  it('dice quando parte da solo, con parole di tutti i giorni', () => {
    expect(aloneText({ when: 'Lunedì 8:00', trigger: { type: 'schedule' } })).toBe(
      'Può partire da solo: lunedì 8:00',
    );
    expect(aloneText({ when: 'Dopo approvazione', trigger: { type: 'after_approval' } })).toBe(
      'Parte da solo quando approvi la bozza che lo precede',
    );
    expect(aloneText({ when: 'Su richiesta', trigger: { type: 'manual' } })).toBe('');
    expect(aloneText({ when: 'CTR in calo', trigger: { type: 'event', event: 'meta.ctr_drop' } })).toBe('');
  });
});

describe('cosa aspetta l’interruttore dell’agenzia', () => {
  it('i lavori a orario attivi, tranne quelli che il computer fa per conto suo', () => {
    const all = AGENT_CATALOG.flatMap((a) => automationsOf(a.slug)).map((automation) => ({ automation }));
    const waiting = all.filter(waitsForSwitch).map((a) => a.automation.id);
    expect(waiting).toContain('charles-xavier.briefing-mattino');
    expect(waiting).toContain('charles-xavier.riepilogo-settimanale');
    // il controllo dei connettori lo fa il computer da solo, sempre
    expect(waiting).not.toContain('victor-stone.health-check');
    // il piano ha il suo interruttore (585)
    expect(waiting).not.toContain('wanda-maximoff.piano-editoriale');
    // questi seguono un ok, non un orario
    expect(waiting).not.toContain('tony-stark.caricamento-campagna-pausa');
    for (const a of all.filter(waitsForSwitch)) expect(a.automation.trigger.type).toBe('schedule');
  });
});
