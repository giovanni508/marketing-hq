import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type ActionSpec,
  buildExpectedWriteCall,
  checkPayload,
  type Draft,
  payloadCoherenceIssue,
  reconcileEditedPayload,
  withSocialPostCalls,
} from '../src/index.ts';

/**
 * Vincoli delle azioni eseguibili da una run (manifest veri in `agents/`, esempi in `agents/test/bozze-eseguibili.json`):
 * la validazione dello schema completo e la guardia devono rifiutare ogni deviazione, a ogni livello.
 */
const ROOT = fileURLToPath(new URL('../../../agents/', import.meta.url));
const json = (p: string) => JSON.parse(readFileSync(`${ROOT}${p}`, 'utf8'));
const EX = json('test/bozze-eseguibili.json') as {
  account: Array<{ service: string; kind: string; externalId: string }>;
  esempi: Record<string, Record<string, unknown>>;
};
const action = (key: string): ActionSpec => {
  const [agent, id] = key.split('.') as [string, string];
  return json(`${agent}/agent.json`).actions.find((a: ActionSpec) => a.id === id);
};
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const WRITE_TOOLS: Record<string, string> = {
  execute_operation: 'mcp__ghl__execute_operation',
  meta_ads_write: 'mcp__meta-ads__meta_ads_write',
};
const build = (key: string, payload: unknown) => {
  const a = action(key);
  return buildExpectedWriteCall({
    draft: { id: 'drf-1', payload } as unknown as Draft,
    action: a,
    writeTool: a.mcpTool ?? 'execute_operation',
    toolNames: [WRITE_TOOLS[a.mcpTool ?? 'execute_operation'] as string],
    accounts: EX.account,
  });
};
const issues = (key: string, payload: unknown) => checkPayload(action(key), payload as never);
/** Percorso dentro l'esempio (`mcp.params.body`) → oggetto su cui aggiungere un campo. */
const at = (obj: Record<string, unknown>, path: string): Record<string, unknown> =>
  path.split('.').reduce((o, k) => o[k] as Record<string, unknown>, obj);

describe('esempi eseguibili: conformi e con una chiamata ricavabile', () => {
  for (const key of Object.keys(EX.esempi)) {
    it(key, () => {
      const payload = EX.esempi[key];
      expect(issues(key, payload)).toEqual([]);
      expect(build(key, payload)).toMatchObject({ ok: true });
    });
  }
});

describe('send-a-new-message: solo SMS al contactId', () => {
  const KEYS = [
    'clark-kent.richiesta-recensione',
    'steve-rogers.follow-up-lead',
    'natasha-romanoff.sollecito',
  ];
  for (const key of KEYS) {
    it(`${key}: rifiuta destinatari, allegati, programmazione e canali diversi da SMS`, () => {
      for (const [field, value] of [
        ['toNumber', '+393331112233'],
        ['emailTo', 'x@example.com'],
        ['emailCc', ['y@example.com']],
        ['emailBcc', ['z@example.com']],
        ['attachments', ['https://example.com/a.pdf']],
        ['scheduledTimestamp', 1893456000],
      ] as const) {
        const p = clone(EX.esempi[key]) as Record<string, unknown>;
        at(p, 'mcp.params.body')[field] = value;
        expect(issues(key, p).join('\n'), `${key} ${field}`).toMatch(new RegExp(field));
        expect(build(key, p).ok, `${key} ${field} (guardia)`).toBe(false);
      }
      for (const type of ['Email', 'InternalComment', 'WhatsApp', 'sms']) {
        const p = clone(EX.esempi[key]) as Record<string, unknown>;
        at(p, 'mcp.params.body').type = type;
        expect(issues(key, p).join('\n'), `${key} type ${type}`).toMatch(/type/);
        expect(build(key, p).ok).toBe(false);
      }
    });

    it(`${key}: il destinatario è solo il contactId mostrato e il testo non può cambiare`, () => {
      const other = clone(EX.esempi[key]) as Record<string, unknown>;
      at(other, 'mcp.params.body').contactId = 'c_altro';
      expect(build(key, other).ok).toBe(false);
      const text = clone(EX.esempi[key]) as Record<string, unknown>;
      at(text, 'mcp.params.body').message = 'Visita il nostro sito';
      expect(build(key, text).ok).toBe(false);
    });
  }
});

