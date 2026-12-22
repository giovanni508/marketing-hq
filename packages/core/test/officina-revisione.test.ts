import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLAUDE_REFUSAL_TEXT,
  type ClaudeLiveSignal,
  type ClaudeStreamEvent,
  draftFilesOf,
  eventInput,
  eventResult,
  inspectToolResult,
  LiveFeed,
  newParseState,
  parsePartialJson,
  parseStreamLine,
  plainLine,
  publicText,
  RunLive,
  readLiveDelivery,
  replyProse,
  webSearchLinks,
  wellFormed,
} from '../src/index.ts';

/**
 * Revisione avversariale dell'Officina (incarico B3): Claude che riprova a metà, consegne doppie o rotte, emoji
 * spezzate, rifiuti veri e falsi. I nomi dei messaggi di sistema (`api_retry`, `model_refusal_fallback`,
 * `model_refusal_no_fallback`) sono quelli del programma Claude Code 2.1.355 installato, letto senza chiamate.
 */

const j = (v: unknown) => JSON.stringify(v);
const start = () => j({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } });
const block = (content_block: Record<string, unknown>) =>
  j({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'content_block_start', content_block },
  });
const delta = (text: string) =>
  j({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
  });
const stop = (stop_reason: string) =>
  j({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'message_delta', delta: { stop_reason } },
  });
const whole = (text: string, extra: Record<string, unknown> = {}) =>
  j({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'text', text }], ...extra },
  });
const system = (subtype: string, extra: Record<string, unknown> = {}) =>
  j({ type: 'system', subtype, ...extra });
const result = (extra: Record<string, unknown>) =>
  j({ type: 'result', subtype: 'success', is_error: false, result: '', duration_ms: 1, ...extra });

const TEXT = { type: 'text', text: '' };
const fence = (title: string, content: string) =>
  `Preparo la pagina.\n\n\`\`\`json hq-output\n${j({
    schema: 'hq-output/1',
    status: 'ok',
    drafts: [{ actionId: 'landing', title, files: [{ title: 'landing', format: 'html', content }] }],
  })}\n\`\`\``;

const ids = {
  workspaceId: '00000000-0000-4000-8000-000000000001',
  runId: '00000000-0000-4000-8000-000000000002',
  agentSlug: 'clark-kent',
  clientId: null,
};

/**
 * Le righe del CLI passano dal lettore vero al flusso dal vivo, come nel runner: i segnali subito, gli eventi interi
 * dopo, perché il runner li salva uno per uno e può restare indietro (`late` = quante righe).
 */
function follow(lines: string[], late = 0) {
  const sent: RunLive[] = [];
  const feed = new LiveFeed({ ...ids, everyMs: 0, publisher: { publish: (l) => void sent.push(l) } });
  feed.startPhase('draft', 1);
  const state = newParseState();
  const queue: ClaudeStreamEvent[][] = [];
  const consume = (events: ClaudeStreamEvent[] = []) => {
    for (const e of events) {
      if (e.type === 'text') feed.text(e.text);
      if (e.type === 'tool_use') feed.toolUse(e.name, e.id);
      if (e.type === 'tool_result') feed.toolResult(e.toolUseId);
    }
  };
  for (const l of lines) {
    queue.push(parseStreamLine(l, state, (s) => feed.signal(s)));
    if (queue.length > late) consume(queue.shift());
  }
  return { sent, last: () => sent.at(-1) as RunLive };
}

