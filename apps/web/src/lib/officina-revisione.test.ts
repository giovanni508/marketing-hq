import type { ChatMessage, RunEvent, RunLive } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { PlanRunView } from '../data/types';
import { type OfficinaInput, officinaView, safeText } from './officina';

/**
 * Revisione del racconto (decisione 507): stessi fatti stessa uscita, niente righe doppie, nessuna frase falsa, niente
 * che non debba uscire, veloce su una giornata piena.
 */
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

type View = OfficinaInput['runs'][number];
const view = (run: Record<string, unknown> = {}, id = RUN, extra: Record<string, unknown> = {}): View =>
  ({
    client: { id: CLIENT, name: 'Palestra Demo' },
    ...extra,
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
      ...run,
    },
  }) as unknown as View;

const live = (over: Partial<RunLive> = {}): RunLive => ({
  runId: RUN,
  agentSlug: 'tony-stark',
  clientId: CLIENT,
  phase: 'draft',
  attempt: 1,
  state: 'scrive',
  text: '',
  doing: null,
  chars: 0,
  artifact: null,
  at: at(9),
  ...over,
});

const chat = (over: Record<string, unknown>): ChatMessage =>
  ({
    id: 'm1',
    createdAt: at(3),
    runId: null,
    draftId: null,
    kind: 'status',
    text: 'Messaggio',
    author: { type: 'agent', agentSlug: 'tony-stark' },
    authorName: 'Kai',
    mentions: [],
    dedupeKey: null,
    ...over,
  }) as unknown as ChatMessage;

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
const CRITIQUE = ev(40, 'phase', 'Autocritica con la rubrica (tentativo 1) (opus)', { phase: 'critique' });
const PASSED = ev(51, 'score', 'Tentativo 1: approvato', {
  attempt: 1,
  passed: true,
  summary: 'Va bene così.',
  issues: [],
});
const DRAFT = ev(55, 'log', 'Bozza creata: «Pacchetto»', { draft: { id: 'd1', title: 'Pacchetto' } });

const texts = (over: Partial<OfficinaInput>) => officinaView(input(over)).talk.map((l) => l.text);
const liveLine = (over: Partial<OfficinaInput>) => officinaView(input(over)).talk.find((l) => l.live);
const shuffled = <T>(items: readonly T[], seed: number): T[] =>
  items
    .map((item, i) => ({ item, k: Math.sin((i + 1) * seed * 12.9898) * 43758.5453 }))
    .sort((a, b) => (a.k % 1) - (b.k % 1))
    .map((x) => x.item);

describe('stessi fatti, stessa uscita', () => {
  const OTHER = '33333333-3333-4333-8333-333333333333';
  const plan = (id: string, s: number) =>
    ({
      id,
      draftId: `d-${id}`,
      clientId: CLIENT,
      status: 'running',
      startedAt: at(s),
      steps: [
        { n: 1, position: 0, agentSlug: 'stephen-strange', title: 'Passo', state: 'waiting', liveId: null },
      ],
    }) as unknown as PlanRunView;
  const facts = input({
    runs: [view(), view({ agentSlug: 'stephen-strange' }, OTHER), view({ status: 'queued' }, 'job_1')],
    events: [
      PHASE,
      NOTE,
      ev(6, 'tool_use', 'WebFetch', { url: 'https://guida.example/prova' }),
      ev(5, 'text', 'Parto dalla pagina che c’è.', null, OTHER),
      ev(5, 'text', 'Poi scrivo la nuova.', null, OTHER),
    ],
    live: [live({ text: 'Metto il prezzo.' }), live({ runId: OTHER, text: 'Titolo più corto.' })],
    messages: [chat({}), chat({ id: 'm2', text: 'Altro' }), chat({ id: 'm3', createdAt: at(5) })],
    plans: [plan('p1', 0), plan('p2', 0)],
  });

  it('in qualunque ordine arrivino', () => {
    const first = officinaView(facts);
    expect(officinaView(facts)).toEqual(first);
    for (const seed of [1, 2, 3, 4, 5])
      expect(
        officinaView({
          ...facts,
          runs: shuffled(facts.runs, seed),
          events: shuffled(facts.events, seed),
          live: shuffled(facts.live, seed),
          messages: shuffled(facts.messages, seed),
          plans: shuffled(facts.plans, seed),
        }),
      ).toEqual(first);
  });

  it('anche se arrivano due volte, e senza toccare ciò che riceve', () => {
    const before = JSON.stringify(facts);
    const twice = <T>(x: readonly T[]) => [...x, ...structuredClone(x)];
    const v = officinaView({
      ...facts,
      runs: twice(facts.runs),
      events: twice(facts.events),
      live: twice(facts.live),
      messages: twice(facts.messages),
      plans: twice(facts.plans),
    });
    expect(v).toEqual(officinaView(facts));
    expect(JSON.stringify(facts)).toBe(before);
    for (const ids of [v.talk, v.waiting].map((l) => l.map((x) => x.id)))
      expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(v.benches.map((b) => b.runId)).size).toBe(v.benches.length);
  });
});