describe('Meta: solo in pausa e senza spesa', () => {
  it('meta_ads.update (Oliver Queen): status ACTIVE rifiutato a ogni livello', () => {
    const key = 'oliver-queen.pausa-annunci';
    const p = clone(EX.esempi[key]) as Record<string, unknown>;
    at(p, 'mcp.args').status = 'ACTIVE';
    expect(issues(key, p).join('\n')).toMatch(/mcp\/args\/status/);
    expect(build(key, p).ok).toBe(false);
    const extra = clone(EX.esempi[key]) as Record<string, unknown>;
    at(extra, 'mcp.args').daily_budget = 9000;
    expect(issues(key, extra).join('\n')).toMatch(/daily_budget/);
    // niente status: non si "attiva" per omissione
    const noStatus = clone(EX.esempi[key]) as Record<string, unknown>;
    delete at(noStatus, 'mcp.args').status;
    expect(issues(key, noStatus).length).toBeGreaterThan(0);
  });

  it('meta_campaigns.create (Tony Stark): solo PAUSED e nessun budget o spesa', () => {
    const key = 'tony-stark.caricamento-campagna-pausa';
    for (const [field, value] of [
      ['status', 'ACTIVE'],
      ['daily_budget', 5000],
      ['lifetime_budget', 90000],
      ['spend_cap', 100000],
      ['bid_strategy', 'LOWEST_COST_WITHOUT_CAP'],
      ['start_time', '2027-01-01T00:00:00+0100'],
      ['promoted_object', { page_id: '1' }],
      ['is_adset_budget_sharing_enabled', true],
    ] as const) {
      const p = clone(EX.esempi[key]) as Record<string, unknown>;
      at(p, 'mcp.args')[field] = value;
      expect(issues(key, p).length, field).toBeGreaterThan(0);
      expect(build(key, p).ok, field).toBe(false);
    }
  });
});

describe('GHL: workflow e opportunità', () => {
  it('update-workflow-status (Giovanni): mai draft, e solo workflow creati da HQ', () => {
    const key = 'giovanni.attiva-pubblica';
    const draft = clone(EX.esempi[key]) as Record<string, unknown>;
    at(draft, 'mcp.params.body').status = 'draft';
    expect(issues(key, draft).join('\n')).toMatch(/status/);
    expect(build(key, draft).ok).toBe(false);
    const foreign = clone(EX.esempi[key]) as Record<string, unknown>;
    at(foreign, 'workflow').nome = 'Benvenuto clienti (del cliente)';
    const r = build(key, foreign);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).toMatch(/\[HQ\]/);
  });

  it('update-opportunity (Barry Allen): solo pipeline, stage e stato', () => {
    const key = 'barry-allen.aggiorna-pipeline';
    for (const [field, value] of [
      ['monetaryValue', 9999],
      ['assignedTo', 'u_1'],
      ['customFields', [{ id: 'f', value: 'x' }]],
    ] as const) {
      const p = clone(EX.esempi[key]) as Record<string, unknown>;
      at(p, 'mcp.params.body')[field] = value;
      expect(issues(key, p).join('\n'), field).toMatch(new RegExp(field));
      expect(build(key, p).ok, field).toBe(false);
    }
  });
});

describe('id nella chiamata = id mostrato a chi approva', () => {
  const cases: Array<[string, string, string, string]> = [
    ['oliver-queen.pausa-annunci', 'mcp.args', 'entity_id', '120210000000009999'],
    ['giovanni.attiva-pubblica', 'mcp.params.path', 'workflowId', 'id_di_un_altro_oggetto'],
    ['barry-allen.aggiorna-pipeline', 'mcp.params.path', 'id', 'id_di_un_altro_oggetto'],
  ];
  for (const [key, path, field, other] of cases)
    it(`${key}: ${path}.${field}`, () => {
      const p = clone(EX.esempi[key]) as Record<string, unknown>;
      at(p, path)[field] = other;
      const r = build(key, p);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).toMatch(/id .*diverso|id .*mostrato/i);
    });

  it('il nome della campagna della bozza è quello della chiamata', () => {
    const key = 'tony-stark.caricamento-campagna-pausa';
    const p = clone(EX.esempi[key]) as Record<string, unknown>;
    at(p, 'mcp.args').name = '[HQ] Altra campagna';
    expect(build(key, p).ok).toBe(false);
  });
});

