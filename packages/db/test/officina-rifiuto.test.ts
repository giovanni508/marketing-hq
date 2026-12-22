import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AgentLauncher,
  CLAUDE_REFUSAL_TEXT,
  createRunnerHandler,
  JobQueue,
  LocalCliExecutor,
  Runner,
  renderHqOutput,
  Worker,
} from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, DEVICE, U, type World, WS } from './world.ts';

/**
 * Il rifiuto del controllo di sicurezza da capo a fondo (incarico B3): righe del CLI, esecutore vero, Runner, gestore
 * del job, coda con claim e trigger del database. Solo un rifiuto vero ferma il job senza altri tentativi.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const j = (v: unknown) => JSON.stringify(v);
const system = (subtype: string) => j({ type: 'system', subtype });
const delta = (stop_reason: string) =>
  j({
    type: 'stream_event',
    parent_tool_use_id: null,
    event: { type: 'message_delta', delta: { stop_reason } },
  });
const assistant = (text: string, extra: Record<string, unknown> = {}) =>
  j({ type: 'assistant', message: { model: 'm', content: [{ type: 'text', text }], ...extra } });
const result = (extra: Record<string, unknown>) =>
  j({ type: 'result', subtype: 'success', is_error: false, result: '', duration_ms: 1, ...extra });

const nothing = renderHqOutput({
  schema: 'hq-output/1',
  agent: 'clark-kent',
  automationId: null,
  status: 'nothing_to_do',
  // la frase del rifiuto citata in una consegna riuscita non è un rifiuto
  summary: `Niente di nuovo. Ieri: ${CLAUDE_REFUSAL_TEXT}`,
});

/** Lancia un job, lo fa prendere a un worker con il CLI finto che stampa `lines` e dice come è finito. */
async function attempt(lines: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-rifiuto-'));
  const file = join(dir, 'fake-claude.mjs');
  writeFileSync(
    file,
    `import { readFileSync } from 'node:fs';
readFileSync(0, 'utf8');
for (const l of ${j(lines)}) console.log(l);
`,
  );
  const runner = new Runner({
    store: w.operatore,
    executor: new LocalCliExecutor({ command: process.execPath, commandArgs: [file], isolatePlugins: false }),
    drive: w.drive,
    bus: w.bus,
    agents: w.registry,
    live: { publish: () => {} },
  });
  const launcher = new AgentLauncher({ store: w.operatore, agents: w.registry });
  const launched = await launcher.launch(
    { workspaceId: WS, agentSlug: 'clark-kent', clientId: CLIENT },
    U.operatore,
  );
  const worker = new Worker({
    queue: new JobQueue({ jobs: w.operatore.jobs }),
    workspaceId: WS,
    deviceId: DEVICE.operatore,
    userId: U.operatore,
    capabilities: () => ['claude', 'ghl'],
    handlers: { agent_run: createRunnerHandler(runner) },
  });
  await worker.tick();
  const { job, run } = await launcher.refresh(launched.job.id);
  const seen = {
    job: job.status,
    attempts: job.attempts,
    canRetry: job.attempts < job.maxAttempts,
    error: job.lastError,
    runError: run?.error ?? null,
  };
  // il job rimesso in coda non deve passare davanti al caso seguente
  if (job.status === 'queued')
    await w.root.db.pg.query(`update job_queue set status = 'cancelled' where id = $1`, [job.id]);
  return seen;
}

const REFUSED = `${CLAUDE_REFUSAL_TEXT} durante la fase «Bozza». La run si chiude qui: lo stesso testo non si ritenta.`;

describe('rifiuto del controllo di sicurezza, dallo stream alla coda', () => {
  it.each([
    ['dichiarato nel riepilogo', [result({ stop_reason: 'refusal' })]],
    [
      'detto solo dalla risposta, poi un errore',
      [delta('refusal'), result({ subtype: 'error_during_execution', is_error: true })],
    ],
    [
      'avviso del programma senza altro modello',
      [system('model_refusal_no_fallback'), result({ result: 'mezzo testo' })],
    ],
  ])('%s: job fallito al primo tentativo', async (_, lines) => {
    const seen = await attempt(lines);
    expect(seen).toMatchObject({ job: 'failed', attempts: 1, canRetry: true });
    expect([seen.error, seen.runError]).toEqual([REFUSED, REFUSED]);
  });

  it.each([
    ['sovraccarico', 'API Error: 529 overloaded'],
    ['connessione rifiutata', 'API Error: connection refused'],
    ['un errore che cita la frase più avanti', `Errore di rete. ${CLAUDE_REFUSAL_TEXT}`],
  ])('%s: il job torna in coda', async (_, text) => {
    const seen = await attempt([
      assistant('rifiuto, refusal'),
      result({ subtype: 'error_during_execution', is_error: true, result: text }),
    ]);
    expect(seen).toMatchObject({ job: 'queued', runError: text });
  });

  it('il CLI che muore senza risultato: il job torna in coda', async () => {
    const seen = await attempt([assistant('Comincio')]);
    expect(seen).toMatchObject({ job: 'queued' });
    expect(seen.runError).toContain('senza risultato');
  });

  it('rifiutata e riscritta da un altro modello: la run riesce', async () => {
    const seen = await attempt([
      delta('refusal'),
      system('model_refusal_fallback'),
      assistant(nothing),
      result({ result: nothing, stop_reason: 'end_turn' }),
    ]);
    expect(seen).toMatchObject({ job: 'succeeded', runError: null });
  });
});