describe('Claude che riprova o si interrompe a metà', () => {
  const old = fence('Vecchia', '<h1>Vecchia versione</h1>');
  const good = fence('Nuova', '<h1>Nuova versione</h1>');
  const half = old.slice(0, old.length - 20);

  it('dopo un nuovo tentativo vale solo il testo nuovo, contato una volta', () => {
    const { sent, last } = follow([
      start(),
      block(TEXT),
      delta(half),
      system('api_retry', { attempt: 1, error_status: 529 }),
      start(),
      block(TEXT),
      delta(good),
      whole(good),
    ]);
    expect(last().artifact).toMatchObject({ content: '<h1>Nuova versione</h1>', complete: true });
    expect(last().chars).toBe(good.length);
    // appena Claude riprova, la mezza pagina buttata via non si mostra più
    const waiting = sent.find((l) => l.state === 'attende');
    expect(waiting).toMatchObject({ text: '', artifact: null, chars: 0 });
  });

  it('un messaggio interrotto senza avviso: conta il messaggio nuovo', () => {
    const { last } = follow([
      start(),
      block(TEXT),
      delta(half),
      start(),
      block(TEXT),
      delta('Riparto da capo.'),
    ]);
    expect(last()).toMatchObject({ text: 'Riparto da capo.', artifact: null, chars: 16 });
  });

  it('la risposta rifatta arriva intera, senza pezzi: si vede lo stesso', () => {
    const { last } = follow([
      start(),
      block(TEXT),
      delta('Comincio a scri'),
      system('api_retry'),
      whole(good),
    ]);
    expect(last()).toMatchObject({ text: 'Preparo la pagina.', chars: good.length });
    expect(last().artifact?.content).toBe('<h1>Nuova versione</h1>');
  });

  it('i blocchi già consegnati interi restano quando il messaggio dopo si interrompe', () => {
    const { last } = follow([
      start(),
      block(TEXT),
      delta('Ho letto il playbook.'),
      whole('Ho letto il playbook.'),
      start(),
      block(TEXT),
      delta('Ora scri'),
      system('api_retry'),
    ]);
    expect(last()).toMatchObject({ state: 'attende', text: 'Ho letto il playbook.', chars: 21 });
  });

  it("l'anteprima della fase prima resta quando la nuova si interrompe subito", () => {
    const sent: RunLive[] = [];
    const feed = new LiveFeed({ ...ids, everyMs: 0, publisher: { publish: (l) => void sent.push(l) } });
    feed.startPhase('draft', 1);
    feed.text(good);
    feed.startPhase('draft', 2);
    feed.signal({ type: 'block', block: 'text' });
    feed.signal({ type: 'text_delta', text: half });
    expect(sent.at(-1)?.artifact).toMatchObject({ content: '<h1>Vecchia ver', complete: false });
    feed.signal({ type: 'retry' });
    expect(sent.at(-1)?.artifact?.content).toBe('<h1>Nuova versione</h1>');
  });

  it('più strumenti insieme: finché ne resta uno aperto, sta usando uno strumento', () => {
    const { sent } = follow([
      start(),
      j({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', id: 'a', name: 'WebSearch', input: {} },
            { type: 'tool_use', id: 'b', name: 'mcp__ghl__list', input: {} },
          ],
        },
      }),
      j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: 'x' }] } }),
      j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }] } }),
    ]);
    expect(sent.map((l) => [l.state, l.doing]).slice(-3)).toEqual([
      ['usa_strumento', 'sta consultando un collegamento'],
      ['usa_strumento', 'sta cercando sul web'],
      ['ragiona', null],
    ]);
  });

  it('se il salvataggio degli eventi resta indietro il racconto non torna indietro', () => {
    const { last } = follow(
      [
        start(),
        block(TEXT),
        delta('Cerco le recensioni.'),
        whole('Cerco le recensioni.'),
        j({
          type: 'assistant',
          message: { content: [{ type: 'tool_use', id: 'a', name: 'WebSearch', input: {} }] },
        }),
        j({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }] } }),
        start(),
        block(TEXT),
        delta('```json hq-output\n{"report":{"title":"R","content":"riga uno'),
        delta(', riga due'),
        delta(', riga tre'),
        delta(', riga quattro'),
        delta(', riga cinque'),
        delta('.'),
      ],
      8,
    );
    expect(last()).toMatchObject({ state: 'scrive', text: 'Cerco le recensioni.' });
    expect(last().artifact?.content).toBe('riga uno, riga due, riga tre, riga quattro, riga cinque.');
  });

  it('mentre ragiona o aspetta Claude non dice che sta scrivendo', () => {
    const { last } = follow([start(), block(TEXT), whole(good), start(), block({ type: 'thinking' })]);
    expect(last()).toMatchObject({ state: 'ragiona', doing: null });
  });
});

