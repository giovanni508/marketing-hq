import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseDataMode } from './provider.tsx';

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
