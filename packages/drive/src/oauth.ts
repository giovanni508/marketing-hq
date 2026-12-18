/**
 * OAuth 2.0 per app desktop (loopback + PKCE) e archiviazione dei token nel portachiavi di sistema.
 *
 * Configurazione dell'app OAuth su Google Cloud (progetto gratuito), scelta consigliata:
 * - Sales Process ha Google Workspace: tipo utente "Interno". Niente verifica Google, niente scadenza dei
 *   refresh token, accesso solo agli account dell'organizzazione.
 * - Altrimenti: "Esterno". In stato "Test" i refresh token scadono dopo 7 giorni e gli utenti vanno elencati a
 *   mano (max 100): inutilizzabile. La soluzione gratuita più stabile è pubblicare l'app "In produzione" senza
 *   chiedere la verifica: resta valido fino a 100 utenti, i token non scadono, e la schermata di consenso mostra
 *   l'avviso "app non verificata" (si prosegue da "Avanzate"). Lo scope `drive` è "ristretto": serve a leggere e
 *   scrivere in cartelle già esistenti (con `drive.file` si vedrebbero solo i file creati dall'app).
 */
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { drive as googleDrive } from '@googleapis/drive';
import { CodeChallengeMethod, type GenerateAuthUrlOpts, OAuth2Client } from 'google-auth-library';
import { DriveError } from './errors.ts';
import { GoogleDriveClient } from './google.ts';
import type { StoredGoogleTokens, TokenStore } from './tokens.ts';

export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;

/** Parte dell'API di `OAuth2Client` che usiamo: permette di simularla nei test. */
export interface OAuthClientLike {
  generateAuthUrl(opts: GenerateAuthUrlOpts): string;
  generateCodeVerifierAsync(): Promise<{ codeVerifier?: string; codeChallenge?: string }>;
  getToken(opts: { code: string; codeVerifier?: string }): Promise<{
    tokens: {
      refresh_token?: string | null;
      access_token?: string | null;
      expiry_date?: number | null;
      scope?: string | null;
    };
  }>;
}

export interface OAuthCredentials {
  clientId: string;
  /** Per le app desktop Google il "secret" non è riservato, ma il client lo richiede. */
  clientSecret: string;
}

export interface ConnectOptions extends OAuthCredentials {
  tokenStore: TokenStore;
  /** Chiave nel portachiavi: es. `<workspaceId>:<email>`. */
  account: string;
  /** Apre l'URL di consenso nel browser predefinito. */
  openUrl: (url: string) => void | Promise<void>;
  loginHint?: string;
  timeoutMs?: number;
  /** Solo per i test. */
  createClient?: (redirectUri: string) => OAuthClientLike;
}

const SUCCESS_HTML =
  '<!doctype html><meta charset="utf-8"><title>HQ Lab</title><body style="font-family:system-ui;padding:3rem"><h2>Google Drive collegato</h2><p>Puoi chiudere questa scheda e tornare a HQ Lab.</p></body>';

/** Flusso di consenso: server su 127.0.0.1 con porta casuale, `state` anti-CSRF, PKCE S256. */
export async function connectGoogleAccount(options: ConnectOptions): Promise<StoredGoogleTokens> {
  const state = randomBytes(24).toString('base64url');
  let resolveCode!: (code: string) => void;
  let rejectCode!: (e: Error) => void;
  const codePromise = new Promise<string>((res, rej) => {
    resolveCode = res;
    rejectCode = rej;
  });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/oauth2callback') {
      res.writeHead(404).end();
      return;
    }
    const fail = (status: number, msg: string) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(msg);
      rejectCode(new DriveError('auth', msg));
    };
    if (url.searchParams.get('state') !== state) return fail(400, 'Richiesta non valida (state diverso).');
    const err = url.searchParams.get('error');
    if (err) return fail(400, `Consenso negato: ${err}`);
    const code = url.searchParams.get('code');
    if (!code) return fail(400, 'Codice mancante.');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(SUCCESS_HTML);
    resolveCode(code);
  });
  await new Promise<void>((res, rej) => {
    server.once('error', rej);
    server.listen(0, '127.0.0.1', res);
  });
  codePromise.catch(() => {}); // evita "unhandled rejection" se il flusso fallisce prima di attendere il codice
  const timer = setTimeout(
    () => rejectCode(new DriveError('auth', 'tempo scaduto: consenso Google non completato')),
    options.timeoutMs ?? 5 * 60_000,
  );
  try {
    const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}/oauth2callback`;
    const client: OAuthClientLike =
      options.createClient?.(redirectUri) ??
      new OAuth2Client({ clientId: options.clientId, clientSecret: options.clientSecret, redirectUri });
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
    const url = client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [...GOOGLE_DRIVE_SCOPES],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      ...(options.loginHint ? { login_hint: options.loginHint } : {}),
    });
    await options.openUrl(url);
    const code = await codePromise;
    const { tokens } = await client.getToken({ code, ...(codeVerifier ? { codeVerifier } : {}) });
    if (!tokens.refresh_token)
      throw new DriveError(
        'auth',
        "Google non ha restituito il refresh token: revoca l'accesso di HQ Lab dal tuo account Google e riprova",
      );
    const stored: StoredGoogleTokens = {
      refresh_token: tokens.refresh_token,
      access_token: tokens.access_token ?? null,
      expiry_date: tokens.expiry_date ?? null,
      scope: tokens.scope ?? null,
    };
    await options.tokenStore.save(options.account, stored);
    return stored;
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

export interface LoadOptions extends OAuthCredentials {
  tokenStore: TokenStore;
  account: string;
}

/** Client OAuth pronto, con i token del portachiavi; salva i rinnovi automatici. */
export async function loadAuthorizedClient(options: LoadOptions): Promise<OAuth2Client> {
  const stored = await options.tokenStore.load(options.account);
  if (!stored)
    throw new DriveError('auth', 'Google Drive non è collegato: esegui il collegamento dalle Connessioni');
  const client = new OAuth2Client({ clientId: options.clientId, clientSecret: options.clientSecret });
  client.setCredentials({
    refresh_token: stored.refresh_token,
    access_token: stored.access_token ?? undefined,
    expiry_date: stored.expiry_date ?? undefined,
    scope: stored.scope ?? undefined,
  });
  client.on('tokens', (t) => {
    const merged: StoredGoogleTokens = {
      ...stored,
      access_token: t.access_token ?? stored.access_token ?? null,
      expiry_date: t.expiry_date ?? stored.expiry_date ?? null,
      refresh_token: t.refresh_token ?? stored.refresh_token,
    };
    void options.tokenStore.save(options.account, merged);
  });
  return client;
}

/** Scollega: cancella i token dal portachiavi. */
export function disconnectGoogleAccount(tokenStore: TokenStore, account: string): Promise<void> {
  return tokenStore.clear(account);
}

/** Crea il client Drive reale per l'account collegato. */
export async function createGoogleDriveClient(options: LoadOptions): Promise<GoogleDriveClient> {
  const auth = await loadAuthorizedClient(options);
  return new GoogleDriveClient({ drive: googleDrive({ version: 'v3', auth: auth as never }) });
}