describe('orologio e ritmo', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("se l'orologio del computer torna indietro il racconto non si ferma", () => {
    vi.setSystemTime(new Date('2026-12-21T10:00:00Z'));
    const sent: RunLive[] = [];
    const feed = new LiveFeed({ ...ids, publisher: { publish: (l) => void sent.push(l) } });
    feed.startPhase('draft', 1);
    vi.setSystemTime(new Date('2026-12-21T08:00:00Z'));
    feed.signal({ type: 'text_delta', text: 'Ciao' });
    vi.advanceTimersByTime(2500);
    expect(sent).toHaveLength(2);
  });

  it('60.000 pezzi da un carattere: un messaggio ogni 2,5 secondi, non uno per pezzo', () => {
    const sent: RunLive[] = [];
    const feed = new LiveFeed({ ...ids, publisher: { publish: (l) => void sent.push(l) } });
    feed.startPhase('draft', 1);
    feed.signal({ type: 'text_delta', text: 'Ok\n```json hq-output\n{"report":{"title":"R","content":"' });
    for (let i = 0; i < 60_000; i++) {
      feed.signal({ type: 'text_delta', text: 'x' });
      if (i % 6000 === 5999) vi.advanceTimersByTime(2500);
    }
    expect(sent).toHaveLength(11);
    expect(sent.at(-1)?.artifact?.content).toHaveLength(60_000);
  });
});

describe('lettore della consegna', () => {
  it('due blocchi di consegna: vale l’ultimo, e la prosa non mostra il JSON del primo', () => {
    const two = `${fence('Prima', `<p>${'a'.repeat(5000)}</p>`)}\nHo corretto il titolo.\n${fence('Seconda', '<h1>Seconda</h1>')}`;
    const r = readLiveDelivery(two);
    expect(r.artifact?.content).toBe('<h1>Seconda</h1>');
    expect(r.text).toBe('Preparo la pagina. Ho corretto il titolo. Preparo la pagina.');
    // il secondo blocco appena aperto: finché non c'è niente di nuovo resta il file del primo
    const opened = two.slice(0, two.lastIndexOf('```json hq-output') + '```json hq-output\n{"dr'.length);
    expect(readLiveDelivery(opened).artifact?.content).toHaveLength(5007);
  });

  it('un esempio di blocco citato in mezzo a una frase non è una consegna', () => {
    const r = readLiveDelivery('Alla fine scriverò ```json hq-output\n e poi chiudo.');
    expect(r).toEqual({
      text: 'Alla fine scriverò json hq-output e poi chiudo.',
      open: true,
      doing: null,
      artifact: null,
    });
  });

  it('un blocco di codice lungo nella prosa non finisce tra le ultime parole', () => {
    const r = readLiveDelivery(`Ecco lo schema.\n\`\`\`html\n${'<i></i>\n'.repeat(600)}\`\`\`\nOra scrivo.`);
    expect(r.text).toBe('Ecco lo schema. Ora scrivo.');
  });

  it('il JSON del revisore non si vede neanche dopo una premessa', () => {
    const json = '{"scores":{"tono":{"score":4}},"summary":"Manca un dettaglio';
    for (const head of ['Ecco il giudizio.\n', 'Ecco il giudizio.\n```json\n']) {
      for (let i = 1; i <= json.length; i++)
        expect(readLiveDelivery(head + json.slice(0, i)).text).not.toContain('"');
      expect(readLiveDelivery(head + json).text).toBe('Manca un dettaglio');
    }
  });

  it('JSON rotto dentro al file: il file non risulta mai finito', () => {
    const broken =
      '```json hq-output\n{"drafts":[{"title":"T","files":[{"title":"p","format":"html","content":"<a href="x">y</a>"}]}]}\n```';
    expect(readLiveDelivery(broken).artifact).toMatchObject({ content: '<a href=', complete: false });
    // rotto dopo: il file era già chiuso
    const after =
      '```json hq-output\n{"drafts":[{"files":[{"title":"p","format":"html","content":"<p>"}]}],"x":oops}\n```';
    expect(readLiveDelivery(after).artifact).toMatchObject({ content: '<p>', complete: true });
  });

  it('il nome del file è quello che si salva: niente estensione doppia', () => {
    const name = (title: string) =>
      readLiveDelivery(`\`\`\`json hq-output\n{"report":{"title":"${title}","format":"html","content":"x`)
        .artifact?.name;
    expect(name('landing')).toBe('landing.html');
    expect(name('Landing.HTML')).toBe('Landing.HTML');
    expect(draftFilesOf([{ title: 'Landing.HTML', format: 'html', content: 'x' }]).rows[0]?.name).toBe(
      'Landing.HTML',
    );
  });

  it('un annidamento senza fine non lancia e non rallenta', () => {
    const at = performance.now();
    for (const s of ['['.repeat(200_000), '{"a":'.repeat(100_000)])
      expect(() => parsePartialJson(s)).not.toThrow();
    expect(performance.now() - at).toBeLessThan(1000);
  });

  it('60.000 caratteri in ogni forma: ogni taglio regge e la lettura resta lineare', () => {
    // virgolette, a capo, barre, emoji scritte come \ud83d\udcaa e come carattere
    const unit = '<p class="a">Più forza 💪\\ \n';
    const html = unit.repeat(Math.ceil(60_000 / unit.length)).slice(0, 59_990);
    const text = fence('Lunga', html).replaceAll('💪', '\\ud83d\\udcaa');
    let seen = 0;
    // un taglio ogni 997 caratteri lungo tutto il testo, poi ogni taglio possibile in una finestra
    const cuts = [
      ...Array.from({ length: Math.ceil(text.length / 997) }, (_, i) => i * 997),
      ...Array.from({ length: 120 }, (_, i) => 30_000 + i),
    ].sort((a, b) => a - b);
    for (const cut of cuts) {
      const content = readLiveDelivery(text.slice(0, cut)).artifact?.content ?? '';
      expect(html.startsWith(content), `taglio a ${cut}`).toBe(true);
      expect(content.length).toBeGreaterThanOrEqual(seen);
      expect(wellFormed(content)).toBe(content);
      seen = content.length;
    }
    expect(readLiveDelivery(text).artifact?.content).toBe(html);
    // quattro volte il testo costa circa quattro volte (sedici se fosse quadratico): il migliore di cinque giri
    const best = (s: string) =>
      Math.min(
        ...Array.from({ length: 5 }, () => {
          const at = performance.now();
          readLiveDelivery(s);
          return performance.now() - at;
        }),
      );
    const big = fence('Lunga', html.repeat(4)).replaceAll('💪', '\\ud83d\\udcaa');
    expect(best(big)).toBeLessThan(Math.max(50, best(text) * 10));
  });
});

