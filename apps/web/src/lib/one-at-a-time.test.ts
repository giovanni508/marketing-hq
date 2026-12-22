import { describe, expect, it } from 'vitest';
import { oneAtATime } from './one-at-a-time';

/** Una lettura che finisce quando lo dice la prova. */
function slow() {
  const ends: (() => void)[] = [];
  return {
    read: () => new Promise<void>((resolve) => ends.push(resolve)),
    end: async () => {
      ends.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    },
    count: () => ends.length,
  };
}

describe('oneAtATime', () => {
  it('gli avvisi arrivati durante una lettura ne fanno partire una sola, dopo', async () => {
    let n = 0;
    const s = slow();
    const go = oneAtATime();
    const read = () => {
      n++;
      return s.read();
    };
    const first = go('a', read);
    void go('a', read);
    void go('a', read);
    expect(n).toBe(1);
    await s.end();
    expect(n).toBe(2);
    await s.end();
    await first;
    expect(n).toBe(2);
  });

  it('passando a un’altra conversazione non si aspetta quella di prima', async () => {
    const a = slow();
    const b = slow();
    const go = oneAtATime();
    void go('a', a.read);
    void go('b', b.read);
    expect([a.count(), b.count()]).toEqual([1, 1]);
  });

  it('una lettura fallita non blocca le successive', async () => {
    const go = oneAtATime();
    await expect(go('a', () => Promise.reject(new Error('rete')))).rejects.toThrow('rete');
    let ok = false;
    await go('a', async () => {
      ok = true;
    });
    expect(ok).toBe(true);
  });
});
