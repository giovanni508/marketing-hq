import { describe, expect, it, vi } from 'vitest';
import {
  type ClaudeLimit,
  ClaudeLimitError,
  type ClaudeStreamEvent,
  claudeLimitText,
  claudeLimitUntil,
  claudeLimitWhen,
  isClaudeLimitText,
  type Job,
  JobQueue,
  newParseState,
  parseStreamLine,
  type StreamParseState,
  Worker,
} from '../src/index.ts';

/** Il limite di Claude (decisione 553): dalla riga di Claude Code al lavoro rimandato. */

// 23/12/2026 alle 10:00 a Roma
const NOW = new Date('2026-12-23T09:00:00.000Z');
const at = (iso: string) => new Date(iso);
const secs = (iso: string) => at(iso).getTime() / 1000;

describe('fino a quando si aspetta', () => {
  it("l'ora detta da Claude, in secondi o millisecondi, più un momento", () => {
    const until = '2026-12-23T14:00:30.000Z';
    expect(claudeLimitUntil(secs('2026-12-23T14:00:00Z'), NOW).toISOString()).toBe(until);
    expect(claudeLimitUntil(at('2026-12-23T14:00:00Z').getTime(), NOW).toISOString()).toBe(until);
  });

  it('senza ora, con un’ora passata o assurda: mezz’ora', () => {
    const half = '2026-12-23T09:30:00.000Z';
    expect(claudeLimitUntil(null, NOW).toISOString()).toBe(half);
    expect(claudeLimitUntil(secs('2026-12-23T08:00:00Z'), NOW).toISOString()).toBe(half);
    expect(claudeLimitUntil(secs('2027-02-01T08:00:00Z'), NOW).toISOString()).toBe(half);
  });

  it("si legge con l'ora di Roma: oggi, domani, un altro giorno", () => {
    expect(claudeLimitWhen(at('2026-12-23T14:00:30Z'), NOW)).toBe('alle 15:00');
    expect(claudeLimitWhen(at('2026-12-23T23:30:00Z'), NOW)).toBe('domani alle 00:30');
    expect(claudeLimitWhen(at('2026-12-28T08:00:00Z'), NOW)).toBe('il 28/12 alle 09:00');
  });

  it('la frase si riconosce, un errore qualunque no', () => {
    const all: ClaudeLimit = { until: '2026-12-23T14:00:30.000Z', allModels: true };
    expect(claudeLimitText(all, NOW)).toBe('È finito il limite di Claude: riprende alle 15:00.');
    expect(claudeLimitText({ ...all, allModels: false }, NOW)).toBe(
      'È finito il limite di Claude per il modello di questo agente: riprende alle 15:00.',
    );
    expect(isClaudeLimitText(claudeLimitText(all, NOW))).toBe(true);
    for (const e of [null, undefined, '', 'Il limite di spesa è finito', 'API Error: 529'])
      expect(isClaudeLimitText(e)).toBe(false);
  });
});

