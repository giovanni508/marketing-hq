import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type ClaudeLiveRequest,
  type ClaudeLiveSignal,
  type ClaudeStreamEvent,
  LiveFeed,
  LocalCliExecutor,
  RunLive,
} from '../src/index.ts';

/**
 * L'esecutore vero con un finto `claude` (incarico B3): ascoltare il testo mentre nasce non cambia gli eventi né il
 * risultato della run, qualunque cosa succeda nello stream.
 */

const j = (v: unknown) => JSON.stringify(v);
const partial = (event: Record<string, unknown>) =>
  j({ type: 'stream_event', parent_tool_use_id: null, event });
const start = () => partial({ type: 'message_start' });
const textBlock = () => partial({ type: 'content_block_start', content_block: { type: 'text', text: '' } });
const delta = (text: string) => partial({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
const whole = (text: string) =>
  j({
    type: 'assistant',
    parent_tool_use_id: null,
    message: { model: 'm', content: [{ type: 'text', text }] },
  });
const result = (text: string) =>
  j({ type: 'result', subtype: 'success', is_error: false, result: text, duration_ms: 5 });
/** Un testo a pezzetti di `size` unità: anche le emoji si spezzano a metà, come può fare il CLI. */
const pieces = (text: string, size: number): string[] => {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(delta(text.slice(i, i + size)));
  return out;
};
const delivery = (content: string) =>
  `Preparo la pagina.\n\n\`\`\`json hq-output\n${j({
    schema: 'hq-output/1',
    status: 'ok',
    drafts: [
      { actionId: 'landing', title: 'Landing', files: [{ title: 'landing', format: 'html', content }] },
    ],
  })}\n\`\`\``;

/**
 * Il finto CLI scrive le righe date; quelle `stream_event` solo con `--include-partial-messages`, come quello vero.
 * Spezza l'uscita a `chunk` byte: un carattere di più byte può arrivare in due volte.
 */
function cli(lines: string[], chunk = 65_536): LocalCliExecutor {
  const dir = mkdtempSync(join(tmpdir(), 'hq-fakecli-'));
  const data = join(dir, 'righe.json');
  const file = join(dir, 'fake-claude.mjs');
  writeFileSync(data, j(lines));
  writeFileSync(
    file,
    `
import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
const listening = process.argv.includes('--include-partial-messages');
const lines = JSON.parse(readFileSync(${j(data)}, 'utf8'))
  .filter((l) => listening || !l.includes('"type":"stream_event"'));
const bytes = Buffer.from(lines.join('\\n') + '\\n', 'utf8');
for (let i = 0; i < bytes.length; i += ${chunk})
  await new Promise((done) => process.stdout.write(bytes.subarray(i, i + ${chunk}), done));
`,
  );
  return new LocalCliExecutor({ command: process.execPath, commandArgs: [file], isolatePlugins: false });
}

const request: ClaudeLiveRequest = {
  prompt: 'ciao',
  systemPrompt: '',
  model: 'haiku',
  allowedTools: [],
  cwd: tmpdir(),
  meta: { runId: '00000000-0000-4000-8000-000000000001', agentSlug: 'clark-kent', phase: 'draft' },
};

async function outcome(ex: LocalCliExecutor, onLive?: (s: ClaudeLiveSignal) => void) {
  const events: ClaudeStreamEvent[] = [];
  try {
    for await (const e of ex.run(onLive ? { ...request, onLive } : request)) events.push(e);
    return { events, error: null };
  } catch (e) {
    return { events, error: (e as Error).message };
  }
}

/** La stessa run senza ascolto e con l'ascolto vero (`LiveFeed`): devono coincidere. */
async function both(lines: string[], chunk?: number) {
  const sent: RunLive[] = [];
  const feed = new LiveFeed({
    workspaceId: '00000000-0000-4000-8000-000000000002',
    runId: request.meta.runId,
    agentSlug: 'clark-kent',
    clientId: null,
    everyMs: 0,
    publisher: { publish: (l) => void sent.push(l) },
  });
  feed.startPhase('draft', 1);
  const quiet = await outcome(cli(lines, chunk));
  const heard = await outcome(cli(lines, chunk), (s) => feed.signal(s));
  feed.close();
  expect(heard).toEqual(quiet);
  for (const live of sent) {
    expect(RunLive.safeParse(live).error).toBeUndefined();
    expect(`${live.text}${live.artifact?.content ?? ''}`).not.toMatch(/\p{Surrogate}/u);
  }
  return { ...quiet, sent, last: sent.at(-1) as RunLive };
}

describe('l’esecutore vero: ascoltare non cambia la run', () => {
  it('pezzi spezzati ovunque, emoji comprese: stessi eventi, stesso risultato', async () => {
    const text = delivery('<h1>Dieci sedute 🏋️‍♀️ 𝔸</h1>');
    const r = await both([start(), textBlock(), ...pieces(text, 3), whole(text), result(text)], 11);
    expect(r.error).toBeNull();
    expect(r.events.map((e) => e.type)).toEqual(['text', 'result']);
    expect(r.events.at(-1)).toMatchObject({ text, isError: false });
    expect(r.last.artifact).toMatchObject({ content: '<h1>Dieci sedute 🏋️‍♀️ 𝔸</h1>', complete: true });
  });

  // JSON.stringify non protegge U+2028 e U+2029: per `readline` di Node sono un a capo, per il CLI no
  it('i separatori di riga Unicode dentro un testo non spezzano la riga dello stream', async () => {
    const text = 'Prima riga\u2028seconda\u2029terza';
    const r = await both([start(), textBlock(), delta(text), whole(text), result(text)]);
    expect(r.error).toBeNull();
    expect(r.events.map((e) => e.type)).toEqual(['text', 'result']);
    expect(r.events.at(-1)).toMatchObject({ text });
  });

  it('righe parziali rotte, blocco interrotto e nuovo tentativo: la run finisce come senza ascolto', async () => {
    const good = delivery('<h1>Buona</h1>');
    const r = await both([
      start(),
      textBlock(),
      ...pieces(delivery('<h1>Buttata</h1>').slice(0, 120), 7),
      '{"type":"stream_event","event":{"type":"content_block_delta"',
      '{"type":"stream_event"}',
      '{"type":"stream_event","event":7}',
      partial({ type: 'content_block_delta', delta: { type: 'text_delta', text: 42 } }),
      j({ type: 'system', subtype: 'api_retry' }),
      start(),
      textBlock(),
      ...pieces(good, 7),
      whole(good),
      result(good),
    ]);
    expect(r.error).toBeNull();
    expect(r.events.map((e) => e.type)).toEqual(['text', 'result']);
    expect(r.last.artifact).toMatchObject({ content: '<h1>Buona</h1>', complete: true });
    expect(r.last.chars).toBe(good.length);
  });

  it('il CLI che muore a metà di un blocco: lo stesso errore, con o senza ascolto', async () => {
    const r = await both([start(), textBlock(), delta('Comincio')]);
    expect(r.error).toMatch(/senza risultato/);
    expect(r.events).toEqual([]);
    expect(r.last.text).toBe('');
  });

  it('un ascoltatore che lancia sempre non tocca la run', async () => {
    const lines = [start(), textBlock(), delta('Ciao'), whole('Ciao'), result('Ciao')];
    let calls = 0;
    const heard = await outcome(cli(lines), () => {
      calls++;
      throw new Error('canale giù');
    });
    expect(calls).toBeGreaterThan(0);
    expect(heard).toEqual(await outcome(cli(lines)));
  });

  it('60.000 caratteri a pezzetti: pochi messaggi e nessun rallentamento che si accumula', async () => {
    const text = delivery('<p>Riga di prova della pagina.</p>\n'.repeat(1700));
    expect(text.length).toBeGreaterThan(60_000);
    let sent = 0;
    const feed = new LiveFeed({
      workspaceId: '00000000-0000-4000-8000-000000000002',
      runId: request.meta.runId,
      agentSlug: 'clark-kent',
      clientId: null,
      publisher: { publish: () => void sent++ },
    });
    const lines = [start(), textBlock(), ...pieces(text, 4), whole(text), result(text)];
    const from = Date.now();
    const heard = await outcome(cli(lines), (s) => feed.signal(s));
    const took = Date.now() - from;
    feed.close();
    expect(heard.error).toBeNull();
    expect(heard.events.at(-1)).toMatchObject({ text });
    // uno ogni 2,5 s più quello di chiusura, con oltre 15.000 pezzi
    expect(sent).toBeLessThanOrEqual(2 + Math.ceil(took / 2500));
    expect(took).toBeLessThan(15_000);
  }, 30_000);
});