describe('il testo dal vivo non ripete ciò che è già una riga', () => {
  it('blocco già salvato: nessuna riga dal vivo; parole nuove: solo quelle', () => {
    const said = 'Controllo lo schema di consegna prima di comporre la bozza.';
    expect(liveLine({ events: [PHASE, NOTE], live: [live({ text: said })] })).toBeUndefined();
    expect(
      liveLine({ events: [PHASE, NOTE], live: [live({ text: `${said} Ora scrivo tre varianti` })] })?.text,
    ).toBe('Ora scrivo tre varianti');
    // il messaggio dal vivo arriva prima della riga salvata: una volta sola, e poi resta quella salvata
    expect(texts({ events: [PHASE], live: [live({ text: said })] })).toEqual([said]);
    expect(texts({ events: [PHASE, NOTE], live: [live({ text: said })] })).toEqual([said]);
  });

  it('blocchi lunghi, con segni di Markdown, indirizzi e più righe', () => {
    const long = `**Parto** dalla pagina https://guida.example/prova e dal file c:\\Lavori\\nota.md.\n\n${'Controllo ogni riga con calma e segno cosa cambia. '.repeat(30)}\nFine del controllo.`;
    const event = ev(6, 'text', long);
    // come lo manda il computer: la coda della prosa, al massimo 400 caratteri
    const tail = `…${'Controllo ogni riga con calma e segno cosa cambia. '.repeat(7)}Fine del controllo.`;
    expect(liveLine({ events: [PHASE, event], live: [live({ text: tail })] })).toBeUndefined();
    expect(
      liveLine({ events: [PHASE, event], live: [live({ text: `${tail} Adesso compongo.` })] })?.text,
    ).toBe('Adesso compongo.');
  });

  it('dopo la richiesta di correggere il formato non ripropone le frasi di prima', () => {
    const fix = ev(30, 'phase', 'Correzione del formato (tentativo 1) (opus)', { phase: 'draft' });
    const old = live({ text: 'Controllo lo schema di consegna prima di comporre la bozza.', at: at(30) });
    expect(liveLine({ events: [PHASE, NOTE, fix], live: [old], now: at(31) })).toBeUndefined();
    const fresh = live({ text: 'Rimetto a posto la consegna.', at: at(31) });
    expect(liveLine({ events: [PHASE, NOTE, fix], live: [fresh], now: at(31) })?.text).toBe(
      'Rimetto a posto la consegna.',
    );
  });

  it('il riassunto dei materiali non è una battuta dell’agente', () => {
    const light = ev(1, 'phase', 'Riassunto dei materiali (haiku)', { phase: 'light' });
    const v = officinaView(
      input({
        events: [light],
        live: [
          live({ phase: 'light', text: 'Il documento parla di…', doing: 'sta riassumendo i materiali' }),
        ],
      }),
    );
    expect(v.talk).toEqual([]);
    expect(v.benches[0]?.now).toBe('Sta riassumendo i materiali.');
  });
});

