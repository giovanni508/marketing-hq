import { afterEach, describe, expect, it, vi } from 'vitest';

const warmUp = vi.fn(async () => undefined);
const loadBackend = vi.fn(async () => ({ warmUp }));
vi.mock('./server-loader.ts', () => ({ loadBackend }));

const { register } = await import('./instrumentation.ts');

const ENV = ['NEXT_RUNTIME', 'HQ_MODE', 'HQ_TELEGRAM', 'NEXT_PHASE'] as const;
afterEach(() => {
  for (const k of ENV) vi.stubEnv(k, undefined as unknown as string);
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
const real = () => {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('HQ_MODE', 'simulated');
  vi.stubEnv('HQ_TELEGRAM', 'real');
};

describe('instrumentation', () => {
  it('con il bot vero avvia il runtime', async () => {
    real();
    await register();
    expect(warmUp).toHaveBeenCalledTimes(1);
  });

  it('durante `next build` non fa partire niente', async () => {
    real();
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    await register();
    expect(loadBackend).not.toHaveBeenCalled();
  });

  it('senza HQ_TELEGRAM=real o fuori dalla simulazione non fa niente', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('HQ_MODE', 'simulated');
    await register();
    real();
    vi.stubEnv('HQ_MODE', 'production');
    await register();
    expect(loadBackend).not.toHaveBeenCalled();
  });

  it('un guasto all’avvio è un avviso, non un’eccezione che ferma Next', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    real();
    loadBackend.mockRejectedValueOnce(new Error('modulo non trovato'));
    await expect(register()).resolves.toBeUndefined();
    warmUp.mockRejectedValueOnce(new Error('db giù'));
    await expect(register()).resolves.toBeUndefined();
    await new Promise((r) => setTimeout(r, 10));
    expect(warn.mock.calls.flat().join(' ')).toMatch(/modulo non trovato/);
    expect(warn.mock.calls.flat().join(' ')).toMatch(/db giù/);
  });
});
