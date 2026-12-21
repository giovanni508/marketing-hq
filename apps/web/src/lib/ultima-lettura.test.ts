import { describe, expect, it } from 'vitest';
import { LatestRead } from './ultima-lettura';

/** Un risultato che arriva quando lo decide il test. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Letture accavallate (decisione 442). */
describe('LatestRead', () => {
  it('una lettura sola: passa i dati e dice che è andata', async () => {
    const seq = new LatestRead();
    const shown: string[] = [];
    const ok = await seq.run(
      async () => 'nuovo',
      (r) => r.ok && shown.push(r.data),
    );
    expect(ok).toBe(true);
    expect(shown).toEqual(['nuovo']);
  });

  it('vale l’ultima partita; la prima, superata, aspetta che arrivi l’ultima', async () => {
    const seq = new LatestRead();
    const shown: string[] = [];
    const apply = (r: { ok: boolean; data?: string }) => r.ok && shown.push(r.data as string);
    const first = deferred<string>();
    const second = deferred<string>();
    let firstDone = false;
    const a = seq
      .run(() => first.promise, apply)
      .then((v) => {
        firstDone = true;
        return v;
      });
    const b = seq.run(() => second.promise, apply);

    first.resolve('vecchio');
    await new Promise((r) => setTimeout(r, 0));
    // il dato vecchio non va a schermo e chi aspettava la prima non ha ancora finito
    expect(shown).toEqual([]);
    expect(firstDone).toBe(false);

    second.resolve('nuovo');
    expect(await b).toBe(true);
    expect(await a).toBe(true);
    expect(shown).toEqual(['nuovo']);
  });

  it('se l’ultima fallisce lo dice anche a chi aspettava', async () => {
    const seq = new LatestRead();
    const errors: unknown[] = [];
    const a = seq.run(
      async () => 'vecchio',
      () => undefined,
    );
    const b = seq.run(
      async () => {
        throw new Error('rete');
      },
      (r) => !r.ok && errors.push(r.error),
    );
    expect(await a).toBe(false);
    expect(await b).toBe(false);
    expect(errors).toHaveLength(1);
  });

  it('dopo cancel le letture in volo non toccano lo schermo', async () => {
    const seq = new LatestRead();
    const shown: string[] = [];
    const p = seq.run(
      async () => 'tardi',
      (r) => r.ok && shown.push(r.data),
    );
    seq.cancel();
    expect(await p).toBe(true);
    expect(shown).toEqual([]);
  });
});
