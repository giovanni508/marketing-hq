import { describe, expect, it } from 'vitest';
import { DEFAULT_FOLDER_TEMPLATE } from '../src/defaults/folder-template.ts';
import {
  AgentManifest,
  type AgentManifestInput,
  AutomationSpec,
  CONTRACTS_VERSION,
  canDecideDraft,
  canTransitionSocialPlan,
  Feedback,
  folderTemplatePaths,
  HQ_EVENT_TYPES,
  HqEvent,
  isContractsVersionSupported,
  MemoryEntry,
  outputFileName,
  parseDriveFolderUrl,
} from '../src/index.ts';

const manifest = (): AgentManifestInput => ({
  contractsVersion: CONTRACTS_VERSION,
  id: 'clark-kent',
  version: '1.0.0',
  name: 'Clark Kent',
  role: 'Recensioni',
  color: '#5577F1',
  station: 'redazione',
  phase1: 'active',
  models: { default: 'sonnet', draft: 'sonnet', critique: 'sonnet', escalation: 'opus', light: 'haiku' },
  requires: { mcp: ['ghl'] },
  memory: { scopes: ['client', 'sector', 'team', 'agent'] },
  output: { folder: '06_Report' },
  actions: [
    {
      id: 'pubblica-risposta',
      name: 'Pubblica risposta',
      level: 'action',
      publishes: true,
      connector: 'ghl',
    },
  ],
  automations: [
    {
      id: 'clark-kent.risposta-recensioni',
      number: 42,
      name: 'Risposta alle nuove recensioni',
      trigger: { type: 'schedule', cron: '0 9 * * *' },
      tools: ['ghl'],
      level: 'action',
      actionId: 'pubblica-risposta',
      outputFolder: '06_Report',
      options: { tono: 'caldo e professionale', soglia_alert_stelle: 3 },
      phase1: 'active',
      defaultEnabled: true,
    },
  ],
  eval: { rubric: [{ id: 'tono-brand', label: 'Aderenza al tono del brand' }] },
  cost: { maxPerRunEur: 0 },
});

describe('AgentManifest', () => {
  it('accetta un manifest valido e applica i default', () => {
    const m = AgentManifest.parse(manifest());
    expect(m.eval.minScore).toBe(4.5);
    expect(m.eval.maxAttempts).toBe(3);
    expect(m.options).toEqual({ type: 'object', properties: {} });
    expect(m.automations[0]?.trigger).toEqual({
      type: 'schedule',
      cron: '0 9 * * *',
      timezone: 'Europe/Rome',
    });
  });

  it('rifiuta automazioni con id di un altro agente o azioni inesistenti', () => {
    const bad = manifest();
    bad.automations = [{ ...bad.automations![0]!, id: 'tony-stark.x', actionId: 'non-esiste' }];
    const r = AgentManifest.safeParse(bad);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message).join(' ')).toMatch(/clark-kent\./);
    expect(r.error?.issues.map((i) => i.message).join(' ')).toMatch(/azione inesistente/);
  });

  it('rifiuta automazioni attive su un agente "in arrivo"', () => {
    const bad = manifest();
    bad.phase1 = 'coming_soon';
    expect(AgentManifest.safeParse(bad).success).toBe(false);
  });

  it('rifiuta un cron non a 5 campi', () => {
    const r = AutomationSpec.safeParse({
      id: 'a.b',
      name: 'x',
      trigger: { type: 'schedule', cron: 'ogni giorno' },
      level: 'read',
    });
    expect(r.success).toBe(false);
  });
});

describe('MemoryEntry e Feedback', () => {
  const entry = {
    id: '00000000-0000-4000-8000-000000000099',
    workspaceId: '00000000-0000-4000-8000-000000000002',
    scope: 'client',
    clientId: null,
    sectorId: null,
    agentSlug: null,
    title: 't',
    body: 'b',
    author: { type: 'system' },
    runId: null,
    confidence: null,
    expiresAt: null,
    status: 'active',
    createdAt: '2026-12-18T10:00:00Z',
    updatedAt: '2026-12-18T10:00:00Z',
  } as const;

  it('una voce di livello cliente richiede clientId', () => {
    expect(MemoryEntry.safeParse(entry).success).toBe(false);
    expect(MemoryEntry.safeParse({ ...entry, scope: 'team' }).success).toBe(true);
  });

  it('il voto è un intero 1..5 e il rifiuto richiede un motivo', () => {
    const base = {
      id: entry.id,
      workspaceId: entry.workspaceId,
      runId: null,
      draftId: null,
      diff: null,
      reason: null,
      kpi: null,
      givenBy: null,
      createdAt: entry.createdAt,
    };
    expect(Feedback.safeParse({ ...base, type: 'vote', value: 6 }).success).toBe(false);
    expect(Feedback.safeParse({ ...base, type: 'vote', value: 4 }).success).toBe(true);
    expect(Feedback.safeParse({ ...base, type: 'rejected', value: null }).success).toBe(false);
  });
});