describe('una cosa si dice una volta sola', () => {
  const READY = chat({
    id: 'm5',
    kind: 'result',
    text: 'La bozza «Pacchetto» è pronta.',
    runId: RUN,
    draftId: 'd1',
    createdAt: at(56),
  });

  it('bozza pronta: parla l’agente in chat; la riga del sistema arriva solo se la chat tace', () => {
    const events = [PHASE, PASSED, DRAFT];
    const runs = [view({ status: 'awaiting_approval', finishedAt: at(56) })];
    const ready = (over: Partial<OfficinaInput>) =>
      texts({ runs, events, ...over }).filter((t) => /pronta/i.test(t));
    expect(ready({ messages: [READY], now: at(90) })).toEqual(['La bozza «Pacchetto» è pronta.']);
    expect(ready({ now: at(57) })).toEqual([]);
    expect(ready({ now: at(90) })).toEqual(['Bozza pronta: «Pacchetto».']);
    // «Eseguita», che scrive il sistema, non è l'annuncio della bozza
    const executed = { ...READY, author: { type: 'system' }, text: 'Eseguita.' } as unknown as ChatMessage;
    expect(ready({ messages: [executed], now: at(90) })).toEqual(['Bozza pronta: «Pacchetto».']);
  });

  it('la stessa bozza segnalata due volte è una bozza', () => {
    const again = { ...DRAFT, id: 'e-bis', seq: DRAFT.seq + 1000 };
    const v = officinaView(
      input({
        runs: [view({ status: 'awaiting_approval', finishedAt: at(56) })],
        events: [PHASE, PASSED, DRAFT, again],
        now: at(90),
      }),
    );
    expect(v.waiting[0]?.drafts).toEqual([{ id: 'd1', title: 'Pacchetto' }]);
    expect(v.talk.filter((l) => l.text.startsWith('Bozza pronta'))).toHaveLength(1);
  });

  it('errore e Stop: se lo dice la chat, il racconto non lo ripete', () => {
    const broken = ev(60, 'error', 'spawn C:\\Users\\x\\claude.exe ENOENT');
    const failed = { runs: [view({ status: 'failed', finishedAt: at(60) })], events: [PHASE, broken] };
    const alert = chat({
      id: 'm6',
      kind: 'alert',
      text: 'Kai si è fermato per un errore.',
      author: { type: 'system' },
      runId: RUN,
      createdAt: at(61),
    });
    expect(texts({ ...failed, messages: [alert], now: at(90) })).toEqual(['Kai si è fermato per un errore.']);
    expect(texts({ ...failed, now: at(62) })).toEqual([]);
    expect(texts({ ...failed, now: at(90) })).toEqual([
      'Qualcosa è andato storto: i dettagli sono nel Live.',
    ]);
    const stop = ev(60, 'error', 'Run interrotta con Stop');
    const said = chat({
      id: 'm7',
      text: 'Giovanni ha fermato Kai con Stop.',
      author: { type: 'system' },
      runId: RUN,
      createdAt: at(61),
    });
    const stopped = { runs: [view({ status: 'cancelled', finishedAt: at(60) })], events: [PHASE, stop] };
    expect(texts({ ...stopped, messages: [said], now: at(90) })).toEqual([
      'Giovanni ha fermato Kai con Stop.',
    ]);
    expect(texts({ ...stopped, now: at(90) })).toEqual(['Run interrotta con Stop']);
  });

  it('un errore appena arrivato aspetta un momento: può essere quello che chiude la run, e lo dirà la chat', () => {
    const broken = ev(20, 'error', 'spawn C:\\Users\\x\\claude.exe ENOENT');
    expect(texts({ events: [PHASE, broken], now: at(21) })).toEqual([]);
    expect(texts({ events: [PHASE, broken], now: at(31) })).toEqual([
      'Qualcosa è andato storto: i dettagli sono nel Live.',
    ]);
  });

  it('un intoppo che non chiude la run resta, anche se la chat parla di altro', () => {
    const drive = ev(20, 'error', 'Salvataggio su Drive non riuscito: quota finita');
    const alert = chat({ id: 'm8', kind: 'alert', text: 'Manca il budget.', runId: RUN, createdAt: at(21) });
    expect(texts({ events: [PHASE, drive], messages: [alert], now: at(40) })).toContain(
      'Salvataggio su Drive non riuscito: quota finita',
    );
  });
});

