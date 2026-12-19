import {
  DEFAULT_PUSH_PREFERENCES,
  type Id,
  type PushDirectory,
  type PushMember,
  PushPreferences,
  PushPreferencesPatch,
  type PushRepository,
  PushSubscriptionInput,
  type PushSubscriptionRecord,
} from '@hq/core';
import { f, type Gateway, HqStoreError, type Row } from './gateway.ts';

/**
 * Store delle notifiche push (`20261219002500_notifiche_push.sql`), su due facce come quello del bot:
 * - `createPushRepository(g)`: la SESSIONE di una persona (RLS: vede e cancella solo i propri dispositivi, ha le
 *   proprie scelte);
 * - `createPushDirectory(g)`: il ruolo di servizio del server fidato (legge tutti i dispositivi per spedire, cancella
 *   i scaduti). Un gateway con una persona viene rifiutato: nessuna sessione deve poter leggere le iscrizioni altrui.
 */

const str = (v: unknown): string => String(v);

const toRecord = (r: Row): PushSubscriptionRecord => ({
  id: str(r.id),
  userId: str(r.user_id),
  endpoint: str(r.endpoint),
  p256dh: str(r.p256dh),
  auth: str(r.auth),
  label: r.label == null ? null : str(r.label),
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : str(r.created_at),
});

const toPrefs = (r: Row | undefined): PushPreferences =>
  r
    ? PushPreferences.parse({
        draft: r.draft,
        alert: r.alert,
        order: r.orders,
        mention: r.mention,
        quietEnabled: r.quiet_enabled,
        quietFrom: Number(r.quiet_from),
        quietTo: Number(r.quiet_to),
      })
    : { ...DEFAULT_PUSH_PREFERENCES };

export function createPushRepository(g: Gateway): PushRepository {
  const me = async (): Promise<string> => {
    const id = await g.currentUserId();
    if (!id) throw new HqStoreError('notifiche push: serve una persona con sessione', '42501');
    return id;
  };
  const current = async (userId: string): Promise<PushPreferences> =>
    toPrefs((await g.select('push_preferences', { where: [f.eq('user_id', userId)], limit: 1 }))[0]);
  return {
    async register(input) {
      await me();
      const v = PushSubscriptionInput.parse(input);
      const row = await g.rpc(
        'register_push_subscription',
        { p_endpoint: v.endpoint, p_p256dh: v.keys.p256dh, p_auth: v.keys.auth, p_label: v.label ?? null },
        'row',
      );
      if (!row || typeof row !== 'object') throw new HqStoreError('iscrizione non salvata', 'P0002');
      return toRecord(row as Row);
    },
    async unsubscribe(endpoint) {
      const id = await me();
      return (await g.delete('push_subscriptions', [f.eq('user_id', id), f.eq('endpoint', endpoint)])) > 0;
    },
    async listMine() {
      const id = await me();
      const rows = await g.select('push_subscriptions', {
        where: [f.eq('user_id', id)],
        order: [{ column: 'created_at' }],
      });
      return rows.map(toRecord);
    },
    async getPreferences() {
      return current(await me());
    },
    async setPreferences(patch) {
      const id = await me();
      const p = PushPreferencesPatch.parse(patch);
      const next = { ...(await current(id)), ...p };
      const [row] = await g.insert(
        'push_preferences',
        {
          user_id: id,
          draft: next.draft,
          alert: next.alert,
          orders: next.order,
          mention: next.mention,
          quiet_enabled: next.quietEnabled,
          quiet_from: next.quietFrom,
          quiet_to: next.quietTo,
        },
        { onConflict: ['user_id'] },
      );
      return toPrefs(row);
    },
  };
}

export function createPushDirectory(g: Gateway): PushDirectory {
  let checked: Promise<void> | null = null;
  const service = (): Promise<void> => {
    checked ??= g.currentUserId().then((id) => {
      if (id) throw new HqStoreError('notifiche push: la rubrica è solo del ruolo di servizio', '42501');
    });
    return checked;
  };
  return {
    async members(workspaceId: Id): Promise<PushMember[]> {
      await service();
      const [members, assignments] = await Promise.all([
        g.select('members', { where: [f.eq('workspace_id', workspaceId)] }),
        g.select('client_assignments', { where: [f.eq('workspace_id', workspaceId)] }),
      ]);
      return members.map((m) => ({
        userId: str(m.user_id),
        role: str(m.role) as PushMember['role'],
        assignedClientIds: assignments.filter((a) => a.user_id === m.user_id).map((a) => str(a.client_id)),
      }));
    },
    async clientName(workspaceId, clientId) {
      await service();
      const r = (
        await g.select('clients', {
          where: [f.eq('workspace_id', workspaceId), f.eq('id', clientId)],
          limit: 1,
        })
      )[0];
      return r ? str(r.name) : null;
    },
    async runLauncher(runId) {
      await service();
      const r = (await g.select('runs', { where: [f.eq('id', runId)], limit: 1 }))[0];
      return r?.launched_by ? str(r.launched_by) : null;
    },
    async preferences(userIds) {
      await service();
      const out = new Map<Id, PushPreferences>(userIds.map((u) => [u, { ...DEFAULT_PUSH_PREFERENCES }]));
      if (userIds.length === 0) return out;
      for (const r of await g.select('push_preferences', { where: [f.in('user_id', userIds)] }))
        out.set(str(r.user_id), toPrefs(r));
      return out;
    },
    async subscriptions(userIds) {
      await service();
      if (userIds.length === 0) return [];
      return (await g.select('push_subscriptions', { where: [f.in('user_id', userIds)] })).map(toRecord);
    },
    async removeSubscription(endpoint) {
      await service();
      await g.delete('push_subscriptions', [f.eq('endpoint', endpoint)]);
    },
  };
}
