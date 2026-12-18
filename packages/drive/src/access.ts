import type { DriveClient } from '@hq/core';
import type { ShareableDriveClient } from './types.ts';

export interface TeamMemberRef {
  displayName: string;
  email: string;
}

export interface SharingProposal {
  folderId: string;
  emails: string[];
  role: 'writer';
  /** Frase pronta per la UI. */
  message: string;
}

export interface AccessReport {
  folderId: string;
  withAccess: TeamMemberRef[];
  missing: TeamMemberRef[];
  ok: boolean;
  /** Presente solo se qualcuno non ha accesso. */
  proposal: SharingProposal | null;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`;
}

/** Verifica chi del team vede la cartella e, per chi non la vede, propone la condivisione. */
export async function checkMembersAccess(
  drive: Pick<DriveClient, 'checkAccess'>,
  folderId: string,
  members: TeamMemberRef[],
): Promise<AccessReport> {
  const results = await drive.checkAccess(
    folderId,
    members.map((m) => m.email),
  );
  const has = new Map(results.map((r) => [r.email.toLowerCase(), r.hasAccess]));
  const withAccess = members.filter((m) => has.get(m.email.toLowerCase()) === true);
  const missing = members.filter((m) => has.get(m.email.toLowerCase()) !== true);
  return {
    folderId,
    withAccess,
    missing,
    ok: missing.length === 0,
    proposal:
      missing.length === 0
        ? null
        : {
            folderId,
            emails: missing.map((m) => m.email),
            role: 'writer',
            message: `${joinNames(missing.map((m) => m.displayName))} ${missing.length === 1 ? 'non ha' : 'non hanno'} accesso alla cartella del cliente: condividerla?`,
          },
  };
}

/** Applica la proposta (dopo la conferma di una persona abilitata). */
export async function applySharingProposal(
  drive: ShareableDriveClient,
  proposal: SharingProposal,
): Promise<void> {
  await drive.shareFolder(proposal.folderId, proposal.emails, { role: proposal.role });
}
