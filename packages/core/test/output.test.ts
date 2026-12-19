import { describe, expect, it } from 'vitest';
import {
  AgentManifest,
  type AgentManifestInput,
  type AgentRunOutputInput,
  CONTRACTS_VERSION,
  checkAgentOutput,
  parseHqOutput,
  renderHqOutput,
} from '../src/index.ts';

const manifest = (over: Partial<AgentManifestInput> = {}) =>
  AgentManifest.parse({
    contractsVersion: CONTRACTS_VERSION,
    id: 'clark-kent',
    version: '1.0.0',
    name: 'Clark Kent',
    role: 'Recensioni',
    color: '#2E86DE',
    station: 'redazione',
    phase1: 'active',
    models: { default: 'sonnet', draft: 'sonnet', critique: 'sonnet', escalation: 'opus', light: 'haiku' },
    memory: { scopes: ['client'] },
    output: { folder: '06_Report' },
    actions: [
      {
        id: 'pubblica-risposta',
        name: 'Pubblica risposta',
        level: 'action',
        connector: 'ghl',
        publishes: true,
        inputSchema: {
          type: 'object',
          properties: { reviewId: { type: 'string' }, testo: { type: 'string' } },
          required: ['reviewId', 'testo'],
          additionalProperties: false,
        },
      },
      { id: 'creativita', name: 'Creatività', level: 'spend', connector: 'muapi' },
      { id: 'briefing', name: 'Briefing', level: 'read' },
    ],
    automations: [
      {
        id: 'clark-kent.risposte',
        name: 'Risposte',
        trigger: { type: 'manual' },
        level: 'action',
        actionId: 'pubblica-risposta',
        phase1: 'active',
      },
      {
        id: 'clark-kent.briefing',
        name: 'Briefing',
        trigger: { type: 'manual' },
        level: 'read',
        actionId: 'briefing',
        phase1: 'active',
      },
    ],
    eval: {
      rubric: [
        { id: 'tono', label: 'Tono' },
        { id: 'italiano', label: 'Italiano' },
      ],
    },
    cost: { maxPerRunEur: 1 },
    ...over,
  });

const reply = (n: number) => ({
  actionId: 'pubblica-risposta',
  level: 'action' as const,
  isPublication: true,
  title: `Risposta ${n}`,
  rationale: 'perché',
  payload: { reviewId: `rev_${n}`, testo: `Grazie ${n}` },
});

const good = (over: Partial<AgentRunOutputInput> = {}): AgentRunOutputInput => ({
  schema: 'hq-output/1',
  agent: 'clark-kent',
  automationId: 'clark-kent.risposte',
  status: 'ok',
  summary: '2 risposte pronte',
  drafts: [reply(1), reply(2)],
  selfAssessment: { attempt: 1, scores: { tono: 4.7, italiano: 4.8 }, weakest: 'tono', notes: '' },
  ...over,
});

const ctx = { automationId: 'clark-kent.risposte' };

describe('hq-output/1: lettura del blocco', () => {
  it('legge un solo blocco ```json hq-output preceduto dalla sintesi', () => {
    const r = parseHqOutput(renderHqOutput(good(), 'Sintesi per il Live.'));
    expect('output' in r && r.output.drafts).toHaveLength(2);
    if ('output' in r) expect(r.output.alerts).toEqual([]);
  });

  it('senza blocco, con due blocchi o con JSON non valido la consegna non è valida', () => {
    expect(parseHqOutput('```json\n{"title":"x"}\n```')).toMatchObject({
      issues: [expect.stringContaining('hq-output')],
    });
    const two = `${renderHqOutput(good())}\n\n${renderHqOutput(good())}`;
    expect(parseHqOutput(two)).toMatchObject({ issues: [expect.stringContaining('un solo blocco')] });
    expect(parseHqOutput('```json hq-output\n{ non json }\n```')).toHaveProperty('issues');
    expect(parseHqOutput(renderHqOutput({ ...good(), schema: 'hq-output/2' as never }))).toHaveProperty(
      'issues',
    );
  });
});

