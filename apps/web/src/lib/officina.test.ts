import type { ChatMessage, RunEvent, RunLive } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { PlanRunView } from '../data/types';
import { type OfficinaInput, officinaView, publicSourceUrl, safeText, slimRunEvent } from './officina';

/** Campioni nella forma vera: eventi come li scrive il Runner, frasi prese dalle run reali (senza dati veri). */
const WS = '00000000-0000-4000-8000-000000000001';
const RUN = '11111111-1111-4111-8111-111111111111';
const CLIENT = '22222222-2222-4222-8222-222222222222';
const T0 = Date.parse('2026-12-22T09:00:00.000Z');
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

let n = 0;
const ev = (
  s: number,
  kind: RunEvent['kind'],
  message: string,
  data: RunEvent['data'] = null,
  runId = RUN,
): RunEvent => ({ id: `e${++n}`, workspaceId: WS, runId, seq: n, kind, message, data, createdAt: at(s) });

const view = (over: Record<string, unknown> = {}, id = RUN): OfficinaInput['runs'][number] =>
  ({
    client: { id: CLIENT, name: 'Palestra Demo' },
    run: {
      id,
      agentSlug: 'tony-stark',
      clientId: CLIENT,
      automationId: 'tony-stark.pacchetto-annunci',
      status: 'running',
      attempts: 1,
      input: {},
      output: null,
      startedAt: at(0),
      finishedAt: null,
      createdAt: at(0),
      ...over,
    },
  }) as unknown as OfficinaInput['runs'][number];

const input = (over: Partial<OfficinaInput> = {}): OfficinaInput => ({
  runs: [view()],
  events: [],
  live: [],
  messages: [],
  plans: [],
  now: at(10),
  ...over,
});

const PHASE = ev(1, 'phase', 'Bozza (opus)', { phase: 'draft', model: 'opus' });
const NOTE = ev(5, 'text', 'Controllo lo schema di consegna prima di comporre la bozza.');
const READ = ev(6, 'tool_use', 'Read', { file_path: 'c:\\Users\\x\\agents\\_shared\\formato-output.md' });
const RESULT = ev(7, 'tool_result', 'contenuto grezzo del file, con 333 0000000', { toolUseId: 't1' });
const CRITIQUE = ev(40, 'phase', 'Autocritica con la rubrica (tentativo 1) (opus)', { phase: 'critique' });
const VERDICT_TEXT = ev(50, 'text', '{"scores":{"hook":{"score":4}},"summary":"Non passa ancora."}');
const SCORE = ev(51, 'score', 'Tentativo 1: bocciato (hook)', {
  attempt: 1,
  passed: false,
  summary: 'Pacchetto solido, non passa ancora perché V3 ha un hook debole.',
  issues: ['In V3 sostituisci l’hook con uno che porti subito il fatto del cliente.'],
  scores: { hook: 4 },
});
const REVISION = ev(52, 'phase', 'Revisione (tentativo 2) (opus)', { phase: 'draft' });
const ANSWER = ev(
  90,
  'text',
  'Ho riscritto la V3 come chiesto dal revisore: nuovo hook e testo più corto.\n\n```json hq-output\n{"a":1}\n```',
);

