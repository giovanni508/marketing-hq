import type { Id } from '../contracts/common.ts';
import { DEFAULT_TIME_ZONE } from '../defaults/time.ts';
import type { PushMember, PushPreferences } from './types.ts';

/**
 * Chi riceve cosa. Stesse regole dei permessi del DB (`private.can_operate`, `drafts_guard`):
 * - **bozza da decidere**: il Capo; il Manager assegnato al cliente solo se la bozza NON richiede il Capo
 *   (spesa o pubblicazione); mai Operatore e Viewer, che non possono decidere;
 * - **domande e problemi degli agenti**: chi opera sul cliente (Capo; Manager e Operatore assegnati; senza cliente,
 *   tutti tranne il Viewer);
 * - **menzione**: solo la persona menzionata, se è nel workspace e non è chi ha scritto;
 * - **ordine a Zeno**: solo chi l'ha lanciato.
 */
const isOperator = (m: PushMember, clientId: Id | null): boolean =>
  m.role === 'capo' ||
  ((m.role === 'manager' || m.role === 'operatore') &&
    (clientId === null || m.assignedClientIds.includes(clientId)));

export function draftDeciders(
  members: readonly PushMember[],
  clientId: Id | null,
  requiresCapo: boolean,
): Id[] {
  return members
    .filter(
      (m) =>
        m.role === 'capo' ||
        (m.role === 'manager' &&
          !requiresCapo &&
          (clientId === null || m.assignedClientIds.includes(clientId))),
    )
    .map((m) => m.userId);
}

export function alertAudience(
  members: readonly PushMember[],
  clientId: Id | null,
  authorUserId?: Id | null,
): Id[] {
  return members.filter((m) => isOperator(m, clientId) && m.userId !== authorUserId).map((m) => m.userId);
}

export function mentionAudience(
  members: readonly PushMember[],
  mentionedUserIds: readonly Id[],
  authorUserId: Id | null,
): Id[] {
  const set = new Set(mentionedUserIds);
  return members.filter((m) => set.has(m.userId) && m.userId !== authorUserId).map((m) => m.userId);
}

/** Chi ha lanciato l'ordine, se è ancora nel workspace e può ancora operare sul cliente (assegnazione tolta = niente avviso). */
export function orderAudience(
  members: readonly PushMember[],
  launchedBy: Id | null,
  clientId: Id | null,
): Id[] {
  return launchedBy && members.some((m) => m.userId === launchedBy && isOperator(m, clientId))
    ? [launchedBy]
    : [];
}

/**
 * Lavoro non partito (nessun computer idoneo): chi lo ha lanciato, se è ancora nel workspace e può operare sul cliente;
 * per i job senza lanciatore (programmati, di sistema) o con lanciatore che non può più operare, i Capi.
 */
export function jobExpiredAudience(
  members: readonly PushMember[],
  launchedBy: Id | null,
  clientId: Id | null,
): Id[] {
  const launcher = orderAudience(members, launchedBy, clientId);
  return launcher.length > 0 ? launcher : members.filter((m) => m.role === 'capo').map((m) => m.userId);
}

/** Ora (0-23) in un fuso. */
export function hourIn(date: Date, timeZone: string = DEFAULT_TIME_ZONE): number {
  const h = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(date)
    .find((p) => p.type === 'hour')?.value;
  return Number(h ?? 0) % 24;
}

/** Silenzio notturno: dalle `quietFrom` alle `quietTo` (anche a cavallo della mezzanotte). Uguali = nessun silenzio. */
export function inQuietHours(
  prefs: Pick<PushPreferences, 'quietEnabled' | 'quietFrom' | 'quietTo'>,
  now: Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): boolean {
  if (!prefs.quietEnabled || prefs.quietFrom === prefs.quietTo) return false;
  const h = hourIn(now, timeZone);
  return prefs.quietFrom < prefs.quietTo
    ? h >= prefs.quietFrom && h < prefs.quietTo
    : h >= prefs.quietFrom || h < prefs.quietTo;
}
