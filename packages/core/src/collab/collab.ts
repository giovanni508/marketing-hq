import {
  type ActivityEvent,
  type Draft,
  type Id,
  PRESENCE_ONLINE_SECONDS,
  type Presence,
} from '../contracts/index.ts';
import type { HqStore } from '../store/extensions.ts';

/** Lock morbido sulle bozze: dura poco e si rinnova finché la persona sta scrivendo. */
export const DRAFT_LOCK_SECONDS = 90;

export function isOnline(p: Pick<Presence, 'lastSeenAt'>, now: Date = new Date()): boolean {
  return now.getTime() - new Date(p.lastSeenAt).getTime() <= PRESENCE_ONLINE_SECONDS * 1000;
}

export interface WhoIsHere {
  userId: Id;
  clientId: Id | null;
  view: string | null;
  editingDraftId: Id | null;
}

/**
 * Presenza e lock morbido sulle bozze, sopra il DataStore.
 * Su Supabase si può affiancare Realtime Presence; la tabella `presence` resta lo stato persistente.
 */
export class Collaboration {
  private readonly store: HqStore;
  private readonly workspaceId: Id;
  private readonly userId: Id;
  private readonly deviceId: Id | null;

  constructor(store: HqStore, ctx: { workspaceId: Id; userId: Id; deviceId: Id | null }) {
    this.store = store;
    this.workspaceId = ctx.workspaceId;
    this.userId = ctx.userId;
    this.deviceId = ctx.deviceId;
  }

  /** "Filippo sta guardando questo cliente": da chiamare al cambio di schermata e come battito (ogni ~20 s). */
  setViewing(clientId: Id | null, view: string | null): Promise<Presence> {
    return this.store.collaboration.upsertPresence({
      workspaceId: this.workspaceId,
      userId: this.userId,
      deviceId: this.deviceId,
      clientId,
      view,
      editingDraftId: null,
    });
  }

  /** Chi è online adesso (escluso chi chiama), opzionalmente su un cliente. */
  async othersOnline(options: { clientId?: Id; now?: Date } = {}): Promise<WhoIsHere[]> {
    const list = await this.store.collaboration.listPresence(
      this.workspaceId,
      options.clientId ? { clientId: options.clientId } : {},
    );
    const seen = new Map<Id, WhoIsHere>();
    for (const p of list) {
      if (p.userId === this.userId || !isOnline(p, options.now)) continue;
      if (!seen.has(p.userId))
        seen.set(p.userId, {
          userId: p.userId,
          clientId: p.clientId,
          view: p.view,
          editingDraftId: p.editingDraftId,
        });
    }
    return [...seen.values()];
  }

  /**
   * Prende il lock morbido: se un'altra persona la sta modificando lancia un errore con il nome di chi la tiene.
   * Il lock scade da solo (`DRAFT_LOCK_SECONDS`): un computer che si spegne non blocca nessuno.
   */
  async beginEditing(draftId: Id): Promise<Draft> {
    const draft = await this.store.drafts.lock(draftId, DRAFT_LOCK_SECONDS);
    await this.store.collaboration.upsertPresence({
      workspaceId: this.workspaceId,
      userId: this.userId,
      deviceId: this.deviceId,
      clientId: draft.clientId,
      view: 'approvazioni',
      editingDraftId: draftId,
    });
    return draft;
  }

  /** Rinnova il lock mentre la persona scrive. */
  renewEditing(draftId: Id): Promise<Draft> {
    return this.store.drafts.lock(draftId, DRAFT_LOCK_SECONDS);
  }

  async endEditing(draftId: Id): Promise<Draft> {
    const draft = await this.store.drafts.unlock(draftId);
    await this.store.collaboration.upsertPresence({
      workspaceId: this.workspaceId,
      userId: this.userId,
      deviceId: this.deviceId,
      clientId: draft.clientId,
      view: 'approvazioni',
      editingDraftId: null,
    });
    return draft;
  }

  /** Chi sta modificando una bozza adesso (da `drafts.locked_by`), con il nome da mostrare ("Michele sta modificando"). */
  async whoIsEditing(
    draftId: Id,
    now: Date = new Date(),
  ): Promise<{ userId: Id; displayName: string } | null> {
    const draft = await this.store.drafts.get(draftId);
    if (!draft?.lockedBy || !draft.lockedUntil || new Date(draft.lockedUntil) <= now) return null;
    const members = await this.store.workspaces.listMembers(this.workspaceId);
    return {
      userId: draft.lockedBy,
      displayName: members.find((m) => m.userId === draft.lockedBy)?.displayName ?? 'Qualcuno',
    };
  }

  /** Feed attività del workspace (più recenti prima). */
  feed(options: { clientId?: Id; limit?: number } = {}): Promise<ActivityEvent[]> {
    return this.store.collaboration.listActivity(this.workspaceId, options);
  }
}