describe('le righe di Claude Code', () => {
  const line = (o: unknown, st: StreamParseState) => parseStreamLine(JSON.stringify(o), st, undefined, NOW);
  const result = (o: Record<string, unknown>, st = newParseState()) =>
    line({ type: 'result', subtype: 'success', is_error: true, ...o }, st).find(
      (e): e is Extract<ClaudeStreamEvent, { type: 'result' }> => e.type === 'result',
    );
  const warn = (info: Record<string, unknown>) => {
    const st = newParseState();
    expect(line({ type: 'rate_limit_event', rate_limit_info: info }, st)).toEqual([]);
    return st;
  };
  const RESET = secs('2026-12-23T14:00:00Z');

  it("limite finito: l'ora arriva dall'avviso e la frase è in italiano", () => {
    const st = warn({ status: 'rejected', resetsAt: RESET, rateLimitType: 'five_hour' });
    expect(result({ result: "You've hit your session limit · resets 3pm" }, st)).toMatchObject({
      isError: true,
      text: 'È finito il limite di Claude: riprende alle 15:00.',
      limit: { until: '2026-12-23T14:00:30.000Z', allModels: true },
    });
  });

  it('il limite di un modello solo non ferma gli altri', () => {
    const st = warn({ status: 'rejected', resetsAt: RESET, rateLimitType: 'seven_day_opus' });
    expect(result({ result: "You've hit your Opus limit" }, st)?.limit?.allModels).toBe(false);
    const week = warn({ status: 'rejected', resetsAt: RESET, rateLimitType: 'seven_day' });
    expect(result({ result: "You've hit your weekly limit" }, week)?.limit?.allModels).toBe(true);
  });

  it("senza avviso basta la frase: si aspetta mezz'ora", () => {
    for (const text of [
      "You've hit your session limit · resets 3:45pm",
      "You've hit your usage limit",
      'Claude AI usage limit reached|1734567890',
    ])
      expect(result({ result: text })?.limit?.until, text).toBe('2026-12-23T09:30:00.000Z');
  });

  it('non è il limite: avvisi, risposte riuscite, errori del server, rifiuti', () => {
    const near = warn({ status: 'allowed_warning', resetsAt: RESET, rateLimitType: 'five_hour' });
    expect(result({ result: 'API Error: 500' }, near)).toMatchObject({ text: 'API Error: 500' });
    expect(result({ result: 'API Error: 500' }, near)).not.toHaveProperty('limit');
    // col credito extra la risposta arriva lo stesso
    const extra = warn({ status: 'rejected', resetsAt: RESET, rateLimitType: 'five_hour' });
    expect(result({ is_error: false, result: 'Fatto' }, extra)).toEqual(
      expect.not.objectContaining({ limit: expect.anything() }),
    );
    expect(
      result({ result: 'API Error: Server is temporarily limiting requests (not your usage limit)' }),
    ).not.toHaveProperty('limit');
    expect(result({ result: 'x', stop_reason: 'refusal' }, extra)).not.toHaveProperty('limit');
  });

  it('un avviso di nuovo buono cancella quello di prima', () => {
    const st = warn({ status: 'rejected', resetsAt: RESET, rateLimitType: 'five_hour' });
    line({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }, st);
    expect(st.limit).toBeNull();
  });
});

describe('il lavoratore: rimanda invece di dare per fallito', () => {
  const JOB = { id: 'j1', kind: 'agent_run', workspaceId: 'w1', attempts: 1 } as unknown as Job;
  const setup = (error: Error) => {
    const jobs = {
      claim: vi.fn().mockResolvedValueOnce(JOB).mockResolvedValue(null),
      start: vi.fn().mockResolvedValue(JOB),
      heartbeat: vi.fn().mockResolvedValue(1),
      fail: vi.fn().mockResolvedValue({ ...JOB, status: 'queued' }),
      postpone: vi.fn().mockResolvedValue({ ...JOB, status: 'queued' }),
    };
    const worker = new Worker({
      queue: new JobQueue({ jobs: jobs as never }),
      workspaceId: 'w1',
      deviceId: 'd1',
      userId: 'u1',
      capabilities: () => ['claude'],
      handlers: { agent_run: () => Promise.reject(error) },
    });
    return { jobs, worker };
  };
  const limit = { until: '2026-12-23T14:00:30.000Z', allModels: true };

  it('limite finito: torna in coda e il computer va in pausa', async () => {
    const { jobs, worker } = setup(new ClaudeLimitError(limit, 'È finito il limite di Claude'));
    await worker.tick();
    expect(jobs.postpone).toHaveBeenCalledWith('j1', 'd1', {
      reason: 'È finito il limite di Claude',
      until: limit.until,
      pauseDevice: true,
    });
    expect(jobs.fail).not.toHaveBeenCalled();
  });

  it('limite di un modello: si rimanda solo quel lavoro', async () => {
    const { jobs, worker } = setup(new ClaudeLimitError({ ...limit, allModels: false }, 'x'));
    await worker.tick();
    expect(jobs.postpone.mock.calls[0]?.[2]).toMatchObject({ pauseDevice: false });
  });

  it('un errore qualunque resta un errore', async () => {
    const { jobs, worker } = setup(new Error('rete giù'));
    await worker.tick();
    expect(jobs.postpone).not.toHaveBeenCalled();
    expect(jobs.fail).toHaveBeenCalled();
  });
});
