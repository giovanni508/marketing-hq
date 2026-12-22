import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseDataMode, isDefinitive } from './provider.tsx';
import { DataError } from './types.ts';

describe('chooseDataMode (decisione 220)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('senza Supabase vale NEXT_PUBLIC_HQ_DATA (la demo di ripiego su Vercel)', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
    vi.stubEnv('NEXT_PUBLIC_HQ_DATA', 'fixture');
    expect(chooseDataMode()).toBe('fixture');
  });

  it('con Supabase configurato i dati sono sempre quelli veri: la demo automatica non vale', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake-ref.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_x');
    vi.stubEnv('NEXT_PUBLIC_HQ_DATA', 'fixture');
    expect(chooseDataMode()).toBe('backend');
  });
});

describe('rilettura silenziosa che fallisce', () => {
  it('un attimo di rete lascia i dati che ci sono; ciò che non esiste più o non si può vedere si dice', () => {
    expect(isDefinitive(new DataError('offline', 'rete'))).toBe(false);
    expect(isDefinitive(new Error('fetch failed'))).toBe(false);
    expect(isDefinitive(new DataError('not_found', 'x'))).toBe(true);
    expect(isDefinitive(new DataError('forbidden', 'x'))).toBe(true);
  });
});
