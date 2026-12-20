import type { DriveClient, Id } from '@hq/core';
import type { TokenStore } from '@hq/drive';

/** Account del vecchio token Drive unico del computer (prima della separazione per agenzia). */
export const LEGACY_DRIVE_ACCOUNT = 'default';

export interface DriveResolverOptions {
  tokens: TokenStore;
  /** Crea il client Drive per l'account indicato (nei test: un finto). */
  create: (account: string) => DriveClient | Promise<DriveClient>;
  /** Client OAuth disponibile per questa agenzia (il suo, o il ripiego)? Se no, nessun Drive. */
  oauthConfigured: (workspaceId: Id) => boolean | Promise<boolean>;
  /** Quante agenzie serve questo computer (abilitate): il vecchio token vale solo se è una. */
  servedCount: () => number;
  onLog?: (line: string) => void;
}

/**
 * Drive per agenzia: il token si salva e si legge con account = id dell'agenzia. Il vecchio token `default` si usa
 * solo se il computer serve una sola agenzia, e subito dopo si migra (copiato sotto l'id, poi tolto): con due agenzie
 * non si sa di chi sia, quindi non si usa mai.
 */
export function createDriveResolver(o: DriveResolverOptions) {
  const driveFor = async (workspaceId: Id): Promise<DriveClient | null> => {
    if (!(await o.oauthConfigured(workspaceId))) return null;
    if (await o.tokens.load(workspaceId)) return await o.create(workspaceId);
    const legacy = await o.tokens.load(LEGACY_DRIVE_ACCOUNT);
    if (!legacy) return null;
    if (o.servedCount() !== 1) {
      o.onLog?.(
        'Drive: esiste un vecchio collegamento unico ma questo computer serve più agenzie: rifai il login con "pnpm hq:computer drive login --agenzia <slug>" per ciascuna.',
      );
      return null;
    }
    await o.tokens.save(workspaceId, legacy);
    await o.tokens.clear(LEGACY_DRIVE_ACCOUNT);
    o.onLog?.("Drive: il vecchio collegamento è stato assegnato a quest'unica agenzia (migrato).");
    return await o.create(workspaceId);
  };
  /** C'è un client OAuth utilizzabile per questa agenzia? */
  const hasClient = async (workspaceId: Id): Promise<boolean> =>
    Boolean(await o.oauthConfigured(workspaceId));
  /** Stato del collegamento per la spia dei connettori. */
  const hasToken = async (workspaceId: Id): Promise<boolean> => (await o.tokens.load(workspaceId)) !== null;
  /**
   * Spia di Drive per un'agenzia: collegato (il Drive è vivo), scaduto (client e token ci sono ma il Drive non parte:
   * `needs_auth`), da collegare (client sì, token no: `missing`) o client non configurato (`not_configured`).
   */
  const authState = async (
    workspaceId: Id,
    connected: boolean,
  ): Promise<'connected' | 'needs_auth' | 'missing' | 'not_configured'> => {
    if (connected) return 'connected';
    if (!(await hasClient(workspaceId))) return 'not_configured';
    return (await hasToken(workspaceId)) ? 'needs_auth' : 'missing';
  };
  return { driveFor, hasToken, hasClient, authState };
}