describe('Eventi', () => {
  it('contiene gli eventi richiesti dal prompt', () => {
    for (const t of [
      'run.started',
      'run.finished',
      'draft.created',
      'draft.approved',
      'job.claimed',
      'connector.status_changed',
      'drive.folder_created',
      'lesson.proposed',
      'client.classified',
    ]) {
      expect(HQ_EVENT_TYPES).toContain(t);
    }
  });

  it('rifiuta un tipo sconosciuto', () => {
    const r = HqEvent.safeParse({
      id: '00000000-0000-4000-8000-000000000099',
      type: 'run.exploded',
      workspaceId: '00000000-0000-4000-8000-000000000002',
      occurredAt: '2026-12-18T10:00:00Z',
      actor: { type: 'system' },
      payload: {},
    });
    expect(r.success).toBe(false);
  });
});

describe('Regole di dominio', () => {
  it('solo il Capo decide spese e pubblicazioni; il Manager il resto sui clienti assegnati', () => {
    expect(canDecideDraft('capo', { requiresCapo: true }, false)).toBe(true);
    expect(canDecideDraft('manager', { requiresCapo: true }, true)).toBe(false);
    expect(canDecideDraft('manager', { requiresCapo: false }, true)).toBe(true);
    expect(canDecideDraft('manager', { requiresCapo: false }, false)).toBe(false);
    expect(canDecideDraft('operatore', { requiresCapo: false }, true)).toBe(false);
    expect(canDecideDraft('viewer', { requiresCapo: false }, true)).toBe(false);
  });

  it('il piano social non salta passaggi', () => {
    expect(canTransitionSocialPlan('draft', 'internal_review')).toBe(true);
    expect(canTransitionSocialPlan('draft', 'client_approved')).toBe(false);
    expect(canTransitionSocialPlan('client_review', 'client_changes_requested')).toBe(true);
    expect(canTransitionSocialPlan('client_approved', 'publishing')).toBe(false);
  });

  it('versioni dei contratti compatibili', () => {
    expect(isContractsVersionSupported('1.0.0', '1.3.0')).toBe(true);
    expect(isContractsVersionSupported('1.4.0', '1.3.0')).toBe(false);
    expect(isContractsVersionSupported('2.0.0', '1.3.0')).toBe(false);
  });

  it('Drive: link, percorsi e nomi', () => {
    expect(parseDriveFolderUrl('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing')).toBe(
      '1AbCdEfGhIjKlMnOp',
    );
    expect(parseDriveFolderUrl('https://example.com')).toBeNull();
    const paths = folderTemplatePaths(DEFAULT_FOLDER_TEMPLATE);
    expect(paths).toContain('03_Marketing/Ads Meta');
    expect(paths).toContain('06_Report/Briefing');
    expect(paths.indexOf('03_Marketing')).toBeLessThan(paths.indexOf('03_Marketing/Ads Meta'));
    expect(outputFileName(new Date('2026-12-18T10:00:00Z'), 'clark-kent', 'Report: novembre/dicembre')).toBe(
      '2026-12-18_clark-kent_Report- novembre-dicembre',
    );
  });
});

describe('Client: sotto-tetto di spesa facoltativo', () => {
  it('senza indicazione il tetto del cliente è null (vale quello del workspace)', async () => {
    const { Client } = await import('../src/index.ts');
    const { pilotClient } = await import('../src/fixtures/index.ts');
    const { monthlySpendCapEur: _drop, ...rest } = pilotClient;
    expect(Client.parse(rest).monthlySpendCapEur).toBeNull();
    expect(Client.parse({ ...rest, monthlySpendCapEur: 5 }).monthlySpendCapEur).toBe(5);
  });
});

describe('contratti in coda (integrazione)', () => {
  it('rubrica: soglia almeno 4,5 e al massimo 3 tentativi, già nel contratto', () => {
    const base = manifest();
    expect(AgentManifest.safeParse({ ...base, eval: { ...base.eval, minScore: 4 } }).success).toBe(false);
    expect(AgentManifest.safeParse({ ...base, eval: { ...base.eval, maxAttempts: 5 } }).success).toBe(false);
    expect(
      AgentManifest.safeParse({ ...base, eval: { ...base.eval, minScore: 4.8, maxAttempts: 2 } }).success,
    ).toBe(true);
  });

  it("un'automazione dichiara se gira per cliente o per workspace", () => {
    const a = {
      id: 'victor-stone.health-check',
      name: 'Health-check',
      trigger: { type: 'manual' },
      level: 'read',
    };
    expect(AutomationSpec.parse({ ...a, scope: 'workspace' }).scope).toBe('workspace');
    expect(AutomationSpec.parse(a).scope ?? 'client').toBe('client');
    expect(AutomationSpec.safeParse({ ...a, scope: 'mondo' }).success).toBe(false);
  });

  it('ModelUsage registra il costo per fase (facoltativo)', async () => {
    const { ModelUsage } = await import('../src/index.ts');
    const u = { phase: 'draft', model: 'claude-sonnet', inputTokens: 1, outputTokens: 1, durationMs: 1 };
    expect(ModelUsage.parse({ ...u, costUsd: 0.02 }).costUsd).toBe(0.02);
    expect(ModelUsage.parse(u).costUsd).toBeUndefined();
  });

  it('Clark Kent: google-business tra i connettori facoltativi del catalogo', async () => {
    const { AGENT_CATALOG } = await import('../src/index.ts');
    expect(AGENT_CATALOG.find((a) => a.slug === 'clark-kent')?.connectors.optional).toContain(
      'google-business',
    );
  });
});
