import type { HqStore, Id } from '@hq/core';

/** Client OAuth Google (di tipo "App desktop") con cui si collega Drive. */
export interface GoogleOauthClient {
  clientId: string;
  clientSecret: string;
}

/** Cosa si dice a chi non ha né il client dell'agenzia né quello di ripiego in `.env.local`. */
export const DRIVE_CLIENT_MISSING_MESSAGE =
  "Il Capo deve configurare Google Drive dell'agenzia nella pagina Team.";

/** Da dove viene il client usato: quello dell'agenzia (preferito) o il ripiego di `.env.local`. */
export type DriveClientSource = 'agency' | 'env';

export interface ResolvedDriveClient {
  oauth: GoogleOauthClient;
  source: DriveClientSource;
}

export interface ResolveDriveClientOptions {
  store: Pick<HqStore, 'driveClients'>;
  workspaceId: Id;
  /** Ripiego: il client di `.env.local` (o della build dell'app). */
  fallback: () => GoogleOauthClient | null;
  /** Righe di log: mai valori del client, solo il motivo. */
  onLog?: (line: string) => void;
}

/**
 * Il client Google per un'agenzia: prima quello che il Capo ha configurato (RPC `get_workspace_drive_client`, solo per
 * chi opera), poi il ripiego di `.env.local`. Se la RPC non risponde o nega (Viewer, rete) si va sul ripiego. I valori
 * non entrano mai in log, chat o `connector_status`.
 */
export async function resolveDriveClient(o: ResolveDriveClientOptions): Promise<ResolvedDriveClient | null> {
  try {
    const fromAgency = await o.store.driveClients.credentials(o.workspaceId);
    if (fromAgency?.clientId && fromAgency.clientSecret) return { oauth: fromAgency, source: 'agency' };
  } catch (e) {
    o.onLog?.(
      `Drive: non riesco a leggere il client dell'agenzia (${errorKind(e)}): provo il ripiego di .env.local`,
    );
  }
  const env = o.fallback();
  return env ? { oauth: env, source: 'env' } : null;
}

/** Solo il tipo di errore, mai il testo (potrebbe contenere valori). */
function errorKind(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? `codice ${code}` : 'errore';
}
