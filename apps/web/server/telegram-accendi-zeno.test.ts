// biome-ignore-all lint/style/noNonNullAssertion: test: i dati di prova ci sono per costruzione, un errore qui deve far fallire il test
import { DEMO_USER_IDS, PILOT_CLIENT_ID, WORKSPACE_IDS } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TelegramPhoneSnapshot, TelegramSimChat, TelegramSimMessage } from '../src/data/types.ts';
import { createRuntime, type Runtime } from './runtime.ts';
import { BackendService } from './service.ts';

/**
 * [Accendi Zeno] dal telefono simulato (decisione 204): Zeno spento per il cliente → l'ordine dell'Operatore "non
 * parte" → il Capo preme Accendi Zeno → Sì → la stessa proposta torna con Vai → l'ordine parte COME l'Operatore.
 * Tutto passa dal server fidato della Fase 1 (ruolo di servizio della PGlite, `BackendService` per agire come la persona).
 */
const WS = WORKSPACE_IDS.salesProcess;
const U = DEMO_USER_IDS;

let rt: Runtime;
const as = (id: string) => new BackendService(rt, id);
const call = <T>(s: BackendService, m: string, ...a: unknown[]) => s.call(m, a) as Promise<T>;
const phone = (s: BackendService) => call<TelegramPhoneSnapshot>(s, 'getTelegramPhone', WS, null);
const send = (s: BackendService, input: Record<string, unknown>) =>
  call<TelegramPhoneSnapshot>(s, 'simulateTelegramSend', WS, input, null);
const press = (s: BackendService, chatId: number, m: TelegramSimMessage, text: string) =>
  call<TelegramPhoneSnapshot>(
    s,
    'simulateTelegramPress',
    WS,
    {
      chatId,
      messageId: m.messageId,
      callbackData: m.buttons.flat().find((b) => b.text === text)!.callbackData!,
    },
    null,
  );

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await rt.root.db.pg.query(
      `update public.telegram_outbox set sent_at = sent_at - interval '10 seconds' where sent_at is not null`,
    );
    await rt.root.db.pg.query(
      `update public.telegram_outbox set not_before = now() - interval '1 second' where status = 'queued' and not_before > now() and error is null`,
    );
    await rt.telegram.drain();
  }
}
const groupOf = async (s: BackendService, chatId: number): Promise<TelegramSimMessage[]> => {
  await flush();
  const c = (await phone(s)).chats.find((x) => x.chatId === chatId) as TelegramSimChat;
  return c.messages.filter((m) => m.from.kind === 'bot');
};
const byId = (ms: TelegramSimMessage[], id: number) => ms.find((m) => m.messageId === id)!;
const labels = (m: TelegramSimMessage) => m.buttons.flat().map((b) => b.text);
const zeno = async () =>
  (
    await rt.root.db.pg.query<{ enabled: boolean; updated_by: string | null }>(
      `select enabled, updated_by from public.client_agents where client_id = $1 and agent_slug = 'nick-fury'`,
      [PILOT_CLIENT_ID],
    )
  ).rows[0];

let chatId: number;

beforeAll(async () => {
  rt = await createRuntime({
    dataDir: null,
    driveDir: null,
    stateFile: null,
    llmDelayMs: 0,
    pollMs: 30,
    telegram: { drainMs: false, sweepMs: false },
  });
  // Zeno spento per il cliente pilota (come se il Capo lo avesse spento dalla scheda cliente)
  await call(as(U.giovanni), 'setClientAgent', WS, PILOT_CLIENT_ID, 'nick-fury', false);
  for (const id of [U.giovanni, U.socio, U.operatore]) {
    const s = as(id);
    const c = await call<{ command: string }>(s, 'createTelegramUserCode', WS);
    await send(s, { chatId: (await phone(s)).me.telegramUserId, text: c.command });
  }
  const capo = as(U.giovanni);
  chatId = (
    await call<TelegramSimChat>(capo, 'simulateTelegramNewGroup', WS, { title: 'Palestra Demo · HQ' })
  ).chatId;
  const code = await call<{ command: string }>(capo, 'createTelegramGroupCode', WS, PILOT_CLIENT_ID);
  await send(capo, { chatId, text: code.command });
  await flush();
}, 60_000);
afterAll(async () => {
  await rt.close();
});

