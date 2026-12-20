import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BrowserGuardState, EMPTY_BROWSER_STATE } from './browser-rules.ts';

/** File dello stato del browser nella cartella della guardia (accanto a `policy.json`). */
export const BROWSER_STATE_FILE = 'browser-state.json';
const LOCK_DIR = 'browser-state.lock';

export function readBrowserState(dir: string): BrowserGuardState {
  try {
    const s = JSON.parse(readFileSync(join(dir, BROWSER_STATE_FILE), 'utf8')) as Partial<BrowserGuardState>;
    return {
      url: typeof s.url === 'string' ? s.url : null,
      text: typeof s.text === 'string' ? s.text : '',
      nextStep: typeof s.nextStep === 'number' ? s.nextStep : 0,
      stopped: typeof s.stopped === 'string' ? s.stopped : null,
      snapshot: typeof s.snapshot === 'string' ? s.snapshot : '',
      navigated: s.navigated === true,
    };
  } catch {
    return { ...EMPTY_BROWSER_STATE };
  }
}

/**
 * Legge, modifica e riscrive lo stato in mutua esclusione: Claude Code può lanciare più hook insieme (chiamate in
 * parallelo) e due `pre` non devono ammettere lo stesso passo del piano. Blocco = creazione atomica di una cartella.
 */
export function updateBrowserState<T>(
  dir: string,
  fn: (state: BrowserGuardState) => { state: BrowserGuardState; result: T },
): T {
  const lock = join(dir, LOCK_DIR);
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      if (Date.now() > deadline) throw new Error('stato del browser occupato: chiamata bloccata');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    const out = fn(readBrowserState(dir));
    writeFileSync(join(dir, BROWSER_STATE_FILE), JSON.stringify(out.state), { mode: 0o600 });
    return out.result;
  } finally {
    rmdirSync(lock);
  }
}
