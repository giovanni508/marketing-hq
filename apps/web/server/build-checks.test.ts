import { describe, expect, it } from 'vitest';
import {
  assertPublicSupabaseKey,
  jwtRoleOf,
  looksLikeServiceRoleKey,
  TRACING_EXCLUDES,
} from '../build-checks.mjs';

const jwt = (role: string) =>
  `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.firma`;

describe('controlli della build', () => {
  it('riconosce service role e secret key, non la chiave pubblica', () => {
    expect(jwtRoleOf(jwt('service_role'))).toBe('service_role');
    expect(looksLikeServiceRoleKey(jwt('service_role'))).toBe(true);
    expect(looksLikeServiceRoleKey('sb_secret_abcdef')).toBe(true);
    expect(looksLikeServiceRoleKey(jwt('anon'))).toBe(false);
    expect(looksLikeServiceRoleKey('sb_publishable_abcdef')).toBe(false);
    expect(looksLikeServiceRoleKey('non-un-jwt')).toBe(false);
    expect(looksLikeServiceRoleKey(undefined)).toBe(false);
  });

  it('la build fallisce con un messaggio chiaro se la chiave pubblica è segreta', () => {
    expect(() => assertPublicSupabaseKey({ NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt('service_role') })).toThrow(
      /chiave SEGRETA.*browser.*publishable/s,
    );
    expect(() => assertPublicSupabaseKey({ NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_secret_x' })).toThrow(
      /SEGRETA/,
    );
    expect(() => assertPublicSupabaseKey({ NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt('anon') })).not.toThrow();
    expect(() => assertPublicSupabaseKey({})).not.toThrow();
  });

  it('la funzione /api/hq non porta il simulatore né i test', () => {
    const list = TRACING_EXCLUDES['/api/hq/**'] ?? [];
    for (const piece of ['runtime.ts', '.test.ts', 'pglite', 'packages/runtime'])
      expect(
        list.some((g) => g.includes(piece)),
        piece,
      ).toBe(true);
  });
});