describe('il banco di un agente al lavoro', () => {
  it('titolo, cliente, passi e frase del momento, senza input né risultati degli strumenti', () => {
    const v = officinaView(input({ events: [PHASE, NOTE, READ, RESULT] }));
    const bench = v.benches[0];
    expect(bench).toMatchObject({
      runId: RUN,
      agentSlug: 'tony-stark',
      clientName: 'Palestra Demo',
      step: 'capisce',
      attempt: 1,
      quietSince: null,
      building: null,
    });
    expect(bench?.title).toBeTruthy();
    expect(bench?.steps.map((s) => s.state)).toEqual(['ora', 'dopo', 'dopo', 'dopo', 'dopo']);
    const all = JSON.stringify(v);
    expect(all).not.toContain('formato-output');
    expect(all).not.toContain('333 0000000');
    expect(v.talk.map((l) => l.text)).toEqual([
      'Controllo lo schema di consegna prima di comporre la bozza.',
    ]);
  });

  it('il revisore parla con score.data, l’agente risponde dopo la revisione', () => {
    const v = officinaView(
      input({ events: [PHASE, NOTE, CRITIQUE, VERDICT_TEXT, SCORE, REVISION, ANSWER], now: at(95) }),
    );
    expect(v.talk.map((l) => [l.who.kind, l.to, l.tone])).toEqual([
      ['agente', null, 'normale'],
      ['revisore', 'Kai', 'attenzione'],
      ['revisore', 'Kai', 'attenzione'],
      ['agente', 'Revisore', 'normale'],
    ]);
    expect(JSON.stringify(v.talk)).not.toContain('scores');
    expect(v.talk.at(-1)?.text).not.toContain('hq-output');
    expect(v.benches[0]).toMatchObject({ step: 'costruisce', attempt: 2 });
  });

  it('cerca: le fonti vengono da pagine lette e risultati di ricerca, ripulite', () => {
    const search = ev(
      8,
      'tool_result',
      'Web search results for query: "x"\n\nLinks: [{"title":"T","url":"https://guida.example/prova?utm_source=x"}]',
      { toolUseId: 's' },
    );
    const fetch = ev(9, 'tool_use', 'WebFetch', { url: 'https://www.sito.example/pagina?token=abc' });
    const v = officinaView(input({ events: [PHASE, fetch, search] }));
    expect(v.benches[0]?.step).toBe('cerca');
    expect(v.benches[0]?.sources).toEqual([
      { url: 'https://guida.example/prova', label: 'guida.example/prova' },
      { url: 'https://www.sito.example/pagina', label: 'sito.example/pagina' },
    ]);
  });

  it('cerca: valgono le pagine annotate dal computer; quella che non si è aperta non è una fonte', () => {
    const web = ev(8, 'tool_result', 'contenuto', {
      toolUseId: 's',
      web: [
        { url: 'https://guida.example/prova?id=7', via: 'search' },
        { url: 'http://192.168.1.4/interno', via: 'fetch' },
      ],
    });
    const open = ev(9, 'tool_use', 'WebFetch', { url: 'https://chiuso.example/a' });
    const failed = ev(10, 'tool_result', 'errore', { webFailed: ['https://chiuso.example/a'] });
    const events = [PHASE, web, open, failed];
    const expected = [{ url: 'https://guida.example/prova?id=7', label: 'guida.example/prova' }];
    expect(officinaView(input({ events })).benches[0]?.sources).toEqual(expected);
    // lo stesso dopo l'alleggerimento fatto dal server
    expect(officinaView(input({ events: events.map(slimRunEvent) })).benches[0]?.sources).toEqual(expected);
  });

  it('il testo dal vivo non ripete ciò che è già una riga', () => {
    const live = {
      workspaceId: WS,
      runId: RUN,
      phase: 'draft',
      attempt: 1,
      at: at(9),
      state: 'scrive',
      text: 'Controllo lo schema di consegna prima di comporre la bozza. Ora scrivo gli angoli.',
      doing: null,
      artifact: null,
    } as unknown as RunLive;
    const v = officinaView(input({ events: [PHASE, NOTE], live: [live] }));
    expect(v.talk.map((l) => l.text)).toEqual([
      'Controllo lo schema di consegna prima di comporre la bozza.',
      'Ora scrivo gli angoli.',
    ]);
  });

  it('costruisce: il file dal vivo resta anche quando il revisore rilegge', () => {
    const live: RunLive = {
      runId: RUN,
      agentSlug: 'tony-stark',
      clientId: CLIENT,
      phase: 'draft',
      attempt: 1,
      state: 'scrive',
      text: 'Metto il prezzo solo in apertura.',
      doing: 'sta scrivendo il file «Landing»',
      chars: 100,
      artifact: { kind: 'html', name: 'Landing.html', content: '<h1>Prova', complete: false },
      at: at(9),
    };
    const v = officinaView(input({ events: [PHASE], live: [live] }));
    expect(v.benches[0]).toMatchObject({ step: 'costruisce', now: 'Sta scrivendo il file «Landing».' });
    expect(v.benches[0]?.building).toEqual(live.artifact);
    expect(v.talk.at(-1)).toMatchObject({ id: `live:${RUN}`, live: true, who: { kind: 'agente' } });
    const later = officinaView(input({ events: [PHASE, CRITIQUE], live: [live], now: at(45) }));
    expect(later.benches[0]?.step).toBe('rivede');
    expect(later.benches[0]?.building?.name).toBe('Landing.html');
    expect(later.talk.some((l) => l.live)).toBe(false);
  });

  it('silenzio onesto dopo 30, 60 e 120 secondi, con una riga sola e id stabile', () => {
    for (const [s, words] of [
      [36, '30 secondi'],
      [70, 'un minuto'],
      [130, '2 minuti'],
    ] as const) {
      const v = officinaView(input({ events: [PHASE], now: at(s) }));
      expect(v.benches[0]?.now).toContain(words);
      expect(v.benches[0]?.quietSince).toBe(at(1));
      expect(v.talk.filter((l) => l.tone === 'fatica').map((l) => l.id)).toEqual([`wait:${RUN}`]);
    }
    expect(officinaView(input({ events: [PHASE], now: at(25) })).benches[0]?.quietSince).toBeNull();
  });

  it('piano: posizione, chi viene dopo e passi in attesa del turno', () => {
    const step = (i: number, agentSlug: string, state: string, liveId: string | null) => ({
      position: i,
      n: i + 1,
      agentSlug,
      automationId: null,
      title: `Kai: Passo ${i + 1}`,
      state,
      reason: null,
      launchable: true,
      liveId,
      startedAt: null,
      finishedAt: null,
      attempt: 0,
      drafts: [],
    });
    const plan = {
      id: 'p1',
      draftId: 'd1',
      clientId: CLIENT,
      status: 'running',
      startedAt: at(0),
      steps: [step(0, 'tony-stark', 'running', RUN), step(1, 'stephen-strange', 'waiting', null)],
    } as unknown as PlanRunView;
    const v = officinaView(input({ plans: [plan] }));
    expect(v.benches[0]).toMatchObject({
      title: 'Kai: Passo 1',
      plan: { draftId: 'd1', position: 1, total: 2 },
    });
    expect(v.benches[0]?.plan?.next).toBe('Kai: Passo 2'); // il nome una volta sola
    expect(v.waiting).toMatchObject([{ kind: 'turno', agentSlug: 'stephen-strange' }]);
  });
});

