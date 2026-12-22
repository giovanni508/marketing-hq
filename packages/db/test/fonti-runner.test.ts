import { writeFileSync } from 'node:fs';
import { mcpToolPolicies } from '@hq/connectors';
import {
  type ClaudeRunRequest,
  type ClaudeStreamEvent,
  FakeExecutor,
  type FakeReply,
  REVIEW_DATA_LIMITS,
  Runner,
  renderHqOutput,
} from '@hq/core';
import { driveOutputWriter } from '@hq/drive';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/** Fonti delle ricerche (decisioni 490-494) con il Runner vero e il modello finto. */

const AUTOMATION = 'clark-kent.risposta-recensioni';
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const GOOD = JSON.stringify({
  scores: { 'tono-brand': 5, empatia: 4.8, italiano: 4.9 },
  issues: [],
  summary: 'ottima',
});
const SELF = {
  attempt: 1,
  scores: { 'tono-brand': 4.8, empatia: 4.8, italiano: 4.9 },
  weakest: null,
  notes: '',
};

const delivery = (over: Record<string, unknown> = {}) =>
  renderHqOutput({
    schema: 'hq-output/1',
    agent: 'clark-kent',
    automationId: AUTOMATION,
    status: 'ok',
    summary: 'Guardati i prezzi',
    drafts: [],
    selfAssessment: SELF,
    ...over,
  } as never);

const PAGE = 'https://concorrente.example/prezzi';
const fetched = (url = PAGE, isError = false): ClaudeStreamEvent[] => [
  { type: 'tool_use', id: `f-${url}`, name: 'WebFetch', input: { url: `${url}?token=finto`, prompt: 'p' } },
  { type: 'tool_result', toolUseId: `f-${url}`, isError, content: 'Prezzi: 30 euro' },
];

/** clark-kent con l'operazione MCP dichiarata: senza, la bozza non si esegue da una run. */
const execAgents = () => ({
  get: (slug: string) => {
    const a = w.registry.get(slug);
    if (!a) return a;
    const actions = a.manifest.actions.map((x) =>
      x.id === 'rispondi-recensione'
        ? { ...x, mcpOperations: ['reviews.reply'], inputSchema: { type: 'object', properties: {} } }
        : x,
    );
    return { ...a, manifest: { ...a.manifest, actions } };
  },
});

const isSources = (prompt: string) => prompt.startsWith('## Fonti mancanti');

async function run(
  reply: (kind: 'draft' | 'sources' | 'repair', req: ClaudeRunRequest, executor: FakeExecutor) => FakeReply,
  critique: (prompt: string) => string = () => GOOD,
  over: Record<string, unknown> = {},
) {
  const asked: string[] = [];
  const executor: FakeExecutor = new FakeExecutor({
    responder: (req): FakeReply => {
      if (req.meta.phase === 'critique') return critique(req.prompt);
      if (req.meta.phase === 'light') return 'Riassunto.';
      const kind = isSources(req.prompt)
        ? 'sources'
        : req.prompt.startsWith('## Correzione del formato')
          ? 'repair'
          : 'draft';
      asked.push(kind);
      if (kind === 'sources') expect(req.allowedTools).toEqual([]);
      return reply(kind, req, executor);
    },
  });
  const runner = new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: over.approvedDraftId ? execAgents() : w.registry,
    // l'esecuzione vuole il registro vero dei connettori (strumenti di scrittura)
    ...(over.approvedDraftId ? { mcpTools: mcpToolPolicies() } : { mcpReadTools: { ghl: ['list_reviews'] } }),
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
  } as never);
  const r = await runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId: AUTOMATION,
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
    ...over,
  });
  const events = (
    await w.root.db.pg.query<{ kind: string; message: string; data: Record<string, unknown> | null }>(
      'select kind, message, data from run_events where run_id = $1 order by seq',
      [r.run.id],
    )
  ).rows;
  const sources = (r.run.output as { sources?: Array<{ label: string; url: string | null }> })?.sources ?? [];
  return { r, asked, events, sources, calls: executor.calls };
}

const added = (events: Array<{ message: string }>) =>
  events.some((e) => e.message.startsWith('Fonti aggiunte dal sistema'));

