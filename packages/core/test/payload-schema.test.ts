import { describe, expect, it } from 'vitest';
import {
  type ActionSpec,
  buildExpectedWriteCall,
  checkPayload,
  type Draft,
  draftPayloadIssues,
  type JsonValue,
} from '../src/index.ts';

/** Schema nello stile dei manifest eseguibili (feat/prompts-2): vincoli dentro `mcp` annidato. */
const CAMPAGNA: ActionSpec = {
  id: 'caricamento-campagna-pausa',
  name: 'Caricamento campagna in pausa',
  level: 'action',
  publishes: false,
  connector: 'meta-ads',
  mcpTool: 'meta_ads_write',
  mcpOperations: ['meta_campaigns.create'],
  inputSchema: {
    type: 'object',
    required: ['mcp'],
    additionalProperties: false,
    properties: {
      mcp: {
        type: 'object',
        required: ['card', 'action', 'args'],
        additionalProperties: false,
        properties: {
          card: { const: 'meta_campaigns' },
          action: { const: 'create' },
          args: {
            type: 'object',
            required: ['name', 'objective', 'status'],
            additionalProperties: false,
            properties: {
              name: { type: 'string', minLength: 1 },
              objective: { enum: ['OUTCOME_LEADS', 'OUTCOME_TRAFFIC'] },
              status: { const: 'PAUSED' },
              special_ad_categories: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    },
  },
} as never;

const mcp = (args: Record<string, unknown>): JsonValue =>
  ({
    mcp: { card: 'meta_campaigns', action: 'create', args },
  }) as JsonValue;
const GOOD = { name: '[HQ] Estate', objective: 'OUTCOME_LEADS', status: 'PAUSED' };

describe("payload della bozza contro lo schema completo dell'azione (anche dentro mcp annidato)", () => {
  it('una bozza conforme passa', () => {
    expect(checkPayload(CAMPAGNA, mcp(GOOD))).toEqual([]);
  });

  it('status ACTIVE dentro mcp.args è rifiutato (const), come campi in più, enum e tipi sbagliati', () => {
    const active = checkPayload(CAMPAGNA, mcp({ ...GOOD, status: 'ACTIVE' }));
    expect(active.join('\n')).toMatch(/mcp\/args\/status/);
    expect(checkPayload(CAMPAGNA, mcp({ ...GOOD, daily_budget: 5000 })).join('\n')).toMatch(/daily_budget/);
    expect(checkPayload(CAMPAGNA, mcp({ ...GOOD, objective: 'OUTCOME_SALES' })).join('\n')).toMatch(
      /objective/,
    );
    expect(checkPayload(CAMPAGNA, mcp({ ...GOOD, name: 42 })).join('\n')).toMatch(/name/);
    expect(
      checkPayload(CAMPAGNA, { mcp: { card: 'meta_campaigns', action: 'delete', args: GOOD } }).join('\n'),
    ).toMatch(/mcp\/action/);
    // niente mcp, oppure non oggetto
    expect(checkPayload(CAMPAGNA, {}).length).toBeGreaterThan(0);
    expect(checkPayload(CAMPAGNA, 'x').length).toBeGreaterThan(0);
  });

  it('la guardia non ricava nessuna chiamata attesa da un payload non conforme: nessuna scrittura concessa', () => {
    const draft = (payload: unknown) => ({ id: 'drf-1', payload }) as unknown as Draft;
    const accounts = [{ service: 'meta-ads', kind: 'ad_account', externalId: 'act_1' }];
    const base = {
      action: CAMPAGNA,
      writeTool: 'meta_ads_write',
      toolNames: ['mcp__meta-ads__meta_ads_write'],
      accounts,
    };
    expect(buildExpectedWriteCall({ ...base, draft: draft(mcp(GOOD)) }).ok).toBe(true);
    const bad = buildExpectedWriteCall({ ...base, draft: draft(mcp({ ...GOOD, status: 'ACTIVE' })) });
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad)).toMatch(/schema|status/);
  });
});

describe('schema chiuso: errori dello schema e riferimenti esterni falliscono chiusi', () => {
  const act = (inputSchema: Record<string, unknown>) =>
    ({ id: 'x', inputSchema }) as unknown as Pick<ActionSpec, 'id' | 'inputSchema'>;

  it('una parola chiave scritta male non apre lo schema: il payload è rifiutato', () => {
    const typo = act({
      type: 'object',
      properties: { status: { const: 'PAUSED' } },
      additionalProperites: false,
    });
    const issues = checkPayload(typo, { status: 'PAUSED', daily_budget: 9000 });
    expect(issues.join('\n')).toMatch(/schema dell'azione non valido/);
  });

  it('un $ref esterno non si carica: il payload è rifiutato', () => {
    const ext = act({ type: 'object', properties: { a: { $ref: 'https://example.com/schema.json' } } });
    expect(checkPayload(ext, { a: 1 }).join('\n')).toMatch(/schema dell'azione non valido/);
  });

  it('nessuna coercizione dei tipi: "5" non è un numero', () => {
    const num = act({ type: 'object', properties: { n: { type: 'number' } } });
    expect(checkPayload(num, { n: '5' }).length).toBeGreaterThan(0);
  });

  it('due schemi con lo stesso $id (manifest ricaricati) si validano ciascuno con i propri vincoli', () => {
    const a = act({ $id: 'hq:stesso', type: 'object', properties: { s: { const: 'A' } } });
    const b = act({ $id: 'hq:stesso', type: 'object', properties: { s: { const: 'B' } } });
    expect(checkPayload(a, { s: 'A' })).toEqual([]);
    expect(checkPayload(b, { s: 'B' })).toEqual([]);
    expect(checkPayload(b, { s: 'A' }).join('\n')).toMatch(/s: must be equal to constant/);
  });
});

describe('schema assente: fuori dalle run le azioni action/spend falliscono chiuse', () => {
  const noSchema = (level: ActionSpec['level']) => ({ id: 'x', level });
  it('action e spend senza inputSchema: nessun payload è conforme', () => {
    expect(draftPayloadIssues(noSchema('action'), { a: 1 }).join()).toMatch(/non ha lo schema/);
    expect(draftPayloadIssues(noSchema('spend'), {}).join()).toMatch(/non ha lo schema/);
  });
  it('draft senza inputSchema: resta libero; nelle run (checkPayload) lo schema assente non blocca', () => {
    expect(draftPayloadIssues(noSchema('draft'), { a: 1 })).toEqual([]);
    expect(checkPayload({ id: 'x' }, { a: 1 })).toEqual([]);
  });
});
