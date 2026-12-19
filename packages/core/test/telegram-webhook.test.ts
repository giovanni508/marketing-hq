import { describe, expect, it } from 'vitest';
import {
  type DrainReport,
  handleTelegramOutbox,
  handleTelegramWebhook,
  timingSafeEqualStrings,
  type UpdateOutcome,
} from '../src/index.ts';

const SECRET = 'Segreto_del-webhook_123';
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://x.supabase.co/functions/v1/telegram-webhook', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': SECRET, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const botReturning = (outcome: UpdateOutcome | Error) => {
  const seen: unknown[] = [];
  return {
    seen,
    bot: {
      async handleUpdate(raw: unknown) {
        seen.push(raw);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    },
  };
};

describe('timingSafeEqualStrings', () => {
  it('uguali sì, diversi no (anche di lunghezza diversa o con lo stesso prefisso)', async () => {
    expect(await timingSafeEqualStrings('abc', 'abc')).toBe(true);
    expect(await timingSafeEqualStrings('abc', 'abd')).toBe(false);
    expect(await timingSafeEqualStrings('abc', 'abcd')).toBe(false);
    expect(await timingSafeEqualStrings('', 'abc')).toBe(false);
    expect(await timingSafeEqualStrings('', '')).toBe(true);
  });
});

describe('telegram-webhook', () => {
  it('senza segreto configurato non risponde a nessuno (500), con segreto malformato idem', async () => {
    const { bot, seen } = botReturning({ status: 'handled', what: 'x' });
    expect((await handleTelegramWebhook(post({ update_id: 1 }), { secret: undefined, bot })).status).toBe(
      500,
    );
    expect((await handleTelegramWebhook(post({ update_id: 1 }), { secret: 'con spazi!', bot })).status).toBe(
      500,
    );
    expect(seen).toHaveLength(0);
  });

  it('header assente o sbagliato: 401 e il bot non vede nulla', async () => {
    const { bot, seen } = botReturning({ status: 'handled', what: 'x' });
    const noHeader = new Request('https://x/f', { method: 'POST', body: '{}' });
    expect((await handleTelegramWebhook(noHeader, { secret: SECRET, bot })).status).toBe(401);
    const wrong = post({ update_id: 1 }, { 'x-telegram-bot-api-secret-token': `${SECRET}x` });
    expect((await handleTelegramWebhook(wrong, { secret: SECRET, bot })).status).toBe(401);
    expect(seen).toHaveLength(0);
  });

  it('solo POST; corpo non JSON = 400; corpo enorme = 413', async () => {
    const { bot } = botReturning({ status: 'handled', what: 'x' });
    const get = new Request('https://x/f', { method: 'GET' });
    expect((await handleTelegramWebhook(get, { secret: SECRET, bot })).status).toBe(405);
    expect((await handleTelegramWebhook(post('non json'), { secret: SECRET, bot })).status).toBe(400);
    const big = post(`{"a":"${'x'.repeat(300_000)}"}`);
    expect((await handleTelegramWebhook(big, { secret: SECRET, bot })).status).toBe(413);
  });

  it('handled, ignored, duplicate e invalid: 200 (non si rimandano)', async () => {
    for (const outcome of [
      { status: 'handled', what: 'x' },
      { status: 'ignored', why: 'y' },
      { status: 'duplicate' },
      { status: 'invalid' },
    ] as UpdateOutcome[]) {
      const { bot, seen } = botReturning(outcome);
      const r = await handleTelegramWebhook(post({ update_id: 7 }), { secret: SECRET, bot });
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true, status: outcome.status });
      expect(seen).toEqual([{ update_id: 7 }]);
    }
  });

  it('esito error: 5xx (Telegram rimanda l’update), senza dire il perché nel corpo', async () => {
    const { bot } = botReturning({
      status: 'error',
      message: 'db giù 123456789:AAFakeFakeFakeFakeFakeFakeFakeFake_x1',
    });
    const logs: string[] = [];
    const r = await handleTelegramWebhook(post({ update_id: 7 }), {
      secret: SECRET,
      bot,
      onLog: (l) => logs.push(l),
    });
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain('db giù');
    expect(logs.join(' ')).not.toContain('AAFake');
  });

  it('un’eccezione inattesa del bot è un 5xx', async () => {
    const { bot } = botReturning(new Error('boom'));
    expect((await handleTelegramWebhook(post({ update_id: 7 }), { secret: SECRET, bot })).status).toBe(500);
  });

  it('la coda parte senza far aspettare la risposta (affidata a waitUntil), e un guasto lì non cambia l’esito', async () => {
    const order: string[] = [];
    let work: Promise<unknown> | null = null;
    const { bot } = botReturning({ status: 'handled', what: 'x' });
    const r = await handleTelegramWebhook(post({ update_id: 1 }), {
      secret: SECRET,
      bot,
      afterUpdate: async () => {
        order.push('coda');
        throw new Error('coda guasta');
      },
      afterResponse: (w) => {
        order.push('programmata');
        work = w;
      },
      onLog: () => undefined,
    });
    expect(r.status).toBe(200);
    await work;
    // parte subito ma non si aspetta: la risposta non dipende dalla coda
    expect(order).toEqual(['coda', 'programmata']);
  });
});