describe('emoji e caratteri fuori dal piano base', () => {
  it('toglie solo le metà rimaste sole e i caratteri nulli', () => {
    expect(wellFormed('a💪b')).toBe('a💪b');
    expect(wellFormed('a\ud83d')).toBe('a');
    expect(wellFormed('\udcaab\u0000c')).toBe('bc');
  });

  it('i tagli del messaggio dal vivo non spezzano mai un’emoji', () => {
    // 60.000 è pari: con un carattere davanti il taglio cade in mezzo a una coppia
    const live = readLiveDelivery(
      `\`\`\`json hq-output\n{"report":{"title":"R","content":"a${'💪'.repeat(35_000)}`,
    );
    expect(live.artifact?.content).toHaveLength(59_999);
    for (const n of [0, 1]) {
      const { text } = readLiveDelivery('x'.repeat(n) + '💪'.repeat(900));
      expect(wellFormed(text)).toBe(text);
      expect(text.length).toBeLessThanOrEqual(400);
    }
    const named = readLiveDelivery(
      `\`\`\`json hq-output\n{"report":{"title":"a${'💪'.repeat(150)}","content":"x`,
    );
    expect(wellFormed(named.artifact?.name ?? '')).toBe(named.artifact?.name);
    expect(wellFormed(named.doing ?? '')).toBe(named.doing);
  });

  it('una metà di emoji nel file non fa perdere l’anteprima salvata', () => {
    const { rows, skipped } = draftFilesOf([
      { title: 'nota\ud83d', format: 'md', content: 'ciao \ud83d fine' },
    ]);
    expect(skipped).toEqual([]);
    expect(rows[0]).toMatchObject({ name: 'nota.md', content: 'ciao  fine' });
  });
});

