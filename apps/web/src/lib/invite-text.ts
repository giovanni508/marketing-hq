import type { MemberRole } from '@hq/core/browser';

const ROLE_WORD: Record<MemberRole, string> = {
  capo: 'Capo',
  manager: 'Manager',
  operatore: 'Operatore',
  viewer: 'Viewer (sola lettura)',
};

/**
 * Il messaggio da mandare a mano alla persona invitata (decisione 219, 277): HQ non manda nessuna email, quindi il Capo
 * copia questo testo e lo spedisce come preferisce. Niente link con codici: la persona entra con l'email invitata.
 */
export function inviteMessage(input: {
  name?: string | null;
  email: string;
  role: MemberRole;
  workspaceName: string;
  appUrl: string;
  expiresAt?: string | null;
}): string {
  const first = input.name?.trim().split(/\s+/)[0];
  const until = input.expiresAt
    ? ` L'invito vale fino al ${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'Europe/Rome' }).format(new Date(input.expiresAt))}.`
    : '';
  return [
    `Ciao${first ? ` ${first}` : ''}, ti ho invitato in ${input.workspaceName} su HQ Lab come ${ROLE_WORD[input.role]}.`,
    `Apri ${input.appUrl} ed entra con Google oppure con il link che ti arriva via email, usando questo indirizzo: ${input.email}.${until}`,
  ].join('\n');
}

/** Quanto manca alla scadenza, in italiano semplice; `null` se è già scaduto. */
export function inviteExpiry(expiresAt: string, nowMs: number): { label: string; expired: boolean } {
  const ms = new Date(expiresAt).getTime() - nowMs;
  if (ms <= 0) return { label: 'Scaduto: revocalo e rifallo', expired: true };
  const days = Math.ceil(ms / 86_400_000);
  if (days <= 1) return { label: 'Scade oggi', expired: false };
  return { label: `Scade fra ${days} giorni`, expired: false };
}
