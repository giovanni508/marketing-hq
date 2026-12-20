import { assertNotServiceRoleKey } from '@hq/db';

/**
 * Configurazione PUBBLICA dell'app impacchettata. Si legge al momento della build dalle variabili d'ambiente del
 * workflow e si scrive in `config.json` dentro il pacchetto (mai nel repository). Sono valori che per un'app desktop
 * non sono riservati: indirizzo di Supabase, chiave publishable, indirizzo dell'app web, client OAuth Google di tipo
 * "desktop". Nessun token, nessuna chiave service role.
 */
export interface AppConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
  appUrl: string;
  googleClientId: string;
  googleClientSecret: string;
}

/** Nomi delle variabili d'ambiente della build (gli stessi di `.env.local` del repository). */
export const BUILD_ENV = {
  supabaseUrl: 'SUPABASE_URL',
  supabaseAnonKey: 'SUPABASE_ANON_KEY',
  appUrl: 'HQ_APP_URL',
  googleClientId: 'HQ_GOOGLE_OAUTH_CLIENT_ID',
  googleClientSecret: 'HQ_GOOGLE_OAUTH_CLIENT_SECRET',
} as const satisfies Record<keyof AppConfig, string>;

export class AppConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`configurazione dell'app non valida: ${problems.join('; ')}`);
    this.name = 'AppConfigError';
    this.problems = problems;
  }
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Indirizzo https (http solo per localhost, per le prove). Restituisce il problema o null. */
function urlProblem(name: string, value: string): string | null {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return `${name} non è un indirizzo valido`;
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalHost(u.hostname)))
    return `${name} deve iniziare con https://`;
  if (u.username || u.password) return `${name} non deve contenere credenziali`;
  return null;
}

/**
 * Controlla e normalizza la configurazione. Rifiuta una chiave service role (JWT con ruolo `service_role` o
 * `sb_secret_…`) come fa il runner, indirizzi non https e un client OAuth che non somiglia a uno di Google.
 */
export function validateAppConfig(raw: Partial<Record<keyof AppConfig, unknown>>): AppConfig {
  const problems: string[] = [];
  const get = (key: keyof AppConfig): string => {
    const v = raw[key];
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) problems.push(`manca ${BUILD_ENV[key]}`);
    return s;
  };
  const c: AppConfig = {
    supabaseUrl: get('supabaseUrl').replace(/\/+$/, ''),
    supabaseAnonKey: get('supabaseAnonKey'),
    appUrl: get('appUrl').replace(/\/+$/, ''),
    googleClientId: get('googleClientId'),
    googleClientSecret: get('googleClientSecret'),
  };
  if (c.supabaseUrl) {
    const p = urlProblem(BUILD_ENV.supabaseUrl, c.supabaseUrl);
    if (p) problems.push(p);
  }
  if (c.appUrl) {
    const p = urlProblem(BUILD_ENV.appUrl, c.appUrl);
    if (p) problems.push(p);
  }
  if (c.supabaseAnonKey) {
    try {
      assertNotServiceRoleKey(c.supabaseAnonKey);
    } catch {
      problems.push(
        `${BUILD_ENV.supabaseAnonKey} è una chiave service role: nel computer serve solo la chiave publishable`,
      );
    }
  }
  if (c.googleClientId && !/\.apps\.googleusercontent\.com$/.test(c.googleClientId))
    problems.push(
      `${BUILD_ENV.googleClientId} non somiglia a un client OAuth di Google (…apps.googleusercontent.com)`,
    );
  if (problems.length > 0) throw new AppConfigError(problems);
  return c;
}

/** Dalle variabili d'ambiente della build. Un nome alternativo `NEXT_PUBLIC_…` vale come in `.env.local`. */
export function appConfigFromEnv(env: Record<string, string | undefined>): AppConfig {
  return validateAppConfig({
    supabaseUrl: env[BUILD_ENV.supabaseUrl] ?? env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: env[BUILD_ENV.supabaseAnonKey] ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    appUrl: env[BUILD_ENV.appUrl],
    googleClientId: env[BUILD_ENV.googleClientId],
    googleClientSecret: env[BUILD_ENV.googleClientSecret],
  });
}

/** Il file `config.json` del pacchetto. */
export function serializeAppConfig(c: AppConfig): string {
  return `${JSON.stringify({ version: 1, ...c }, null, 2)}\n`;
}

/** Legge e ricontrolla `config.json` all'avvio (se qualcuno l'ha toccato a mano, l'app lo rifiuta). */
export function parseAppConfigFile(text: string): AppConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AppConfigError(['config.json non è JSON valido']);
  }
  if (typeof raw !== 'object' || raw === null || (raw as { version?: unknown }).version !== 1)
    throw new AppConfigError(['config.json: versione non riconosciuta']);
  return validateAppConfig(raw as Partial<Record<keyof AppConfig, unknown>>);
}