describe('fonti nelle run', () => {
  it('già citate: nessuna correzione', async () => {
    const x = await run(() => ({
      text: delivery({ sources: [{ label: 'Listino', url: PAGE }] }),
      events: fetched(),
    }));
    expect(x.r.outcome).toBe('delivered');
    expect(x.asked).toEqual(['draft']);
    expect(x.sources).toEqual([expect.objectContaining({ label: 'Listino', url: PAGE, tool: 'WebFetch' })]);
    expect(added(x.events)).toBe(false);
    expect(x.events.find((e) => e.kind === 'tool_result')?.data).toMatchObject({
      web: [{ url: PAGE, via: 'fetch' }],
    });
  });

  it('mancanti: una sola correzione, nessun tentativo in più, indirizzi inventati scartati', async () => {
    const x = await run((kind) =>
      kind === 'sources'
        ? JSON.stringify([
            { url: PAGE, label: 'i prezzi del concorrente' },
            { url: 'https://inventata.example', label: 'no' },
          ])
        : { text: delivery(), events: fetched() },
    );
    expect(x.r.outcome).toBe('delivered');
    expect(x.asked).toEqual(['draft', 'sources']);
    expect(x.r.run.attempts).toBe(1);
    expect(x.sources.map((s) => [s.label, s.url])).toEqual([['i prezzi del concorrente', PAGE]]);
    expect(JSON.stringify(x.sources)).not.toContain('token');
  });

  it('risposta illeggibile o chiamata fallita: il codice completa e la run è consegnata', async () => {
    for (const bad of [{ text: 'non lo so' }, { text: '', error: 'limite raggiunto' }]) {
      const x = await run((kind) => (kind === 'sources' ? bad : { text: delivery(), events: fetched() }));
      expect(x.r.outcome).toBe('delivered');
      expect(x.asked).toEqual(['draft', 'sources']);
      expect(x.sources.map((s) => s.url)).toEqual([PAGE]);
      expect(x.sources[0]?.label).toBe(
        "Pagina letta nella run, non citata dall'agente: concorrente.example/prezzi",
      );
      expect(added(x.events)).toBe(true);
    }
  });

  it('dopo una riparazione del formato le fonti si chiedono lo stesso, senza fallire', async () => {
    const x = await run((kind) => {
      if (kind === 'draft') return { text: 'niente blocco', events: fetched() };
      return kind === 'repair' ? delivery() : 'boh';
    });
    expect(x.r.outcome).toBe('delivered');
    expect(x.asked).toEqual(['draft', 'repair', 'sources']);
    expect(x.r.run.attempts).toBe(1);
    expect(x.sources.map((s) => s.url)).toEqual([PAGE]);
  });

  it('serve una scelta: nessuna correzione, ma le pagine aperte ci sono', async () => {
    const x = await run(() => ({
      text: delivery({ status: 'needs_input', questions: ['Quale sede?'] }),
      events: fetched(),
    }));
    expect(x.asked).toEqual(['draft']);
    expect(x.sources.map((s) => s.url)).toEqual([PAGE]);
  });

  it('pagina non letta o web non usato: niente correzione e niente aggiunte', async () => {
    for (const events of [fetched(PAGE, true), []]) {
      const x = await run(() => ({ text: delivery(), events }));
      expect(x.r.outcome).toBe('delivered');
      expect(x.asked).toEqual(['draft']);
      expect(x.sources).toEqual([]);
      if (events.length)
        expect(x.events.find((e) => e.kind === 'tool_result')?.data).toMatchObject({ webFailed: [PAGE] });
    }
  });

  it('negli eventi di una ricerca gli indirizzi sono puliti, anche quelli nel JSON e nell’input', async () => {
    const events: ClaudeStreamEvent[] = [
      {
        type: 'tool_use',
        id: 'f',
        name: 'WebFetch',
        input: { url: `${PAGE}?token=finto`, prompt: 'leggi https://a.example/?sid=finto' },
      },
      { type: 'tool_result', toolUseId: 'f', isError: true, content: `errore su ${PAGE}?token=finto` },
      { type: 'tool_use', id: 's', name: 'WebSearch', input: { query: 'prezzi' } },
      {
        type: 'tool_result',
        toolUseId: 's',
        isError: false,
        content: 'Links: [{"title":"t","url":"https:\\/\\/a.example\\/p?x=1\\u0026token=finto"}]',
      },
    ];
    const x = await run(() => ({ text: delivery({ sources: [{ label: 'Listino', url: PAGE }] }), events }));
    expect(x.r.outcome).toBe('delivered');
    const saved = JSON.stringify(x.events);
    expect(saved).not.toContain('finto');
    expect(saved).toContain('https://a.example/p?x=1');
    expect(x.events.find((e) => e.kind === 'tool_use')?.data).toEqual({
      url: PAGE,
      prompt: 'leggi https://a.example/',
    });
  });

  it('il giro «solo fonti» non ha strumenti e il suo costo si conta anche se fallisce', async () => {
    const x = await run((kind) =>
      kind === 'sources'
        ? {
            text: '',
            events: [
              { type: 'usage', model: 'claude-sonnet-fake', inputTokens: 7000, outputTokens: 1 },
              { type: 'result', text: 'limite', isError: true, durationMs: 1, costUsd: 2 },
            ],
          }
        : { text: delivery(), events: fetched(), costUsd: 1 },
    );
    expect(x.r.outcome).toBe('delivered');
    expect(x.calls.find((c) => isSources(c.prompt))?.noTools).toBe(true);
    // 1 della bozza e 2 del giro fallito (l'autocritica finta non costa), in euro
    expect(x.r.run.costEstimatedEur).toBeCloseTo(3 * 0.92, 4);
  });

  it('nessun indirizzo che entri nella richiesta: niente chiamata, completa il codice', async () => {
    const long = `https://concorrente.example/${'a'.repeat(600)}`;
    const x = await run(() => ({ text: delivery(), events: fetched(long) }));
    expect(x.asked).toEqual(['draft']);
    expect(x.sources.map((s) => s.url)).toEqual([long]);
  });

  it('le fonti che porterebbero la consegna oltre il limite del revisore restano fuori dal giro', async () => {
    const size = (n: number) =>
      delivery({
        report: { title: 'R', folder: '06_Report', format: 'md', content: 'a'.repeat(n), data: null },
      });
    const full = size(REVIEW_DATA_LIMITS.deliverable - size(0).length);
    expect(full).toHaveLength(REVIEW_DATA_LIMITS.deliverable);
    const x = await run((kind) =>
      kind === 'sources'
        ? JSON.stringify([{ url: PAGE, label: 'prezzi' }])
        : { text: full, events: fetched() },
    );
    expect(x.r.outcome).toBe('delivered');
    expect(x.r.run.attempts).toBe(1);
    expect(x.sources.map((s) => s.url)).toEqual([PAGE]);
  });

  it('se le fonti non arrivano le mette il codice prima del revisore, anche al tentativo dopo', async () => {
    let critiques = 0;
    const seen: string[] = [];
    const x = await run(
      (kind) => (kind === 'sources' ? 'boh' : { text: delivery(), events: fetched() }),
      (prompt) => {
        seen.push(prompt);
        critiques++;
        return critiques === 1
          ? JSON.stringify({
              scores: { 'tono-brand': 2, empatia: 4.8, italiano: 4.9 },
              issues: ['il tono'],
              summary: 'da rifare',
              evidence: { 'tono-brand': 'livello 2: freddo' },
              fixes: ['scalda il tono'],
            })
          : GOOD;
      },
    );
    expect(x.r.outcome).toBe('delivered');
    expect(x.asked).toEqual(['draft', 'sources', 'draft']);
    for (const prompt of seen) expect(prompt).toContain("Pagina letta nella run, non citata dall'agente");
  });

  it('una guardia sparita durante il giro «solo fonti» ferma la run', async () => {
    const x = await run((kind, req, executor) => {
      if (kind === 'draft') return { text: delivery(), events: fetched() };
      writeFileSync(req.actionGuard?.logFile as string, '');
      (executor as unknown as { options: { guard: string } }).options.guard = 'inactive';
      return { text: '[]', events: fetched('https://altro.example/x') };
    });
    expect(x.r.outcome).toBe('failed');
    expect(x.r.run.error).toContain('guardia delle azioni non attiva');
  });

  it('l’esecuzione di una bozza approvata non registra pagine: resta com’era', async () => {
    const draft = await w.operatore.drafts.create({
      workspaceId: WS,
      runId: null,
      clientId: CLIENT,
      agentSlug: 'clark-kent',
      actionId: 'rispondi-recensione',
      level: 'action',
      isPublication: true,
      title: 'Risposta',
      rationale: '',
      estimatedImpact: null,
      estimatedCostEur: null,
      payload: {
        reviewId: 'r1',
        mcp: { operationId: 'reviews.reply', params: { body: { reviewId: 'r1', text: 'Grazie' } } },
      },
      originalPayload: null,
      diff: null,
      status: 'pending',
      decisionReason: null,
      createdBy: U.operatore,
      executedAt: null,
      executionResult: null,
      driveLinks: [],
      lockedBy: null,
      lockedUntil: null,
    } as never);
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    const x = await run(
      () => ({ text: delivery(), events: fetched() }),
      () => GOOD,
      { approvedDraftId: draft.id, automationId: null },
    );
    const results = x.events.filter((e) => e.kind === 'tool_result');
    expect(results).toHaveLength(1);
    expect(Object.keys(results[0]?.data ?? {})).not.toContain('webFailed');
  });

  it('scheda della bozza e report `.md` su Drive con «## Fonti», mai nel file da pubblicare', async () => {
    const x = await run(() => ({
      text: delivery({
        drafts: [
          {
            actionId: 'rispondi-recensione',
            level: 'action',
            isPublication: true,
            title: 'Risposta',
            rationale: 'r',
            estimatedImpact: null,
            estimatedCostEur: null,
            payload: { reviewId: 'r1', testo: 'Grazie' },
            files: [{ folder: '06_Report', title: 'Testo da pubblicare', format: 'md', content: 'Grazie' }],
          },
        ],
        report: { title: 'Analisi', folder: '06_Report', format: 'md', content: '# Analisi', data: null },
      }),
      events: fetched(),
    }));
    expect(x.r.outcome).toBe('delivered');
    const files = (x.r.run.output as { files: Array<{ name: string; url: string }> }).files;
    const read = async (part: string) => {
      const link = x.r.files.find((f) => f.name.includes(part));
      return (await w.drive.readText(link?.fileId as string)) ?? '';
    };
    expect(files).toHaveLength(3);
    expect(await read('Bozza')).toContain('## Fonti');
    expect(await read('Analisi')).toContain(PAGE);
    expect(await read('Testo')).toBe('Grazie');
    expect(JSON.stringify(x.r.draft?.payload)).not.toContain('concorrente.example');
  });
});