describe('rifiuto del classificatore', () => {
  const read = (lines: string[]) => {
    const live: ClaudeLiveSignal[] = [];
    const state = newParseState();
    const events = lines.flatMap((l) => parseStreamLine(l, state, (s) => live.push(s)));
    return { live, result: events.find((e) => e.type === 'result') };
  };
  const refusedHalf = [
    start(),
    block(TEXT),
    delta('Mezza risposta'),
    whole('Mezza risposta'),
    stop('refusal'),
  ];
  const REFUSED = { isError: true, text: CLAUDE_REFUSAL_TEXT };

  it('rifiutato dal primo modello e scritto da un altro: è una risposta buona', () => {
    const lines = [
      ...refusedHalf,
      system('model_refusal_fallback', { scope: 'session', direction: 'retry' }),
      start(),
      block(TEXT),
      delta('Ecco la bozza.'),
      whole('Ecco la bozza.'),
      stop('end_turn'),
      result({ result: 'Ecco la bozza.' }),
    ];
    expect(read(lines).result).toMatchObject({ isError: false, text: 'Ecco la bozza.' });
    // la risposta ritirata sparisce anche dal racconto dal vivo
    expect(follow(lines).last()).toMatchObject({ text: 'Ecco la bozza.', chars: 14 });
  });

  it('senza i pezzi del testo l’unico segno del cambio di modello è il messaggio di sistema', () => {
    const lines = [
      whole('Mezza', { stop_reason: 'refusal' }),
      system('model_refusal_fallback', {}),
      whole('Ecco la bozza.', { stop_reason: null }),
      result({ result: 'Ecco la bozza.', stop_reason: null }),
    ];
    expect(read(lines).result).toMatchObject({ isError: false, text: 'Ecco la bozza.' });
  });

  it('nessun altro modello: rifiuto, anche se il riepilogo porta un altro motivo di stop', () => {
    expect(
      read([
        ...refusedHalf,
        system('model_refusal_no_fallback', { api_refusal_category: null }),
        result({ is_error: true, result: 'testo del programma', stop_reason: 'stop_sequence' }),
      ]).result,
    ).toMatchObject(REFUSED);
    expect(
      read([system('model_refusal_no_fallback'), result({ is_error: true, result: 'x' })]).result,
    ).toMatchObject(REFUSED);
  });

  it('un altro errore dopo un rifiuto superato resta un altro errore', () => {
    const after = [...refusedHalf, system('model_refusal_fallback', {}), start()];
    expect(
      read([
        ...after,
        result({ subtype: 'error_during_execution', is_error: true, result: 'API Error: 529' }),
      ]).result,
    ).toMatchObject({ isError: true, text: 'API Error: 529' });
  });

  it('il rifiuto di un sotto-agente non è il rifiuto della run', () => {
    const lines = [
      start(),
      system('model_refusal_fallback', { scope: 'local' }),
      j({
        type: 'stream_event',
        parent_tool_use_id: 't1',
        event: { type: 'message_delta', delta: { stop_reason: 'refusal' } },
      }),
      whole('Fatto.'),
      result({ result: 'Fatto.' }),
    ];
    expect(read(lines).result).toMatchObject({ isError: false, text: 'Fatto.' });
    expect(read(lines).live).toEqual([{ type: 'message' }, { type: 'text', text: 'Fatto.' }]);
  });

  it('una risposta che parla di rifiuti non è un rifiuto', () => {
    expect(
      read([whole(CLAUDE_REFUSAL_TEXT), result({ result: CLAUDE_REFUSAL_TEXT, stop_reason: 'end_turn' })])
        .result,
    ).toMatchObject({ isError: false });
  });
});

describe('contratto', () => {
  it('ogni messaggio del flusso rispetta lo schema, anche con testi estremi', () => {
    const { sent } = follow([
      start(),
      block(TEXT),
      delta(
        `${'💪'.repeat(5000)}\n\`\`\`json hq-output\n{"report":{"title":"${'t💪'.repeat(120)}","content":"`,
      ),
      delta('\\u0000\\ud83d'.repeat(20_000)),
      delta('💪'.repeat(40_000)),
    ]);
    for (const l of sent) {
      expect(() => RunLive.parse(l)).not.toThrow();
      expect(wellFormed(JSON.stringify(l))).toBe(JSON.stringify(l));
      expect(JSON.stringify(l)).not.toMatch(/\\u0000|\\ud[89a-f]/);
    }
  });
});