describe('telefono simulato: Zeno spento → Accendi → Sì → Vai', () => {
  it('l’ordine parte come la persona dopo che il Capo ha acceso Zeno dal gruppo', async () => {
    const capo = as(U.giovanni);
    const op = as(U.operatore);
    expect((await zeno())?.enabled).toBe(false);

    await send(op, { chatId, text: '/ordine prepara il piano di Natale' });
    const proposal = (await groupOf(op, chatId)).at(-1)!;
    expect(proposal.text).toMatch(/^Ho capito: «prepara il piano di Natale»/);
    expect((await press(op, chatId, proposal, 'Vai')).toast).toBeNull();

    // Zeno spento: "Non partito" con il motivo dell'app e il pulsante, sullo stesso messaggio
    const failed = byId(await groupOf(op, chatId), proposal.messageId);
    expect(failed.text).toMatch(/^Non partito: Zeno \(Nick Fury\) è spento per /);
    expect(labels(failed)).toEqual(['Accendi Zeno']);

    // l'Operatore lo vede ma non può; il Capo sì, con una seconda conferma
    expect((await press(op, chatId, failed, 'Accendi Zeno')).toast).toBe(
      'Solo il Capo o il Manager del cliente.',
    );
    expect((await zeno())?.enabled).toBe(false);
    expect((await press(capo, chatId, failed, 'Accendi Zeno')).toast).toBeNull();
    const ask = (await groupOf(capo, chatId)).at(-1)!;
    expect(ask.text).toMatch(/^Accendo Zeno per .+\? Poi l'ordine torna qui da confermare\. \(Giovanni\)$/);
    expect(labels(ask)).toEqual(['Sì', 'No']);
    expect((await press(op, chatId, ask, 'Sì')).toast).toBe('Non è tuo.');
    expect((await press(capo, chatId, ask, 'Sì')).toast).toBeNull();

    // acceso COME il Capo (stesso percorso dell'app: setClientAgent, RLS, feed attività)
    expect(await zeno()).toEqual({ enabled: true, updated_by: U.giovanni });
    const feed = await rt.root.db.pg.query<{ summary: string }>(
      `select summary from public.activity_feed where type = 'client_agent.toggled' order by created_at desc limit 1`,
    );
    expect(feed.rows[0]!.summary).toMatch(/^Giovanni ha acceso .+ per /);

    const after = await groupOf(capo, chatId);
    expect(byId(after, ask.messageId).text).toMatch(/^Zeno acceso per .+ da Giovanni\.$/);
    expect(byId(after, proposal.messageId).text).toMatch(
      /^Non partito: Zeno era spento per .+ l'ordine è riproposto/,
    );
    expect(labels(byId(after, proposal.messageId))).toEqual([]);
    const again = after.at(-1)!;
    expect(again.text).toMatch(/^Ho capito: «prepara il piano di Natale»\. Lo passo a Zeno per /);
    expect(labels(again)).toEqual(['Vai', 'Annulla']);

    // Vai dell'Operatore: l'ordine parte come lui
    expect((await press(op, chatId, again, 'Vai')).toast).toBeNull();
    const jobs = await rt.root.db.pg.query<{
      agent_slug: string;
      created_by: string;
      payload: { instructions: string };
    }>(
      `select agent_slug, created_by, payload from public.job_queue where dedupe_key like 'telegram:order:%'`,
    );
    expect(jobs.rows).toHaveLength(1);
    expect(jobs.rows[0]).toMatchObject({ agent_slug: 'nick-fury', created_by: U.operatore });
    expect(jobs.rows[0]!.payload.instructions).toBe('prepara il piano di Natale');
    expect(byId(await groupOf(op, chatId), again.messageId).text).toMatch(/^Partito: Zeno è al lavoro per /);
  }, 60_000);
});