describe('telegram-outbox', () => {
  const OUTBOX_SECRET = 'segreto-della-coda-0123456789';
  const call = (secret?: string) =>
    new Request('https://x/f', {
      method: 'POST',
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    });
  const report = (r: Partial<DrainReport>): DrainReport => ({
    sent: 0,
    edited: 0,
    answered: 0,
    retried: 0,
    dropped: 0,
    failed: 0,
    ...r,
  });

  it('serve il segreto giusto; senza segreto configurato (o troppo corto) risponde 500', async () => {
    const bot = { drainOutbox: async () => report({}), sweep: async () => ({}) };
    expect((await handleTelegramOutbox(call(), { secret: OUTBOX_SECRET, bot })).status).toBe(401);
    expect((await handleTelegramOutbox(call('sbagliato'), { secret: OUTBOX_SECRET, bot })).status).toBe(401);
    expect((await handleTelegramOutbox(call(OUTBOX_SECRET), { secret: undefined, bot })).status).toBe(500);
    expect((await handleTelegramOutbox(call('corto'), { secret: 'corto', bot })).status).toBe(500);
    expect(
      (await handleTelegramOutbox(new Request('https://x/f'), { secret: OUTBOX_SECRET, bot })).status,
    ).toBe(405);
  });

  it('fa più giri finché c’è da mandare, poi lancia lo sweep; somma gli esiti', async () => {
    const rounds = [report({ sent: 2, answered: 1 }), report({ edited: 1 }), report({})];
    let swept = 0;
    const sleeps: number[] = [];
    const r = await handleTelegramOutbox(call(OUTBOX_SECRET), {
      secret: OUTBOX_SECRET,
      bot: { drainOutbox: async () => rounds.shift() ?? report({}), sweep: async () => void swept++ },
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, rounds: 3, sent: 2, edited: 1, answered: 1 });
    expect(swept).toBe(1);
    expect(sleeps).toEqual([1000, 1000]);
  });

  it('si ferma allo scadere del tempo anche se c’è ancora da fare', async () => {
    let t = 0;
    let calls = 0;
    const r = await handleTelegramOutbox(call(OUTBOX_SECRET), {
      secret: OUTBOX_SECRET,
      budgetMs: 5000,
      now: () => t,
      sleep: async (ms) => {
        t += ms;
      },
      bot: {
        drainOutbox: async () => {
          calls += 1;
          return report({ sent: 1 });
        },
        sweep: async () => ({}),
      },
    });
    expect(r.status).toBe(200);
    expect(calls).toBeLessThanOrEqual(5);
  });

  it('un errore del DB è un 5xx senza dettagli', async () => {
    const r = await handleTelegramOutbox(call(OUTBOX_SECRET), {
      secret: OUTBOX_SECRET,
      bot: {
        drainOutbox: async () => {
          throw new Error('connessione persa');
        },
        sweep: async () => ({}),
      },
      onLog: () => undefined,
    });
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain('connessione');
  });
});
