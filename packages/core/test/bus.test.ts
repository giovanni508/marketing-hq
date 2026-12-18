import { describe, expect, it } from 'vitest';
import type { HqEvent, RealtimeBridge } from '../src/index.ts';
import { InMemoryEventBus, makeEvent } from '../src/index.ts';

const WS = '00000000-0000-4000-8000-000000000002';
const CLIENT = '00000000-0000-4000-8000-0000000000c1';
const ev = () => makeEvent('client.created', WS, { type: 'system' }, { clientId: CLIENT, name: 'Palestra' });

describe('event bus', () => {
  it('consegna per tipo e a chi ascolta tutto, in ordine', async () => {
    const bus = new InMemoryEventBus();
    const seen: string[] = [];
    bus.subscribe('client.created', (e) => void seen.push(`tipo:${e.payload.name}`));
    bus.subscribeAll((e) => void seen.push(`tutti:${e.type}`));
    bus.subscribe('run.started', () => void seen.push('mai'));
    await bus.publish(ev());
    expect(seen).toEqual(['tipo:Palestra', 'tutti:client.created']);
  });

  it('un errore di un sottoscrittore non ferma gli altri e viene riportato', async () => {
    const errors: unknown[] = [];
    const bus = new InMemoryEventBus({ onHandlerError: (e) => errors.push(e) });
    let ok = false;
    bus.subscribe('client.created', () => {
      throw new Error('boom');
    });
    bus.subscribe('client.created', () => {
      ok = true;
    });
    await bus.publish(ev());
    expect(ok).toBe(true);
    expect(errors).toHaveLength(1);
  });

  it('rifiuta eventi non validi e non consegna due volte lo stesso id', async () => {
    const bus = new InMemoryEventBus();
    let n = 0;
    bus.subscribeAll(() => void n++);
    await expect(
      bus.publish({ ...ev(), type: 'client.created', payload: { clientId: 'x' } } as unknown as HqEvent),
    ).rejects.toThrow();
    const e = ev();
    await bus.publish(e);
    await bus.publish(e);
    expect(n).toBe(1);
  });

  it('annullare la sottoscrizione funziona', async () => {
    const bus = new InMemoryEventBus();
    let n = 0;
    const off = bus.subscribe('client.created', () => void n++);
    await bus.publish(ev());
    off();
    await bus.publish(ev());
    expect(n).toBe(1);
  });

  it('il ponte Realtime invia gli eventi locali e consegna quelli remoti (una volta sola)', async () => {
    const sent: HqEvent[] = [];
    let remote: ((e: HqEvent) => void | Promise<void>) | null = null;
    const bridge: RealtimeBridge = {
      async send(e) {
        sent.push(e);
      },
      onReceive(h) {
        remote = h;
        return () => {
          remote = null;
        };
      },
    };
    const bus = new InMemoryEventBus({ bridge });
    const got: string[] = [];
    bus.subscribeAll((e) => void got.push(e.id));
    const local = ev();
    await bus.publish(local);
    expect(sent.map((e) => e.id)).toEqual([local.id]);
    const incoming = ev();
    await remote!(incoming);
    await remote!(incoming);
    expect(got).toEqual([local.id, incoming.id]);
    bus.close();
    expect(remote).toBeNull();
  });
});