describe('coda, consegne e conversazione', () => {
  it('in coda, da approvare e finiti oggi; ieri non si vede', () => {
    const v = officinaView(
      input({
        runs: [
          view({ status: 'queued' }, 'job_1'),
          view({ status: 'awaiting_approval', finishedAt: at(5) }, 'r2'),
          view(
            {
              status: 'succeeded',
              finishedAt: at(6),
              output: { summary: 'Fatto.', files: [{ name: 'a.md', url: 'https://drive.example/a' }] },
            },
            'r3',
          ),
          view({ status: 'succeeded', finishedAt: '2026-12-20T09:00:00.000Z' }, 'r4'),
        ],
      }),
    );
    expect(v.benches).toEqual([]);
    expect(v.waiting.map((w) => w.kind)).toEqual(['coda', 'approvazione']);
    expect(v.finished.map((f) => [f.runId, f.summary, f.files.length])).toEqual([['r3', 'Fatto.', 1]]);
  });

  it('fermato dal limite di Claude: è di nuovo in coda, non tra i finiti', () => {
    const error = 'È finito il limite di Claude: riprende alle 15:00. Il lavoro riparte da solo.';
    const v = officinaView(
      input({
        runs: [
          view({ status: 'failed', finishedAt: at(5), error }, 'r1'),
          view({ status: 'failed', finishedAt: at(6), error: 'Consegna non valida' }, 'r2'),
          view({ status: 'queued' }, 'job_1'),
        ],
      }),
    );
    expect(v.finished.map((f) => f.runId)).toEqual(['r2']);
    expect(v.waiting.map((w) => w.kind)).toEqual(['coda']);
  });

  it('un passo che ha fatto una domanda sta davanti a tutti, con la domanda e il passo da cui riprendere', () => {
    const plan = {
      id: 'p1',
      draftId: 'd1',
      status: 'needs_input',
      clientId: CLIENT,
      startedAt: at(0),
      finishedAt: at(9),
      steps: [
        { n: 1, agentSlug: 'bruce-wayne', title: 'Analisi', state: 'done', liveId: 'r1' },
        {
          n: 2,
          agentSlug: 'stephen-strange',
          title: 'Landing',
          state: 'needs_input',
          liveId: 'r2',
          question: 'Quale prezzo metto?',
        },
        { n: 3, agentSlug: 'tony-stark', title: 'Annunci', state: 'waiting', liveId: null },
      ],
    } as unknown as PlanRunView;
    const v = officinaView(input({ runs: [view({ status: 'queued' }, 'job_1')], plans: [plan] }));
    expect(v.waiting.map((w) => w.kind)).toEqual(['risposta', 'coda']);
    expect(v.waiting[0]).toMatchObject({
      question: 'Quale prezzo metto?',
      stepN: 2,
      planDraftId: 'd1',
      agentSlug: 'stephen-strange',
      clientName: 'Palestra Demo',
    });
  });

  it('i messaggi della chat entrano in ordine di tempo, con a chi parlano', () => {
    const msg = {
      id: 'm1',
      createdAt: at(3),
      runId: null,
      kind: 'handoff',
      text: '@Dario tocca a te',
      author: { type: 'agent', agentSlug: 'tony-stark' },
      authorName: 'Kai',
      mentions: [{ type: 'agent', agentSlug: 'stephen-strange', label: 'x' }],
    } as unknown as ChatMessage;
    const v = officinaView(input({ events: [NOTE], messages: [msg] }));
    expect(v.talk.map((l) => l.id)).toEqual(['chat:m1', `e:${NOTE.id}`]);
    expect(v.talk[0]?.to).toBeTruthy();
  });

  it('gli id restano gli stessi quando arrivano altri eventi', () => {
    const first = officinaView(input({ events: [PHASE, NOTE, SCORE] })).talk.map((l) => l.id);
    const more = officinaView(input({ events: [PHASE, NOTE, SCORE, REVISION, ANSWER], now: at(95) }));
    expect(more.talk.map((l) => l.id).slice(0, first.length)).toEqual(first);
  });
});

