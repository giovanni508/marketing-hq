/** `HQ_APP_URL`; vuoto o spazi (come lascia `.env.example` copiato) = il default locale. */
export const appUrlFromEnv = (env: Record<string, string | undefined>): string =>
  env.HQ_APP_URL?.trim() || 'http://localhost:3100';
