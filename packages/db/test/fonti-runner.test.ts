import { type ClaudeStreamEvent, FakeExecutor, type FakeReply, Runner, renderHqOutput } from '@hq/core';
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

const isSources = (prompt: string) => prompt.startsWith('## Fonti mancanti');

async function run(reply: (kind: 'draft' | 'sources' | 'repair') => FakeReply) {
  const asked: string[] = [];
  const executor = new FakeExecutor({
    responder: (req): FakeReply => {
      if (req.meta.phase === 'critique') return GOOD;
      if (req.meta.phase === 'light') return 'Riassunto.';
      const kind = isSources(req.prompt)
        ? 'sources'
        : req.prompt.startsWith('## Correzione del formato')
          ? 'repair'
          : 'draft';
      asked.push(kind);
      if (kind === 'sources') expect(req.allowedTools).toEqual([]);
      return reply(kind);
    },
  });
  const runner = new Runner({
    store: w.operatore,
    executor,
    drive: w.drive,
    bus: w.bus,
    agents: w.registry,
    mcpReadTools: { ghl: ['list_reviews'] },
    outputWriter: driveOutputWriter({ drive: w.drive, store: w.operatore.clients }),
  } as never);
  const r = await runner.launch({
    workspaceId: WS,
    agentSlug: 'clark-kent',
    clientId: CLIENT,
    automationId: AUTOMATION,
    launchedBy: U.operatore,
    deviceId: DEVICE.operatore,
  });
  const events = (
    await w.root.db.pg.query<{ kind: string; message: string; data: Record<string, unknown> | null }>(
      'select kind, message, data from run_events where run_id = $1 order by seq',
      [r.run.id],
    )
  ).rows;
  const sources = (r.run.output as { sources?: Array<{ label: string; url: string | null }> })?.sources ?? [];
  return { r, asked, events, sources };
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
