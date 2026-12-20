import type { HqStore, Id, MemberRole } from '@hq/core';
import type { TokenStore } from '@hq/drive';
import { DRIVE_CLIENT_MISSING_MESSAGE, type GoogleOauthClient, resolveDriveClient } from './drive-client.ts';

/** Un'agenzia della persona, come la elenca `workspaces.listMine()`. */
export interface DriveAgency {
  id: Id;
  slug: string;
  name: string;
  role?: MemberRole;
}

export interface DriveCommandDeps {
  store: Pick<HqStore, 'driveClients'>;
  tokens: TokenStore;
  /** Ripiego: il client di `.env.local`. */
  fallback: () => GoogleOauthClient | null;
  /** Il consenso Google nel browser; salva i token nel portachiavi con `account` = id agenzia. */
  connect: (options: GoogleOauthClient & { account: string }) => Promise<unknown>;
  out: (line: string) => void;
}

/**
 * `drive login --agenzia <slug>`: collega Google Drive con il client dell'agenzia (letto con la RPC), o con il ripiego di
 * `.env.local`. Mai valori del client nell'output. Codice di uscita: 0 collegato, 2 nessun client.
 */
export async function driveLogin(deps: DriveCommandDeps, agency: DriveAgency): Promise<number> {
  const resolved = await resolveDriveClient({
    store: deps.store,
    workspaceId: agency.id,
    fallback: deps.fallback,
    onLog: deps.out,
  });
  if (!resolved) {
    deps.out(DRIVE_CLIENT_MISSING_MESSAGE);
    deps.out(
      'Quando lo ha fatto, rilancia questo comando. (In alternativa, un client tuo in .env.local: HQ_GOOGLE_OAUTH_CLIENT_ID e HQ_GOOGLE_OAUTH_CLIENT_SECRET.)',
    );
    return 2;
  }
  deps.out(
    resolved.source === 'agency'
      ? `Collego il Google Drive di ${agency.name} con il client dell'agenzia: scegli l'account Google di QUELL'agenzia.`
      : `L'agenzia ${agency.name} non ha un client Google: uso quello di ripiego di .env.local. Scegli l'account Google di QUELL'agenzia.`,
  );
  await deps.connect({ ...resolved.oauth, account: agency.id });
  deps.out(`Google Drive collegato per ${agency.name} (solo per questa agenzia).`);
  return 0;
}

export type DriveLinkState = 'collegato' | 'da-collegare' | 'manca-client';

/** Stato di Drive per un'agenzia: collegato (token nel portachiavi), da collegare (client sì, token no), manca il client. */
export async function driveStateOf(deps: DriveCommandDeps, agency: DriveAgency): Promise<DriveLinkState> {
  const resolved = await resolveDriveClient({
    store: deps.store,
    workspaceId: agency.id,
    fallback: deps.fallback,
  });
  if (!resolved) return 'manca-client';
  return (await deps.tokens.load(agency.id)) ? 'collegato' : 'da-collegare';
}

const STATE_TEXT: Record<DriveLinkState, string> = {
  collegato: 'Google Drive collegato',
  'da-collegare': 'Google Drive da collegare',
  'manca-client': `Google Drive non configurato (${DRIVE_CLIENT_MISSING_MESSAGE})`,
};

/**
 * `drive stato [--agenzia <slug>]`: per ogni agenzia (il Viewer no: non usa Drive) dice se Drive è collegato.
 * Con `perScript` una riga per agenzia, `hq-drive|slug|nome|client si/no|stato`, che lo script di `/collega.ps1` legge.
 */
export async function driveStatus(
  deps: DriveCommandDeps,
  agencies: readonly DriveAgency[],
  options: { perScript?: boolean } = {},
): Promise<number> {
  for (const a of agencies) {
    if (a.role === 'viewer') continue;
    const state = await driveStateOf(deps, a);
    if (options.perScript) {
      const name = a.name.replace(/[|\r\n]/g, ' ');
      deps.out(`hq-drive|${a.slug}|${name}|${state === 'manca-client' ? 'no' : 'si'}|${state}`);
    } else deps.out(`- ${a.slug}: ${a.name}: ${STATE_TEXT[state]}`);
  }
  return 0;
}
