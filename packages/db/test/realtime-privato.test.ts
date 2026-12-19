import { type HqEvent, makeEvent } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createSupabaseRealtimeBridge,
  type RealtimeChannelLike,
  type RealtimeChannelOptions,
  realtimeTopic,
} from '../src/store/index.ts';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { U, WS } from './helpers.ts';

/**
 * Canale Realtime privato `hq:<workspace>` (decisione 137): policy su `realtime.messages` (Realtime Authorization di
 * Supabase, riprodotta in PGlite dall'auth-shim). Ricevono i membri, trasmette solo chi opera.
 */
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});
afterAll(async () => {
  await db.close();
});

const OTHER_WS = WS.giovanni;
const SALES = WS.salesProcess;

/** Come fa Realtime: imposta il canale richiesto e valuta le policy con la sessione della persona. */
async function canReceive(userId: string, topic: string): Promise<boolean> {
  return db.asUser(userId, async (tx) => {
    await tx.query(`select set_config('realtime.topic', $1, true)`, [topic]);
    const r = await tx.query<{ n: number }>(
      `select count(*)::int as n from realtime.messages where topic = realtime.topic() and extension = 'broadcast'`,
    );
    return (r.rows[0]?.n ?? 0) > 0;
  });
}
async function canSend(userId: string, topic: string): Promise<boolean> {
  try {
    await db.asUser(userId, async (tx) => {
      await tx.query(`select set_config('realtime.topic', $1, true)`, [topic]);
      await tx.query(
        `insert into realtime.messages (topic, extension, event, payload) values ($1, 'broadcast', 'hq-event', '{}')`,
        [topic],
      );
    });
    return true;
  } catch {
    return false;
  }
}

describe('policy di realtime.messages per hq:<workspace>', () => {
  beforeAll(async () => {
    // un messaggio già nel canale, scritto dal sistema, da leggere
    for (const ws of [SALES, OTHER_WS])
      await db.pg.query(
        `insert into realtime.messages (topic, extension, event) values ($1, 'broadcast', 'seed')`,
        [realtimeTopic(ws)],
      );
  });

  it('ricevono i membri del workspace, Viewer compreso; non chi non è membro', async () => {
    for (const u of [U.giovanni, U.socio, U.operatore, U.ospite])
      expect(await canReceive(u, realtimeTopic(SALES)), u).toBe(true);
    // il workspace "Giovanni" ha solo Giovanni: il Socio non è membro
    expect(await canReceive(U.socio, realtimeTopic(OTHER_WS))).toBe(false);
    expect(await canReceive(U.giovanni, realtimeTopic(OTHER_WS))).toBe(true);
  });

  it('trasmettono Capo, Manager e Operatore; il Viewer no; nessuno su un workspace non suo', async () => {
    expect(await canSend(U.giovanni, realtimeTopic(SALES))).toBe(true);
    expect(await canSend(U.socio, realtimeTopic(SALES))).toBe(true);
    expect(await canSend(U.operatore, realtimeTopic(SALES))).toBe(true);
    expect(await canSend(U.ospite, realtimeTopic(SALES))).toBe(false);
    expect(await canSend(U.operatore, realtimeTopic(OTHER_WS))).toBe(false);
  });

  it('nessun altro canale è autorizzato da queste policy (nome non hq:<uuid>, presenza)', async () => {
    expect(await canSend(U.giovanni, 'hq:non-un-uuid')).toBe(false);
    expect(await canSend(U.giovanni, `altro:${SALES}`)).toBe(false);
    const presence = await db
      .asUser(U.giovanni, async (tx) => {
        await tx.query(`select set_config('realtime.topic', $1, true)`, [realtimeTopic(SALES)]);
        await tx.query(`insert into realtime.messages (topic, extension) values ($1, 'presence')`, [
          realtimeTopic(SALES),
        ]);
      })
      .then(() => true)
      .catch(() => false);
    expect(presence).toBe(false);
  });
});

describe('ponte del core: canale privato', () => {
  it('chiede un canale privato hq:<workspace>, passa il JWT prima di sottoscrivere e segnala il rifiuto', async () => {
    const calls: string[] = [];
    let opts: RealtimeChannelOptions | undefined;
    const statuses: string[] = [];
    const channel: RealtimeChannelLike = {
      on: () => channel,
      subscribe(cb) {
        calls.push('subscribe');
        cb?.('CHANNEL_ERROR', new Error('Unauthorized'));
        return channel;
      },
      send: async () => void calls.push('send'),
    };
    const bridge = createSupabaseRealtimeBridge(
      {
        channel: (name, o) => {
          calls.push(`channel:${name}`);
          opts = o;
          return channel;
        },
        removeChannel: () => undefined,
        realtime: { setAuth: async () => void calls.push('setAuth') },
      },
      SALES,
      { onStatus: (s) => void statuses.push(s) },
    );
    await bridge.send(
      makeEvent('client.created', SALES, { type: 'system' }, { clientId: SALES, name: 'X' }) as HqEvent,
    );
    expect(opts).toEqual({ config: { private: true } });
    expect(calls).toEqual([`channel:hq:${SALES}`, 'setAuth', 'subscribe', 'send']);
    expect(statuses).toEqual(['CHANNEL_ERROR']);
  });
});