describe('testo sicuro', () => {
  it('toglie indirizzi, percorsi, email e cellulari', () => {
    const s = safeText(
      'Vedo https://a.example/x?t=1, c:\\Users\\x\\f.md, agents/_shared/f.md, /home/x/y, a@b.example e 333 1234567.',
    );
    expect(s).not.toMatch(/https|Users|agents|home|@|333/);
    expect(safeText('Budget 1.000 euro e/o 2/3 del totale')).toBe('Budget 1.000 euro e/o 2/3 del totale');
  });
  it('fonti: solo pagine pubbliche', () => {
    expect(publicSourceUrl('http://localhost:3000/x')).toBeNull();
    expect(publicSourceUrl('http://192.168.1.4/x')).toBeNull();
    expect(publicSourceUrl('https://u:p@sito.example/x')).toBeNull();
    expect(publicSourceUrl('file:///c:/x')).toBeNull();
    expect(publicSourceUrl('https://sito.example/r/a8f3k2j9d0s8a7f6g5h4j3k2')).toBe('https://sito.example');
  });
  it('alleggerire un evento toglie input e risultati, e ripeterlo non cambia nulla', () => {
    expect(slimRunEvent(READ).data).toBeNull();
    const slim = slimRunEvent(RESULT);
    expect(slim.message).toBe('risposta');
    expect(slimRunEvent(slim)).toEqual(slim);
  });
});