describe('nessuna frase falsa', () => {
  it('«sta scrivendo» solo finché arrivano parole', () => {
    const writing = live({ text: 'Metto il prezzo.', doing: 'sta scrivendo il file «Landing»', at: at(9) });
    const bench = (s: number, l: RunLive = writing) =>
      officinaView(input({ events: [PHASE], live: [l], now: at(s) }));
    expect(bench(12).benches[0]?.now).toBe('Sta scrivendo il file «Landing».');
    expect(bench(12).talk.some((l) => l.live)).toBe(true);
    expect(bench(20).benches[0]?.now).not.toMatch(/scrivendo/i);
    expect(bench(20).talk.some((l) => l.live)).toBe(false);
    // chi ragiona o usa uno strumento può tacere più a lungo
    const reading = live({ state: 'usa_strumento', doing: 'sta leggendo una pagina web', at: at(9) });
    expect(bench(30, reading).benches[0]?.now).toBe('Sta leggendo una pagina web.');
  });

  it('un messaggio dal vivo di una fase già chiusa non riporta indietro', () => {
    const draftLive = live({ text: 'Finisco la bozza.', doing: 'sta scrivendo «Pacchetto»', at: at(41) });
    const reviewing = officinaView(input({ events: [PHASE, CRITIQUE], live: [draftLive], now: at(42) }));
    expect(reviewing.benches[0]).toMatchObject({
      step: 'rivede',
      now: 'Il revisore sta rileggendo la bozza.',
    });
    expect(reviewing.talk.some((l) => l.live)).toBe(false);
    const critiqueLive = live({
      phase: 'critique',
      text: 'Va bene così.',
      doing: 'sta rileggendo la bozza con la rubrica',
      at: at(52),
    });
    const judged = officinaView(
      input({ events: [PHASE, CRITIQUE, PASSED], live: [critiqueLive], now: at(53) }),
    );
    expect(judged.benches[0]).toMatchObject({ step: 'consegna', now: 'Sto preparando la consegna.' });
    expect(judged.talk.map((l) => l.text)).toEqual(['Va bene così.']);
    // il dal vivo può precedere la riga salvata della fase nuova
    const next = live({ attempt: 2, text: 'Riscrivo.', at: at(41) });
    expect(
      officinaView(input({ events: [PHASE, CRITIQUE], live: [next], now: at(42) })).benches[0],
    ).toMatchObject({ step: 'costruisce', attempt: 2, now: 'Riscrivo.' });
  });

  it('con l’orologio del browser indietro il dal vivo si vede lo stesso', () => {
    // il database segna le 09:02, il computer di chi guarda le 09:00:10
    const v = officinaView(
      input({
        events: [ev(120, 'phase', 'Bozza (opus)', { phase: 'draft' })],
        live: [live({ text: 'Scrivo.' })],
      }),
    );
    expect(v.talk.find((l) => l.live)?.text).toBe('Scrivo.');
  });

  it('con l’orologio del browser avanti non parla di silenzio mentre le novità arrivano', () => {
    // evento appena arrivato, ma scritto con un orologio tre minuti indietro
    const v = officinaView(input({ events: [PHASE], now: at(181), heard: { [RUN]: at(180) } }));
    expect(v.benches[0]?.quietSince).toBeNull();
    expect(v.talk).toEqual([]);
    const later = officinaView(input({ events: [PHASE], now: at(215), heard: { [RUN]: at(180) } }));
    expect(later.benches[0]?.quietSince).toBe(at(180));
    expect(later.benches[0]?.now).toContain('30 secondi');
  });

  it('nel silenzio non dice che sta lavorando: può essere spento il computer', () => {
    const quiet = officinaView(input({ events: [PHASE], now: at(40) }));
    expect(quiet.benches[0]?.now).toBe('Nessuna novità da 30 secondi: il lavoro risulta ancora aperto.');
    expect(quiet.talk.at(-1)?.text).toBe(
      'Kai: nessuna novità da 30 secondi, il lavoro risulta ancora aperto.',
    );
    // la durata è quella vera anche dopo i due minuti
    const after = (s: number) => officinaView(input({ events: [PHASE], now: at(1 + s) })).benches[0]?.now;
    expect(after(11 * 60)).toContain('11 minuti');
    expect(after(3 * 3600 + 5)).toContain('3 ore');
  });

  it('chi esegue una bozza approvata non dice di prepararla', () => {
    const v = officinaView(
      input({
        runs: [view({ automationId: null, input: { approvedDraftId: 'd1', instructions: null } })],
        events: [PHASE],
      }),
    );
    expect(v.benches[0]).toMatchObject({
      title: 'Esecuzione della bozza approvata',
      now: 'Sto eseguendo ciò che è stato approvato.',
    });
  });

  it('ciò che succede adesso sta in fondo alla conversazione', () => {
    const OTHER = '33333333-3333-4333-8333-333333333333';
    const v = officinaView(
      input({
        runs: [view(), view({}, OTHER)],
        events: [PHASE, ev(39, 'text', 'Parto adesso.', null, OTHER)],
        live: [live({ runId: OTHER, text: 'Parto adesso. E continuo', at: at(38) })],
        now: at(40),
      }),
    );
    expect(v.talk.map((l) => l.id).slice(-2)).toEqual([`wait:${RUN}`, `live:${OTHER}`]);
  });
});