describe('modifica di una bozza da chi approva', () => {
  const key = 'clark-kent.richiesta-recensione';
  it('il testo modificato in cima si riallinea in mcp.params.body.message', () => {
    const before = EX.esempi[key] as Record<string, unknown>;
    const edited = {
      ...clone(before),
      testo: 'Ciao Giulia! Una recensione ci aiuterebbe. Rispondi STOP per non riceverne.',
    };
    const r = reconcileEditedPayload(before, edited);
    expect(r.issue).toBeNull();
    expect(at(r.payload as Record<string, unknown>, 'mcp.params.body').message).toBe(edited.testo);
    expect(build(key, r.payload).ok).toBe(true);
  });

  it('una modifica incoerente (testo diverso dalla chiamata, non allineabile) è rifiutata con un messaggio chiaro', () => {
    const before = EX.esempi[key] as Record<string, unknown>;
    const edited = clone(before);
    at(edited, 'mcp.params.body').message = 'Un altro testo';
    expect(reconcileEditedPayload(before, edited).issue).toMatch(/testo della chiamata diverso/);
    expect(payloadCoherenceIssue(edited)).toMatch(/testo/);
    expect(payloadCoherenceIssue(before)).toBeNull();
  });
});

describe('crea-workflow-bozza: source e settings sono oggetti chiusi', () => {
  const KEY = 'giovanni.crea-workflow-bozza';
  const mutate = (path: string, patch: Record<string, unknown>) => {
    const p = clone(EX.esempi[KEY]) as Record<string, unknown>;
    Object.assign(at(p, path), patch);
    return p;
  };
  it('il corpo del prompt è conforme', () => expect(issues(KEY, EX.esempi[KEY])).toEqual([]));
  it('un campo in più in source è rifiutato', () => {
    expect(issues(KEY, mutate('mcp.params.body.source', { webhook: 'https://x.test' })).join('\n')).toMatch(
      /webhook/,
    );
  });
  it('un campo in più in settings (senderAddress) è rifiutato', () => {
    expect(issues(KEY, mutate('mcp.params.body.settings', { senderAddress: 'a@b.it' })).join('\n')).toMatch(
      /senderAddress/,
    );
  });
  it('settings con tipo sbagliato è rifiutato', () => {
    expect(issues(KEY, mutate('mcp.params.body.settings', { allowReEntry: 'si' })).length).toBeGreaterThan(0);
  });
});

describe('wanda-maximoff.pubblica-post ha uno schema del payload', () => {
  const KEY = 'wanda-maximoff.pubblica-post';
  const good = {
    socialPlanId: 'p',
    itemRef: 'p1',
    canali: ['facebook'],
    formato: 'post',
    scheduledAt: '2027-01-05T17:00:00.000Z',
    caption: 'Ciao',
    media: [{ driveFileId: 'f1', nome: 'a.png', tipo: 'image/png' }],
  };
  it('esiste ed è chiuso; con gli account porta le sue chiamate', () => {
    expect(action(KEY).inputSchema).toBeTruthy();
    expect(issues(KEY, good)).toEqual([]);
    expect(issues(KEY, { ...good, extra: 1 }).join('\n')).toMatch(/extra/);
    expect(issues(KEY, { ...good, media: undefined }).length).toBeGreaterThan(0);
    const auto = {
      ...good,
      account: [{ id: 'fb_1', canale: 'facebook', nome: 'Palestra Demo' }],
      utente: { id: 'u_1', nome: 'Agenzia' },
      locationId: 'loc_1',
    };
    expect(issues(KEY, withSocialPostCalls(auto))).toEqual([]);
  });
});

describe('tony-stark.creativita-statiche ha uno schema del payload (spesa: senza non si approva)', () => {
  const KEY = 'tony-stark.creativita-statiche';
  const good = {
    idVarianti: ['v1', 'v2', 'v3'],
    formati: ['1080x1350', '1080x1920'],
    immagini: 6,
    servizio: 'muapi',
    modello: 'flux',
  };
  it('esiste ed è chiuso', () => {
    expect(action(KEY).inputSchema).toBeTruthy();
    expect(issues(KEY, good)).toEqual([]);
    expect(issues(KEY, { ...good, extra: 1 }).join('\n')).toMatch(/extra/);
    expect(issues(KEY, { ...good, immagini: 0 }).length).toBeGreaterThan(0);
    expect(issues(KEY, { ...good, formati: ['640x480'] }).length).toBeGreaterThan(0);
  });
});
