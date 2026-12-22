import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildClaudeArgs,
  CLAUDE_REFUSAL_TEXT,
  type ClaudeLiveRequest,
  type ClaudeLiveSignal,
  type ClaudeRunRequest,
  draftFilesOf,
  FakeExecutor,
  LiveFeed,
  newParseState,
  parsePartialJson,
  parseStreamLine,
  RunLive,
  readLiveDelivery,
  runStationStatus,
} from '../src/index.ts';

const lines = readFileSync(
  fileURLToPath(new URL('./fixtures/stream/parziale.jsonl', import.meta.url)),
  'utf8',
)
  .split('\n')
  .filter(Boolean);

const parse = (input: string[]) => {
  const state = newParseState();
  const live: ClaudeLiveSignal[] = [];
  const events = input.flatMap((l) => parseStreamLine(l, state, (s) => live.push(s)));
  return { events, live };
};

describe('stream-json con il testo parziale', () => {
  it('dà i segnali dal vivo senza ragionamento, input degli strumenti né sotto-agenti', () => {
    const { live } = parse(lines);
    expect(live).toEqual([
      { type: 'message' },
      { type: 'retry' },
      { type: 'block', block: 'thinking' },
      { type: 'block', block: 'tool_use', tool: 'Read' },
      { type: 'block', block: 'text' },
      { type: 'text_delta', text: 'Preparo la ' },
      { type: 'text_delta', text: 'landing.' },
      { type: 'text', text: 'Preparo la landing.' },
    ]);
    expect(JSON.stringify(live)).not.toContain('riservato');
  });

  it('gli eventi della run non cambiano: le righe parziali non ne aggiungono', () => {
    const without = lines.filter((l) => !l.includes('"stream_event"') && !l.includes('api_retry'));
    expect(parse(lines).events).toEqual(parse(without).events);
  });

  it.each([
    [
      'nel riepilogo',
      ['{"type":"result","subtype":"success","stop_reason":"refusal","result":"","duration_ms":1}'],
    ],
    [
      'nel message_delta',
      [
        '{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"refusal"}}}',
        '{"type":"result","subtype":"success","result":"mezza","duration_ms":1}',
      ],
    ],
    [
      'nel messaggio',
      [
        '{"type":"assistant","message":{"content":[],"stop_reason":"refusal"}}',
        '{"type":"result","subtype":"success","result":"","duration_ms":1}',
      ],
    ],
  ])('riconosce il rifiuto (%s)', (_name, input) => {
    expect(parse(input).events.find((e) => e.type === 'result')).toMatchObject({
      isError: true,
      text: CLAUDE_REFUSAL_TEXT,
    });
  });

  it('il flag del testo parziale parte solo se qualcuno ascolta', () => {
    const request: ClaudeRunRequest = {
      prompt: 'p',
      systemPrompt: '',
      model: 'haiku',
      allowedTools: [],
      cwd: '.',
      meta: { runId: 'r', agentSlug: 'a', phase: 'draft' },
    };
    expect(buildClaudeArgs(request)).not.toContain('--include-partial-messages');
    expect(buildClaudeArgs({ ...request, onLive: () => {} } as ClaudeRunRequest)).toContain(
      '--include-partial-messages',
    );
  });
});

const LANDING = '<!doctype html>\n<h1>Dieci sedute "vere" 💪</h1>\n<p>Percorso C:\\palestra</p>';
const DELIVERY = `Preparo la **landing** per il pacchetto.\n\n\`\`\`json hq-output\n${JSON.stringify({
  schema: 'hq-output/1',
  status: 'ok',
  drafts: [
    {
      actionId: 'landing',
      title: 'Dieci sedute',
      payload: { a: [1, true, null] },
      files: [{ folder: '06_Report', title: 'landing', format: 'html', content: LANDING }],
    },
  ],
  report: null,
})}\n\`\`\``;

