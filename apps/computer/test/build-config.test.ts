import { describe, expect, it } from 'vitest';
import {
  AppConfigError,
  appConfigFromEnv,
  parseAppConfigFile,
  serializeAppConfig,
  validateAppConfig,
} from '../src/build-config.ts';

const ENV = {
  SUPABASE_URL: 'https://abc.supabase.co/',
  SUPABASE_ANON_KEY: 'sb_publishable_xyz',
  HQ_APP_URL: 'https://hq.example.it/',
  HQ_GOOGLE_OAUTH_CLIENT_ID: '123-abc.apps.googleusercontent.com',
  HQ_GOOGLE_OAUTH_CLIENT_SECRET: 'GOCSPX-desktop',
};

function jwt(role: string): string {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'HS256' })}.${b({ role })}.firma`;
}

describe('configurazione di build dell app', () => {
  it('legge le variabili pubbliche e toglie la barra finale degli indirizzi', () => {
    const c = appConfigFromEnv(ENV);
    expect(c.supabaseUrl).toBe('https://abc.supabase.co');
    expect(c.appUrl).toBe('https://hq.example.it');
    expect(c.googleClientId).toMatch(/googleusercontent/);
  });

  it('elenca tutto ciò che manca, per nome di variabile', () => {
    try {
      appConfigFromEnv({});
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppConfigError);
      const p = (e as AppConfigError).problems.join('|');
      for (const n of [
        'SUPABASE_URL',
        'SUPABASE_ANON_KEY',
        'HQ_APP_URL',
        'HQ_GOOGLE_OAUTH_CLIENT_ID',
        'HQ_GOOGLE_OAUTH_CLIENT_SECRET',
      ])
        expect(p).toContain(n);
    }
  });

  it('rifiuta una chiave service role (sb_secret_ e JWT con ruolo service_role)', () => {
    expect(() => appConfigFromEnv({ ...ENV, SUPABASE_ANON_KEY: 'sb_secret_abc' })).toThrow(/service role/);
    expect(() => appConfigFromEnv({ ...ENV, SUPABASE_ANON_KEY: jwt('service_role') })).toThrow(
      /service role/,
    );
    expect(appConfigFromEnv({ ...ENV, SUPABASE_ANON_KEY: jwt('anon') }).supabaseAnonKey).toContain('.');
  });

  it('accetta solo https (http solo per localhost) e niente credenziali nell indirizzo', () => {
    expect(() => appConfigFromEnv({ ...ENV, SUPABASE_URL: 'http://abc.supabase.co' })).toThrow(/https/);
    expect(() => appConfigFromEnv({ ...ENV, HQ_APP_URL: 'https://u:p@hq.example.it' })).toThrow(
      /credenziali/,
    );
    expect(() => appConfigFromEnv({ ...ENV, HQ_APP_URL: 'non un indirizzo' })).toThrow(/valido/);
    expect(appConfigFromEnv({ ...ENV, HQ_APP_URL: 'http://localhost:3000' }).appUrl).toBe(
      'http://localhost:3000',
    );
  });

  it('il client OAuth deve somigliare a uno di Google', () => {
    expect(() => appConfigFromEnv({ ...ENV, HQ_GOOGLE_OAUTH_CLIENT_ID: 'abc' })).toThrow(/Google/);
  });

  it('il file config.json fa il giro e non contiene token', () => {
    const text = serializeAppConfig(appConfigFromEnv(ENV));
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toMatch(/token|password|service/i);
    expect(parseAppConfigFile(text)).toEqual(appConfigFromEnv(ENV));
  });

  it('un config.json manomesso (service role, versione, JSON rotto) viene rifiutato all avvio', () => {
    const good = JSON.parse(serializeAppConfig(appConfigFromEnv(ENV)));
    expect(() => parseAppConfigFile(JSON.stringify({ ...good, supabaseAnonKey: 'sb_secret_x' }))).toThrow(
      /service role/,
    );
    expect(() => parseAppConfigFile(JSON.stringify({ ...good, version: 2 }))).toThrow(/versione/);
    expect(() => parseAppConfigFile('{')).toThrow(/JSON/);
  });

  it('validateAppConfig ignora campi estranei (non finiscono nella configurazione)', () => {
    const c = validateAppConfig({
      supabaseUrl: 'https://a.supabase.co',
      supabaseAnonKey: 'sb_publishable_1',
      appUrl: 'https://hq.it',
      googleClientId: 'x.apps.googleusercontent.com',
      googleClientSecret: 's',
      token: 'segreto',
    } as never);
    expect(Object.keys(c).sort()).toEqual(
      ['appUrl', 'googleClientId', 'googleClientSecret', 'supabaseAnonKey', 'supabaseUrl'].sort(),
    );
  });
});