describe('hq-output/1: controlli sul manifest', () => {
  const check = (o: AgentRunOutputInput, m = manifest(), c: { automationId: string | null } = ctx) => {
    const r = parseHqOutput(renderHqOutput(o));
    if (!('output' in r)) throw new Error(r.issues.join('; '));
    return checkAgentOutput(r.output, { manifest: m, automationId: c.automationId });
  };

  it('una consegna corretta non ha problemi', () => {
    expect(check(good())).toEqual([]);
  });

  it('azione inesistente, livello o pubblicazione diversi dal manifest: non valida', () => {
    expect(check(good({ drafts: [{ ...reply(1), actionId: 'non-esiste' }] })).join(' ')).toContain(
      'non-esiste',
    );
    expect(check(good({ drafts: [{ ...reply(1), level: 'draft' }] })).join(' ')).toContain('livello');
    expect(check(good({ drafts: [{ ...reply(1), isPublication: false }] })).join(' ')).toContain('pubblica');
    expect(
      check(
        good({ drafts: [{ ...reply(1), actionId: 'briefing', level: 'read', isPublication: false }] }),
      ).join(' '),
    ).toContain('lettura');
  });

  it('payload conforme allo schema dell’azione (campi obbligatori e campi in più)', () => {
    expect(check(good({ drafts: [{ ...reply(1), payload: { reviewId: 'r' } }] })).join(' ')).toContain(
      'testo',
    );
    expect(
      check(good({ drafts: [{ ...reply(1), payload: { reviewId: 'r', testo: 't', extra: 1 } }] })).join(' '),
    ).toContain('extra');
  });

  it('una bozza di spesa senza costo stimato non è valida', () => {
    const spend = {
      actionId: 'creativita',
      level: 'spend' as const,
      isPublication: false,
      title: 'Immagini',
      payload: {},
    };
    expect(check(good({ drafts: [spend] })).join(' ')).toContain('estimatedCostEur');
    expect(check(good({ drafts: [{ ...spend, estimatedCostEur: 0.06 }] })).join(' ')).toContain(
      'costEstimate',
    );
    expect(
      check(
        good({
          drafts: [{ ...spend, estimatedCostEur: 0.06 }],
          costEstimate: { service: 'muapi', unit: 'image', quantity: 2, eur: 0.06, model: 'flux' },
        }),
      ),
    ).toEqual([]);
  });

  it('agente o automazione diversi dalla run; bozze con stato diverso da ok; bozze in una run di sola lettura', () => {
    expect(check(good({ agent: 'tony-stark' })).join(' ')).toContain('agente');
    expect(check(good({ automationId: 'clark-kent.altro' })).join(' ')).toContain('automazione');
    expect(check(good({ status: 'blocked' })).join(' ')).toContain('bozze');
    expect(
      check(good({ automationId: 'clark-kent.briefing' }), manifest(), {
        automationId: 'clark-kent.briefing',
      }).join(' '),
    ).toContain('sola lettura');
  });

  it('senza autocritica, o con un criterio della rubrica senza voto, la consegna non passa', () => {
    expect(check(good({ selfAssessment: null })).join(' ')).toContain('autocritica');
    expect(
      check(good({ selfAssessment: { attempt: 1, scores: { tono: 4.6 }, weakest: null, notes: '' } })).join(
        ' ',
      ),
    ).toContain('italiano');
  });

  it('gli agenti senza critique nel manifest (es. Victor Stone) consegnano senza autocritica, in modo esplicito', () => {
    const m = manifest({
      models: { default: 'haiku', draft: 'haiku', critique: null, escalation: 'sonnet', light: 'haiku' },
    });
    expect(check(good({ selfAssessment: null }), m)).toEqual([]);
  });
});