describe('cosa esce dal computer di chi lavora', () => {
  // sembrano chiavi e identificativi, ma sono inventati
  const KEY = 'ab1'.repeat(10);
  const UUID = '00000000-0000-4000-8000-000000000002';

  it('una frase non porta fuori percorsi, indirizzi, contatti né codici', () => {
    const cases: Array<[string, string]> = [
      ['Leggo C:\\Users\\Mario Rossi\\hq\\nota.md e scrivo.', 'Leggo un file e scrivo.'],
      ['Apro C:/lavoro/hq/piano.docx, poi scrivo.', 'Apro un file, poi scrivo.'],
      ['Apro \\\\server\\clienti\\piano.docx.', 'Apro un file.'],
      ['Leggo /home/mario/hq/nota.md e playbooks/annunci.md.', 'Leggo un file e un file.'],
      [
        'Guardo https://sito.example/a?token=1, poi www.altro.example/b.',
        'Guardo un indirizzo, poi un indirizzo.',
      ],
      ['Scrivo a mario.rossi@studio.example.', 'Scrivo a un indirizzo email.'],
      ['Chiamo +39 333 000 0000 o 333 000 0000 o 3330000000.', 'Chiamo un numero o un numero o un numero.'],
      [`La chiave ${KEY} non serve.`, 'La chiave un codice non serve.'],
      [
        `Il contatto ${UUID} e la campagna 120000000000000001.`,
        'Il contatto un codice e la campagna un codice.',
      ],
      [`eyJ${KEY}.${KEY}.${KEY}`, 'un codice'],
    ];
    for (const [from, to] of cases) expect(publicText(from)).toBe(to);
  });

  it('una frase normale resta com’è', () => {
    for (const s of [
      'Confronto 3 angoli: prezzo, tempo e fiducia (24/7, 50% in meno).',
      'Il pubblico è di 350.000.000 persone e il budget di 3.500 euro al mese.',
      'Consegno il 22/12/2026 alle 18:30, versione 2.10 e/o quella corta.',
      'Salvo in landing-studio-bianchi-2026-12-22.html e chiedo a @Bruno.',
      '#offertadinatale2026studiobianchi è il nostro hashtag.',
    ])
      expect(publicText(s)).toBe(s);
  });

  it('60.000 caratteri ostili non rallentano la pulizia', () => {
    const began = performance.now();
    for (const piece of ['a', 'a-', 'a.', '3 ', '333', '/a', 'C:\\', '\\\\', '@a.', '+39', 'a@', 'x/'])
      publicText(piece.repeat(Math.ceil(60_000 / piece.length)));
    expect(performance.now() - began).toBeLessThan(1500);
  });

  it('il testo dal vivo è già pulito quando parte, titolo compreso', () => {
    const { sent, last } = follow([
      start(),
      block(TEXT),
      delta('Leggo C:\\Users\\mario\\hq\\nota.md e scrivo a mario@studio.example.\n\n'),
      delta('```json hq-output\n{"drafts":[{"title":"Messaggio per mario@studio.example","files":[{'),
    ]);
    expect(last().text).toBe('Leggo un file e scrivo a un indirizzo email.');
    expect(last().doing).toBe('sta scrivendo «Messaggio per un indirizzo email»');
    expect(j(sent.map((l) => [l.text, l.doing]))).not.toMatch(/mario|Users/);
  });

  it('una parola ancora a metà non si mostra: potrebbe essere un indirizzo o un numero', () => {
    const pieces = ['Scrivo a mario', '.rossi@stu', 'dio.example', ' e chiamo 333 0', '00 0000', ' oggi.'];
    const { sent, last } = follow([start(), block(TEXT), ...pieces.map(delta), whole(pieces.join(''))]);
    expect(sent.map((l) => l.text).join('|')).not.toMatch(/mario|rossi|stu|333/);
    expect(last().text).toBe('Scrivo a un indirizzo email e chiamo un numero oggi.');
  });

  it('un testo pieno di indirizzi resta nei tetti: il messaggio non si perde', () => {
    const { last } = follow([start(), block(TEXT), whole('www.a.b '.repeat(400))]);
    expect(RunLive.safeParse(last()).success).toBe(true);
    expect(last().text.length).toBeLessThanOrEqual(400);
  });

  it('degli strumenti resta il nome: niente input, tranne l’indirizzo pulito di una pagina', () => {
    expect(eventInput('Read', { file_path: 'C:\\Users\\mario\\nota.md' })).toBeNull();
    expect(eventInput('WebSearch', { query: 'Mario Rossi via Roma' })).toBeNull();
    expect(eventInput('mcp__ghl__contacts_get', { email: 'mario@studio.example' })).toBeNull();
    expect(
      eventInput('WebFetch', {
        url: `https://utente:parola@sito.example/articolo?id=5&access_token=${KEY}&utm_source=x#nota`,
        prompt: 'cosa dice di Mario Rossi',
      }),
    ).toEqual({ url: 'https://sito.example/articolo?id=5' });
    for (const url of ['file:///C:/Users/mario/nota.md', 'non un indirizzo', 7, undefined])
      expect(eventInput('WebFetch', { url })).toBeNull();
    // il browser degli agenti ha già i suoi dati ripuliti
    expect(
      eventInput('mcp__hq-browser__browser_navigate', { url: 'https://sito.example/a?token=1' }),
    ).toEqual({ browser: { action: 'navigate', kind: 'navigate', url: 'https://sito.example/a' } });
  });

  it('del risultato resta com’è andata; di un errore il motivo, corto e ripulito', () => {
    const told = (content: string, isError = false) =>
      eventResult(content, inspectToolResult(content, isError), isError);
    expect(told('{"contacts":[{"name":"Mario Rossi","email":"mario@studio.example"}]}')).toBe('risposta');
    expect(told('{"error":{"message":"Contatto mario@studio.example non trovato","code":100}}')).toBe(
      'errore (nel testo): Contatto un indirizzo email non trovato',
    );
    expect(told(`Lettura fallita di C:\\Users\\mario\\nota.md ${'x '.repeat(3000)}`, true)).toMatch(
      /^errore: Lettura fallita di un file (x )+/,
    );
    expect(told('x '.repeat(3000), true).length).toBeLessThanOrEqual(320);
    expect(told('{"dryRun":true,"wouldExecute":{"to":"mario@studio.example"}}')).toBe(
      'anteprima (dryRun): nessuna esecuzione',
    );
  });

  it('di una ricerca restano solo gli indirizzi pubblici trovati', () => {
    const found = `Web search results for query: "Mario Rossi"\n\nLinks: ${j([
      { title: 'Uno', url: 'https://uno.example/a?utm_source=x' },
      { title: 'Uno di nuovo', url: 'https://uno.example/a' },
      { title: 'Due', url: `https://due.example/b?session=${KEY}` },
      { title: 'File', url: 'file:///C:/nota.md' },
    ])}`;
    expect(webSearchLinks(found)).toEqual(['https://uno.example/a', 'https://due.example/b']);
    expect(webSearchLinks('{"url":"https://privato.example/contatto"}')).toEqual([]);
  });
});

describe('una frase da mostrare', () => {
  it('è testo semplice: via titoli, elenchi ed enfasi; parole, hashtag e punti restano', () => {
    expect(
      plainLine(
        '## Novità\n- uno\n- **due**\n\n> nota di _Mario_ su piano_editoriale con #offerta e [guida](un indirizzo)',
      ),
    ).toBe('Novità · uno · due nota di Mario su piano_editoriale con #offerta e guida');
    expect(plainLine('- solo uno')).toBe('solo uno');
    expect(plainLine('Costa 3 euro, non 5.')).toBe('Costa 3 euro, non 5.');
  });

  it('sono solo le parole della risposta: niente consegne, codice o JSON senza recinto', () => {
    expect(replyProse('Ecco.\n{"drafts":[{"title":"Segreta"}]}').trim()).toBe('Ecco.');
    expect(replyProse('Prima.\n```html\n<h1>x</h1>\n```\nDopo.').split('\n').filter(Boolean)).toEqual([
      'Prima.',
      'Dopo.',
    ]);
    expect(replyProse('Ecco: ```json hq-output {"a":1}```').trim()).toBe('Ecco:');
    // la riga salvata può finire a metà di un blocco
    expect(replyProse('Preparo.\n```json hq-output\n{"drafts":[{"ti…').trim()).toBe('Preparo.');
    expect(replyProse('{"scores":{"hook":4}}')).toBe('');
  });

  it('si ricava in fretta anche da testi ostili', () => {
    const long = 100_000;
    for (const s of [
      '['.repeat(long),
      '[a]('.repeat(long / 4),
      `a${'_'.repeat(long)}b`,
      '`'.repeat(long),
      '\n- '.repeat(long / 3),
      '\n{ '.repeat(long / 3),
      '```\n'.repeat(long / 4),
      ' '.repeat(long),
    ]) {
      const t = performance.now();
      plainLine(replyProse(s));
      expect(performance.now() - t).toBeLessThan(500);
    }
  });
});