describe('consegna che arriva a pezzi', () => {
  it('spezzata in ogni punto: mai un errore, la prosa senza il blocco, il file che cresce', () => {
    let longest = '';
    const doings = new Set<string>();
    for (let i = 0; i <= DELIVERY.length; i++) {
      const r = readLiveDelivery(DELIVERY.slice(0, i));
      expect(r.text).not.toContain('`');
      expect(r.text).not.toContain('hq-output');
      expect(r.text.length).toBeLessThanOrEqual(400);
      if (r.doing) doings.add(r.doing);
      if (r.artifact) {
        expect(LANDING.startsWith(r.artifact.content), `a ${i}`).toBe(true);
        expect(r.artifact.content.length).toBeGreaterThanOrEqual(longest.length);
        longest = r.artifact.content;
        if (!r.artifact.complete) expect(r.doing).toBe('sta scrivendo il file «landing»');
      }
    }
    expect(longest).toBe(LANDING);
    expect([...doings]).toContain('sta scrivendo «Dieci sedute»');
    expect(readLiveDelivery(DELIVERY)).toMatchObject({
      text: 'Preparo la landing per il pacchetto.',
      artifact: { kind: 'html', name: 'landing.html', complete: true },
    });
  });

  it('il report: nome e contenuto parziale; i tetti del contratto', () => {
    const head = 'Ok\n```json hq-output\n{"report":{"title":"Analisi","format":"md","content":"';
    expect(readLiveDelivery(`${head}riga 1\\nriga`)).toEqual({
      text: 'Ok',
      open: false,
      doing: 'sta scrivendo il report «Analisi»',
      artifact: { kind: 'testo', name: 'Analisi.md', content: 'riga 1\nriga', complete: false },
    });
    const big = readLiveDelivery(
      `${'parola '.repeat(300)}\n\`\`\`json hq-output\n{"report":{"content":"${'x'.repeat(70_000)}`,
    );
    expect(big.artifact?.content).toHaveLength(60_000);
    expect(big.text.length).toBeLessThanOrEqual(400);
  });

  it('del revisore si mostra solo la sua frase, mai il JSON', () => {
    const json = '{"scores":{"tono":{"score":4}},"issues":["x"],"summary":"Manca un dettaglio';
    for (let i = 0; i <= json.length; i++) expect(readLiveDelivery(json.slice(0, i)).text).not.toContain('{');
    expect(readLiveDelivery(json).text).toBe('Manca un dettaglio');
  });

  it('il JSON parziale non lancia su testo che non è JSON', () => {
    for (const s of ['{"a":}', '[,,', '{a:1}', '{"a":"\\u12', 'ciao', '{"__proto__":{"x":1}}'])
      expect(() => parsePartialJson(s)).not.toThrow();
  });
});

describe('LiveFeed', () => {
  afterEach(() => vi.useRealTimers());
  const ids = {
    workspaceId: '00000000-0000-4000-8000-000000000001',
    runId: '00000000-0000-4000-8000-000000000002',
    agentSlug: 'clark-kent',
    clientId: null,
  };

  it('pubblica al massimo ogni 2,5 secondi, solo se cambia, più il messaggio finale', () => {
    vi.useFakeTimers();
    const sent: RunLive[] = [];
    const feed = new LiveFeed({ ...ids, publisher: { publish: (l) => void sent.push(l) } });
    feed.startPhase('draft', 1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ state: 'ragiona', text: '', chars: 0, artifact: null });
    for (const c of 'Scrivo la bozza.') feed.signal({ type: 'text_delta', text: c });
    vi.advanceTimersByTime(2499);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ state: 'scrive', text: 'Scrivo la bozza.', chars: 16 });
    // il blocco intero che arriva dopo i pezzi non si conta due volte (né come segnale né come evento della run)
    feed.signal({ type: 'text', text: 'Scrivo la bozza.' });
    feed.text('Scrivo la bozza.');
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(2);
    feed.signal({ type: 'retry' });
    expect(sent[2]?.state).toBe('attende');
    feed.signal({ type: 'tool_use', id: 't1', tool: 'mcp__ghl__list_reviews' });
    feed.close();
    expect(sent[3]).toMatchObject({ state: 'usa_strumento', doing: 'sta consultando un collegamento' });
    feed.signal({ type: 'tool_result', id: 't1' });
    vi.advanceTimersByTime(10_000);
    expect(sent).toHaveLength(4);
    for (const s of sent) expect(() => RunLive.parse(s)).not.toThrow();
  });

  it('il file resta mostrato mentre il revisore rilegge; un trasporto rotto non fa danni', async () => {
    vi.useFakeTimers();
    const sent: RunLive[] = [];
    const feed = new LiveFeed({ ...ids, publisher: { publish: (l) => void sent.push(l) } });
    feed.startPhase('draft', 1);
    feed.text(DELIVERY);
    feed.startPhase('critique', 1);
    feed.close();
    expect(sent.at(-1)).toMatchObject({
      phase: 'critique',
      doing: 'sta rileggendo la bozza con la rubrica',
      artifact: { name: 'landing.html', complete: true },
    });
    const broken = new LiveFeed({
      ...ids,
      publisher: { publish: () => Promise.reject(new Error('rete')) },
    });
    const throwing = new LiveFeed({
      ...ids,
      publisher: {
        publish: () => {
          throw new Error('rete');
        },
      },
    });
    for (const f of [broken, throwing]) expect(() => f.startPhase('draft', 1)).not.toThrow();
  });
});