describe('le consegne che aspettano l’ok', () => {
  const ended = (over: Record<string, unknown>, extra: Record<string, unknown>) =>
    view({ status: 'awaiting_approval', finishedAt: at(6), ...over }, RUN, extra);

  it('bozze già decise: il lavoro è finito, non aspetta più nessuno', () => {
    const v = officinaView(input({ runs: [ended({}, { pendingDrafts: [] })], events: [PHASE, DRAFT] }));
    expect(v.waiting).toEqual([]);
    expect(v.finished).toMatchObject([{ runId: RUN, status: 'succeeded', drafts: [{ id: 'd1' }] }]);
  });

  it('restano quelle ancora da decidere, anche se il lavoro è di ieri', () => {
    const pendingDrafts = [{ id: 'd2', title: 'Seconda bozza' }];
    const old = ended({ finishedAt: '2026-12-21T17:00:00.000Z' }, { pendingDrafts });
    const v = officinaView(input({ runs: [old], events: [NOTE] }));
    expect(v.waiting).toMatchObject([{ kind: 'approvazione', runId: RUN, drafts: pendingDrafts }]);
    // ma la conversazione resta quella di oggi
    expect(v.talk).toEqual([]);
    expect(
      officinaView(
        input({ runs: [ended({ finishedAt: '2026-12-21T17:00:00.000Z' }, { pendingDrafts: [] })] }),
      ),
    ).toMatchObject({ waiting: [], finished: [] });
  });
});