describe('avanzamento vero', () => {
  const phase = (message: string, p: string) => ({ kind: 'phase' as const, message, data: { phase: p } });
  const text = (message: string) => ({ kind: 'text' as const, message, data: null });

  it('segue la fase e l’ultima frase, mai il tempo e mai il JSON', () => {
    expect(runStationStatus([])).toEqual({ progress: 0.05, message: 'Preparo il lavoro…' });
    const events = [phase('Bozza (opus)', 'draft'), text('Leggo il playbook. Poi scrivo la **landing**.')];
    expect(runStationStatus(events)).toEqual({ progress: 0.2, message: 'Poi scrivo la landing.' });
    const review = [
      ...events,
      text(DELIVERY),
      phase('Bozza: completata', 'draft'),
      phase('Autocritica con la rubrica (tentativo 1) (opus)', 'critique'),
      text('{"scores":{}}'),
    ];
    expect(runStationStatus(review)).toEqual({ progress: 0.65, message: 'Rileggo la bozza con la rubrica…' });
    // la revisione non fa tornare indietro la barra
    expect(runStationStatus([...review, phase('Revisione (tentativo 2) (opus)', 'draft')])).toEqual({
      progress: 0.65,
      message: 'Sto correggendo la bozza…',
    });
    expect(
      runStationStatus([...review, { kind: 'score', message: 'x', data: { passed: true } }]).progress,
    ).toBe(0.9);
  });
});

describe('file delle bozze', () => {
  it('solo testo entro 200.000 caratteri, posizioni senza buchi', () => {
    const r = draftFilesOf([
      { title: 'enorme', format: 'md', content: 'x'.repeat(200_001) },
      { title: 'foto', format: 'png', content: 'x' },
      { title: 'al limite', format: 'json', content: '💪'.repeat(200_000) },
      { title: 'note.csv', format: 'csv', content: 'a,b' },
    ]);
    expect(r.skipped).toEqual(['enorme.md', 'foto.png']);
    expect(r.rows.map((x) => [x.name, x.mime, x.position])).toEqual([
      ['al limite.json', 'application/json', 0],
      ['note.csv', 'text/csv', 1],
    ]);
  });
});

describe('FakeExecutor che si muove (simulazione)', () => {
  const run = async (eventDelayMs: number) => {
    const signals: ClaudeLiveSignal[] = [];
    const executor = new FakeExecutor({ responder: () => 'x'.repeat(2000), eventDelayMs });
    const request: ClaudeLiveRequest = {
      prompt: 'p',
      systemPrompt: 's',
      model: 'opus',
      allowedTools: [],
      cwd: '.',
      meta: { runId: 'r', agentSlug: 'tony-stark', phase: 'draft' },
      onLive: (s) => signals.push(s),
    };
    for await (const _ of executor.run(request)) void _;
    return signals;
  };

  it('manda il testo a pezzi solo con la pausa tra gli eventi', async () => {
    expect(await run(0)).toEqual([]);
    const signals = await run(1);
    const text = signals.flatMap((s) => (s.type === 'text_delta' ? [s.text] : [])).join('');
    expect(signals.filter((s) => s.type === 'text_delta').length).toBeGreaterThan(5);
    expect(text).toBe('x'.repeat(2000));
  });
});