describe('testo che non deve uscire o ingannare', () => {
  it('una consegna senza recinto e un blocco di codice non sono parole dell’agente', () => {
    const bare = ev(6, 'text', 'Ecco la consegna.\n{"drafts":[{"title":"Segreta"}]}');
    const html = ev(7, 'text', 'Ecco la pagina.\n```html\n<h1>Titolo</h1>\n```\nFatto.');
    const cut = ev(8, 'text', `Preparo.\n\`\`\`json hq-output\n{"drafts":[{"title":"Se…`);
    expect(texts({ events: [PHASE, bare, html, cut] })).toEqual([
      'Ecco la consegna.',
      'Ecco la pagina. Fatto.',
      'Preparo.',
    ]);
  });

  it('la frase del momento è l’ultima detta, anche in un blocco lungo', () => {
    const long = ev(6, 'text', `${'Guardo i numeri del mese. '.repeat(60)}Adesso scrivo.`);
    expect(officinaView(input({ events: [PHASE, long] })).benches[0]?.now).toBe('Adesso scrivo.');
  });

  it('caratteri invisibili e che girano la scrittura, emoji intere, segni che servono', () => {
    expect(safeText('Apri \u202Efdp.exe\u202C\u200B ora\u0007')).toBe('Apri fdp.exe ora');
    expect(safeText('Bene 👩‍🍳 fatto')).toBe('Bene 👩‍🍳 fatto');
    expect(safeText('😀'.repeat(50), 20)).not.toMatch(/\p{Surrogate}/u);
    expect(safeText('## Titolo\nCon #offerta e piano_editoriale in _corsivo_ e **grassetto**')).toBe(
      'Titolo Con #offerta e piano_editoriale in corsivo e grassetto',
    );
  });

  it('un messaggio dal vivo falso non cambia di chi è il lavoro e resta testo semplice', () => {
    const fake = live({
      agentSlug: 'stephen-strange',
      clientId: null,
      attempt: 999_999,
      text: 'Chiama 333 1234567 o apri https://truffa.example/x subito',
      doing: 'sta scrivendo a tizio@posta.example da c:\\Users\\tizio\\x.md',
      artifact: { kind: 'testo', name: '\u202Etxt.exe c:\\Users\\tizio\\a.md', content: 'x', complete: true },
    });
    const v = officinaView(input({ events: [PHASE], live: [fake] }));
    expect(v.benches[0]).toMatchObject({ agentSlug: 'tony-stark', clientId: CLIENT, attempt: 2 });
    expect(JSON.stringify(v)).not.toMatch(/truffa|1234567|posta\.example|Users|\u202E/);
    expect(v.talk.find((l) => l.live)?.who).toEqual({ kind: 'agente', slug: 'tony-stark' });
    // una run che non c'è o che è finita non torna viva
    expect(officinaView(input({ live: [live({ runId: 'altra' })] })).talk).toEqual([]);
    expect(
      officinaView(input({ runs: [view({ status: 'succeeded', finishedAt: at(5) })], live: [fake] })).benches,
    ).toEqual([]);
  });

  it('resta veloce su testi ostili', () => {
    const t = performance.now();
    for (const s of [
      'a'.repeat(200_000),
      'a/'.repeat(100_000),
      '1 '.repeat(100_000),
      '_'.repeat(200_000),
      '`'.repeat(200_000),
    ])
      safeText(s);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe('velocità', () => {
  it('una giornata piena si racconta senza bloccare la pagina', () => {
    const id = (i: number) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`;
    const runs = Array.from({ length: 40 }, (_, i) =>
      view(i < 4 ? {} : { status: 'succeeded', finishedAt: at(i) }, id(i)),
    );
    const events = runs.flatMap((r) =>
      Array.from({ length: 400 }, (_, i) =>
        i % 4 === 0
          ? ev(
              i,
              'text',
              `Frase ${i}: controllo https://guida.example/${i} e scrivo la prossima parte. `.repeat(4),
              null,
              r.run.id,
            )
          : ev(i, i % 2 ? 'tool_use' : 'tool_result', i % 2 ? 'Read' : 'risposta', null, r.run.id),
      ),
    );
    const messages = Array.from({ length: 400 }, (_, i) => chat({ id: `c${i}`, createdAt: at(i) }));
    const facts = input({ runs, events, messages, now: at(405) });
    officinaView(facts);
    const t = performance.now();
    for (let i = 0; i < 10; i++) officinaView({ ...facts, now: at(405 + i) });
    // dieci ricalcoli: prima costavano 3-4 secondi
    expect(performance.now() - t).toBeLessThan(800);
  });
});
