import type {
  AccountDiscoveryRepository,
  AgentManifest,
  ChatRepository,
  ClientAccount,
  ClientImportRepository,
  ClientRepository,
  ClientResearchRepository,
  CollaborationRepository,
  CostRepository,
  DeviceInventoryRepository,
  DraftFileMime,
  DraftFileRepository,
  DraftRepository,
  DriveClientRepository,
  DriveClientStatus,
  HqStore,
  Id,
  JobQueueRepository,
  JsonValue,
  LearningRepository,
  MemberRole,
  MemoryRepository,
  RunRepository,
  SocialRepository,
  WorkspaceRepository,
} from '@hq/core';
import {
  AccountDiscoveryReport,
  ChatReplyClaimStatus,
  ClientResearchReport,
  canTransitionLesson,
  DiscoveryHints,
  DriveClientInput,
  diffPayloads,
  type LessonStatus,
  monthBoundsUtc,
  NewClientAccount,
  NewClientInput,
  NewWorkspaceInvite,
  reconcileEditedPayload,
  WorkspaceCatalog,
} from '@hq/core';
import { type ClientProfileRepository, createClientProfileRepository } from './client-profile.ts';
import { type Filter, f, type Gateway, HqStoreError, type Row } from './gateway.ts';
import {
  actorToColumns,
  authorToColumns,
  mapAccount,
  mapActivity,
  mapChatMessage,
  mapChatRead,
  mapChatUnread,
  mapClient,
  mapConnectorStatus,
  mapCost,
  mapDevice,
  mapDiscovery,
  mapDraft,
  mapDriveFile,
  mapDriveFolder,
  mapFeedback,
  mapImport,
  mapImportItem,
  mapInstalledAgent,
  mapInventory,
  mapInvite,
  mapJob,
  mapLesson,
  mapMember,
  mapMemory,
  mapMemoryLink,
  mapOverride,
  mapPlan,
  mapPlanVersion,
  mapPost,
  mapPresence,
  mapPromptVersion,
  mapResearch,
  mapRun,
  mapRunEvent,
  mapSettings,
  mapToggle,
  mapWorkspace,
  toRow,
} from './mappers.ts';
import { createSituationReader } from './situation.ts';

const nowIso = (): string => new Date().toISOString();

/** Aggiorna una riga e restituisce il risultato; 0 righe = permessi insufficienti (RLS) o riga inesistente. */
async function updateOne(g: Gateway, table: string, where: Filter[], patch: Row, what: string): Promise<Row> {
  const rows = await g.update(table, where, patch);
  const row = rows[0];
  if (!row)
    throw new HqStoreError(`${what}: nessuna riga aggiornata (permesso negato o riga inesistente)`, '42501');
  return row;
}

async function getOne(g: Gateway, table: string, where: Filter[]): Promise<Row | null> {
  return (await g.select(table, { where, limit: 1 }))[0] ?? null;
}

async function requireOne(g: Gateway, table: string, where: Filter[], what: string): Promise<Row> {
  const row = await getOne(g, table, where);
  if (!row) throw new HqStoreError(`${what} non trovato`, 'P0002');
  return row;
}

async function requireUser(g: Gateway, what: string): Promise<string> {
  const id = await g.currentUserId();
  if (!id) throw new HqStoreError(`${what}: serve una persona con sessione (non il service role)`, '42501');
  return id;
}

const first = (rows: Row[], what: string): Row => {
  const row = rows[0];
  if (!row) throw new HqStoreError(`${what}: nessuna riga restituita`, 'P0002');
  return row;
};

// -----------------------------------------------------------------------------

function workspaces(g: Gateway): WorkspaceRepository {
  return {
    async listMine() {
      const userId = await requireUser(g, 'listMine');
      const memberships = await g.select('members', { where: [f.eq('user_id', userId)] });
      if (memberships.length === 0) return [];
      const rows = await g.select('workspaces', {
        where: [
          f.in(
            'id',
            memberships.map((m) => m.workspace_id),
          ),
        ],
        order: [{ column: 'name' }],
      });
      return rows.map((w) => ({
        ...mapWorkspace(w),
        role: memberships.find((m) => m.workspace_id === w.id)?.role as MemberRole,
      }));
    },
    async getSettings(workspaceId) {
      return mapSettings(
        await requireOne(g, 'workspace_settings', [f.eq('workspace_id', workspaceId)], 'impostazioni'),
      );
    },
    async updateSettings(workspaceId, patch) {
      const row = await updateOne(
        g,
        'workspace_settings',
        [f.eq('workspace_id', workspaceId)],
        toRow(patch),
        'impostazioni',
      );
      return mapSettings(row);
    },
    async listMembers(workspaceId) {
      const rows = await g.select('members', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'display_name' }],
      });
      return rows.map(mapMember);
    },
    async dbSizeBytes() {
      return Number(await g.rpc('db_size_bytes', {}, 'scalar'));
    },
    async create(input) {
      const catalog = WorkspaceCatalog.parse(input.catalog);
      const row = await g.rpc(
        'create_workspace',
        { p_name: input.name, p_slug: input.slug, p_display_name: input.displayName, p_catalog: catalog },
        'row',
        { json: ['p_catalog'] },
      );
      return mapWorkspace(row as Row);
    },
    async listInvites(workspaceId) {
      const rows = await g.select('workspace_invites', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'created_at', desc: true }],
      });
      return rows.map(mapInvite);
    },
    async invite(input) {
      const v = NewWorkspaceInvite.parse(input);
      const rows = await g.insert('workspace_invites', {
        workspace_id: v.workspaceId,
        email: v.email.trim().toLowerCase(),
        role: v.role,
        display_name: v.displayName ?? null,
      });
      return mapInvite(first(rows, 'invito'));
    },
    async revokeInvite(inviteId) {
      const n = await g.delete('workspace_invites', [f.eq('id', inviteId), f.isNull('accepted_at')]);
      if (n === 0) throw new HqStoreError('invito non trovato o già accettato (o permesso negato)', '42501');
    },
    /**
     * @deprecated Dall'accettazione esplicita (decisione 311) nessuno entra in un'agenzia da solo: la vecchia RPC non
     * esiste più e qui non c'è nulla da accettare. Si accetta UN invito con `accept_workspace_invite(id)` (il servizio
     * web lo chiama dal gateway). Resta nel contratto `WorkspaceRepository` finché l'architetto non lo toglie.
     */
    async acceptMyInvites() {
      return [];
    },
  };
}

function clients(g: Gateway): ClientRepository {
  const clientWorkspace = async (clientId: Id): Promise<string> =>
    (await requireOne(g, 'clients', [f.eq('id', clientId)], 'cliente')).workspace_id as string;

  return {
    async list(workspaceId, filter = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      let ids: string[] | null = null;
      if (filter.sectorId) {
        const rows = await g.select('client_sectors', { where: [f.eq('sector_id', filter.sectorId)] });
        ids = rows.map((r) => r.client_id as string);
      }
      if (filter.assignedTo) {
        const rows = await g.select('client_assignments', { where: [f.eq('user_id', filter.assignedTo)] });
        const mine = rows.map((r) => r.client_id as string);
        ids = ids ? ids.filter((x) => mine.includes(x)) : mine;
      }
      if (ids) {
        if (ids.length === 0) return [];
        where.push(f.in('id', ids));
      }
      return (await g.select('clients', { where, order: [{ column: 'name' }] })).map(mapClient);
    },
    async get(clientId) {
      const row = await getOne(g, 'clients', [f.eq('id', clientId)]);
      return row ? mapClient(row) : null;
    },
    async create(input) {
      return mapClient(first(await g.insert('clients', toRow(input)), 'cliente'));
    },
    async createNew(input) {
      const v = NewClientInput.parse(input);
      const row = await g.rpc(
        'create_client',
        {
          p_workspace_id: v.workspaceId,
          p_name: v.name,
          p_slug: v.slug ?? null,
          p_sector_id: v.sectorId ?? null,
          p_description: v.notes ?? null,
          p_website: v.website ?? null,
          p_accounts: v.accounts.map((a) => ({
            service: a.service,
            kind: a.kind,
            externalId: a.externalId,
            label: a.label ?? null,
          })),
          p_drive_folder_url: v.driveFolderUrl ?? null,
          p_assignee_ids: v.assigneeUserIds ?? null,
        },
        'row',
        { json: ['p_accounts'], casts: { p_assignee_ids: 'uuid[]' } },
      );
      return mapClient(row as Row);
    },
    async update(clientId, patch) {
      return mapClient(await updateOne(g, 'clients', [f.eq('id', clientId)], toRow(patch), 'cliente'));
    },
    async listAgentToggles(clientId) {
      const rows = await g.select('client_agents', {
        where: [f.eq('client_id', clientId)],
        order: [{ column: 'agent_slug' }],
      });
      return rows.map(mapToggle);
    },
    async setAgentEnabled(clientId, agentSlug, enabled) {
      const workspaceId = await clientWorkspace(clientId);
      const userId = await g.currentUserId();
      const rows = await g.insert(
        'client_agents',
        {
          workspace_id: workspaceId,
          client_id: clientId,
          agent_slug: agentSlug,
          enabled,
          updated_by: userId,
          updated_at: nowIso(),
        },
        { onConflict: ['client_id', 'agent_slug'] },
      );
      return mapToggle(first(rows, 'toggle'));
    },
    async listAutomationOverrides(clientId) {
      return (await g.select('client_automations', { where: [f.eq('client_id', clientId)] })).map(
        mapOverride,
      );
    },
    async setAutomationOverride(input) {
      const userId = await g.currentUserId();
      const rows = await g.insert(
        'client_automations',
        { ...toRow(input), updated_by: userId, updated_at: nowIso() },
        { onConflict: ['client_id', 'automation_id'] },
      );
      return mapOverride(first(rows, 'automazione'));
    },
    async listDriveFolders(clientId) {
      const rows = await g.select('drive_folders', {
        where: [f.eq('client_id', clientId)],
        order: [{ column: 'logical_path' }],
      });
      return rows.map(mapDriveFolder);
    },
    async upsertDriveFolders(folders) {
      if (folders.length === 0) return [];
      const rows = await g.insert('drive_folders', folders.map(toRow), {
        onConflict: ['client_id', 'logical_path'],
      });
      return rows.map(mapDriveFolder);
    },
    async listDriveFiles(clientId, options = {}) {
      const where: Filter[] = [f.eq('client_id', clientId)];
      if (options.logicalPathPrefix) where.push(f.prefix('logical_path', options.logicalPathPrefix));
      if (options.since) where.push(f.gte('modified_at', options.since));
      const rows = await g.select('drive_files', { where, order: [{ column: 'modified_at', desc: true }] });
      return rows.map(mapDriveFile);
    },
    async upsertDriveFiles(files) {
      if (files.length === 0) return 0;
      const rows = await g.insert('drive_files', files.map(toRow), {
        onConflict: ['client_id', 'drive_file_id'],
      });
      return rows.length;
    },
  };
}

function runs(g: Gateway): RunRepository {
  return {
    async create(input) {
      return mapRun(first(await g.insert('runs', toRow(input)), 'run'));
    },
    async update(runId, patch) {
      return mapRun(await updateOne(g, 'runs', [f.eq('id', runId)], toRow(patch), 'run'));
    },
    async get(runId) {
      const row = await getOne(g, 'runs', [f.eq('id', runId)]);
      return row ? mapRun(row) : null;
    },
    async list(workspaceId, filter = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (filter.clientId) where.push(f.eq('client_id', filter.clientId));
      if (filter.agentSlug) where.push(f.eq('agent_slug', filter.agentSlug));
      const rows = await g.select('runs', {
        where,
        order: [{ column: 'created_at', desc: true }],
        limit: filter.limit ?? 100,
      });
      return rows.map(mapRun);
    },
    async appendEvent(input) {
      return mapRunEvent(first(await g.insert('run_events', toRow(input)), 'evento'));
    },
  };
}

function drafts(g: Gateway): DraftRepository {
  const get = async (draftId: Id) => {
    const row = await getOne(g, 'drafts', [f.eq('id', draftId)]);
    return row ? mapDraft(row) : null;
  };

  return {
    async create(input) {
      const row = toRow({
        workspaceId: input.workspaceId,
        runId: input.runId,
        clientId: input.clientId,
        agentSlug: input.agentSlug,
        actionId: input.actionId,
        level: input.level,
        isPublication: input.isPublication,
        title: input.title,
        rationale: input.rationale,
        estimatedImpact: input.estimatedImpact,
        estimatedCostEur: input.estimatedCostEur,
        payload: input.payload,
        originalPayload: input.originalPayload,
        diff: input.diff,
        createdBy: input.createdBy,
        driveLinks: input.driveLinks,
      });
      return mapDraft(first(await g.insert('drafts', row), 'bozza'));
    },
    get,
    async list(workspaceId, filter = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (filter.status?.length) where.push(f.in('status', filter.status));
      if (filter.clientId) where.push(f.eq('client_id', filter.clientId));
      if (filter.agentSlug) where.push(f.eq('agent_slug', filter.agentSlug));
      if (filter.actionId) where.push(f.eq('action_id', filter.actionId));
      const rows = await g.select('drafts', {
        where,
        order: [{ column: 'created_at', desc: true }],
        ...(filter.limit ? { limit: filter.limit } : {}),
      });
      return rows.map(mapDraft);
    },
    async decide(draftId, decision) {
      const current = await get(draftId);
      if (!current) throw new HqStoreError('bozza non trovata', 'P0002');
      const patch: Row = { status: decision.status, decision_reason: decision.reason ?? null };
      if (decision.diff !== undefined) patch.diff = decision.diff;
      if (decision.status === 'edited') {
        const original = current.originalPayload ?? current.payload;
        // chi modifica il testo mostrato non può lasciare la chiamata annidata (mcp) con un altro testo: si riallinea
        // (es. params.body.message) oppure la modifica è rifiutata con un messaggio chiaro
        const r = reconcileEditedPayload(current.payload, decision.payload ?? current.payload);
        if (r.issue)
          throw new HqStoreError(
            `la modifica rende incoerente ciò che si approva con la chiamata che si eseguirebbe: ${r.issue}`,
            '23514',
          );
        const payload = r.payload as JsonValue;
        patch.original_payload = original;
        patch.payload = payload;
        // formato unico del diff: unificato (diffPayloads del core), calcolato qui se non arriva
        if (decision.diff === undefined) patch.diff = diffPayloads(original, payload).unified || null;
      }
      return mapDraft(await updateOne(g, 'drafts', [f.eq('id', draftId)], patch, 'bozza'));
    },
    async claimExecution(draftId, leaseSeconds = 300, options = {}) {
      const rows = (await g.rpc(
        'claim_draft_execution',
        { p_draft_id: draftId, p_lease_seconds: leaseSeconds, p_idempotent: options.idempotent !== false },
        'rows',
      )) as Row[];
      return rows[0] ? mapDraft(rows[0]) : null;
    },
    async enqueueExecution(draftId, capabilities) {
      const id = await g.rpc(
        'enqueue_draft_execution',
        { p_draft_id: draftId, p_capabilities: [...capabilities] },
        'scalar',
      );
      if (typeof id !== 'string') throw new HqStoreError('esecuzione non messa in coda', 'P0001');
      return id;
    },
    async remove(workspaceId, draftIds) {
      const rows = (await g.rpc(
        'delete_drafts',
        { p_workspace_id: workspaceId, p_ids: [...new Set(draftIds)] },
        'rows',
        { casts: { p_ids: 'uuid[]' } },
      )) as Array<{ draft_id: string; deleted: boolean; reason: string | null }>;
      return rows
        .filter((r) => !r.deleted)
        .map((r) => ({ id: r.draft_id, reason: r.reason ?? 'Non si può eliminare.' }));
    },
    async saveExecutionProgress(draftId, attempt, executionResult) {
      await g.rpc(
        'save_draft_execution_progress',
        { p_draft_id: draftId, p_attempt: attempt, p_result: executionResult },
        'scalar',
        { json: ['p_result'] },
      );
    },
    async confirmExecutionOutcome(draftId, outcome, note) {
      const row = await g.rpc(
        'confirm_draft_execution_outcome',
        { p_draft_id: draftId, p_outcome: outcome, p_note: note ?? null },
        'row',
      );
      return mapDraft(row as Row);
    },
    async markExecuted(draftId, result) {
      if (result.unverified) {
        const row = await g.rpc(
          'complete_draft_execution_unverified',
          {
            p_draft_id: draftId,
            p_attempt: result.attempt,
            p_result: result.executionResult ?? null,
            p_note: result.unverified.note,
          },
          'row',
          { json: ['p_result'] },
        );
        return mapDraft(row as Row);
      }
      const row = await g.rpc(
        'complete_draft_execution',
        {
          p_draft_id: draftId,
          p_attempt: result.attempt,
          p_ok: result.ok,
          p_result: result.executionResult ?? null,
          p_drive_links: result.driveLinks ?? null,
        },
        'row',
        { json: ['p_result', 'p_drive_links'] },
      );
      return mapDraft(row as Row);
    },
    async beginExecution(draftId, attempt) {
      const rows = (await g.rpc(
        'begin_draft_execution',
        { p_draft_id: draftId, p_attempt: attempt },
        'rows',
      )) as Row[];
      return rows.length > 0;
    },
    async releaseExecution(draftId, attempt) {
      const rows = (await g.rpc(
        'release_draft_execution',
        { p_draft_id: draftId, p_attempt: attempt },
        'rows',
      )) as Row[];
      return rows.length > 0;
    },
    async updatePayload(draftId, payload, options = {}) {
      const current = await get(draftId);
      if (!current) throw new HqStoreError('bozza non trovata', 'P0002');
      if (current.status !== 'pending')
        throw new HqStoreError('bozza già decisa: il contenuto non si modifica', '42501');
      // chi modifica il testo mostrato non lascia la chiamata annidata (mcp) con un altro testo: si riallinea o si rifiuta
      const r = reconcileEditedPayload(current.payload, payload);
      if (r.issue)
        throw new HqStoreError(
          `la modifica rende incoerente ciò che si approva con la chiamata che si eseguirebbe: ${r.issue}`,
          '23514',
        );
      const next = r.payload as JsonValue;
      const original = current.originalPayload ?? current.payload;
      const rows = (await g.rpc(
        'update_draft_payload',
        {
          p_draft_id: draftId,
          p_payload: next,
          p_diff: diffPayloads(original, next).unified || null,
          p_expected_updated_at: options.expectedUpdatedAt ?? null,
        },
        'rows',
        { json: ['p_payload'] },
      )) as Row[];
      if (rows[0]) return mapDraft(rows[0]);
      const after = await get(draftId);
      if (!after) throw new HqStoreError('bozza non trovata', 'P0002');
      if (after.status !== 'pending')
        throw new HqStoreError('bozza già decisa: il contenuto non si modifica', '42501');
      throw new HqStoreError(
        "la bozza è cambiata nel frattempo (un'altra modifica o decisione): ricaricala prima di salvare",
        '40001',
      );
    },
    // Lock morbido atomico: decide e scrive la stessa istruzione SQL (RPC lock_draft / unlock_draft).
    async lock(draftId, seconds) {
      await requireUser(g, 'lock');
      const rows = (await g.rpc(
        'lock_draft',
        { p_draft_id: draftId, p_seconds: Math.max(1, Math.round(seconds)) },
        'rows',
      )) as Row[];
      if (rows[0]) return mapDraft(rows[0]);
      if (!(await get(draftId))) throw new HqStoreError('bozza non trovata', 'P0002');
      throw new HqStoreError("bozza già in modifica da un'altra persona", 'HQ_LOCKED');
    },
    async unlock(draftId) {
      await requireUser(g, 'unlock');
      const rows = (await g.rpc('unlock_draft', { p_draft_id: draftId }, 'rows')) as Row[];
      if (rows[0]) return mapDraft(rows[0]);
      if (!(await get(draftId))) throw new HqStoreError('bozza non trovata', 'P0002');
      throw new HqStoreError("il lock appartiene a un'altra persona", 'HQ_LOCKED');
    },
  };
}

function jobs(g: Gateway): JobQueueRepository {
  return {
    async enqueue(input) {
      const row = toRow({
        workspaceId: input.workspaceId,
        clientId: input.clientId ?? null,
        kind: input.kind,
        agentSlug: input.agentSlug ?? null,
        automationId: input.automationId ?? null,
        payload: input.payload ?? {},
        priority: input.priority,
        runAt: input.runAt,
        maxAttempts: input.maxAttempts,
        requiredCapabilities: input.requiredCapabilities,
        targetDeviceId: input.targetDeviceId ?? null,
        targetUserId: input.targetUserId ?? null,
        source: input.source,
        dedupeKey: input.dedupeKey ?? null,
      });
      const rows = await g.insert(
        'job_queue',
        row,
        input.dedupeKey ? { onConflict: ['workspace_id', 'dedupe_key'], ignoreDuplicates: true } : {},
      );
      return rows[0] ? mapJob(rows[0]) : null;
    },
    async get(jobId) {
      const row = await getOne(g, 'job_queue', [f.eq('id', jobId)]);
      return row ? mapJob(row) : null;
    },
    async findByDedupeKey(workspaceId, dedupeKey) {
      const row = await getOne(g, 'job_queue', [
        f.eq('workspace_id', workspaceId),
        f.eq('dedupe_key', dedupeKey),
      ]);
      return row ? mapJob(row) : null;
    },
    async claim(deviceId, capabilities, leaseSeconds = 300) {
      const rows = (await g.rpc(
        'claim_job',
        { p_device_id: deviceId, p_capabilities: capabilities, p_lease_seconds: leaseSeconds },
        'rows',
      )) as Row[];
      return rows[0] ? mapJob(rows[0]) : null;
    },
    async heartbeat(deviceId, leaseSeconds = 300) {
      return Number(
        await g.rpc('heartbeat', { p_device_id: deviceId, p_lease_seconds: leaseSeconds }, 'scalar'),
      );
    },
    async heartbeatJobs(deviceId, leaseSeconds = 300) {
      const rows = (await g.rpc(
        'heartbeat_jobs',
        { p_device_id: deviceId, p_lease_seconds: leaseSeconds },
        'rows',
      )) as unknown[];
      // PostgREST restituisce un elenco di uuid; il gateway SQL righe { heartbeat_jobs: uuid }
      return rows.map((r) =>
        typeof r === 'string' ? r : String((r as Row).heartbeat_jobs ?? Object.values(r as Row)[0]),
      );
    },
    async start(jobId, deviceId, runId = null) {
      const row = await g.rpc(
        'start_job',
        { p_job_id: jobId, p_device_id: deviceId, p_run_id: runId },
        'row',
      );
      return mapJob(row as Row);
    },
    async complete(jobId, deviceId, result = null) {
      const row = await g.rpc(
        'complete_job',
        {
          p_job_id: jobId,
          p_device_id: deviceId,
          p_result: result,
        },
        'row',
        { json: ['p_result'] },
      );
      return mapJob(row as Row);
    },
    async fail(jobId, deviceId, error, retryInSeconds = 60) {
      const row = await g.rpc(
        'fail_job',
        { p_job_id: jobId, p_device_id: deviceId, p_error: error, p_retry_in_seconds: retryInSeconds },
        'row',
      );
      return mapJob(row as Row);
    },
    async postpone(jobId, deviceId, { reason, until, pauseDevice }) {
      const row = await g.rpc(
        'postpone_job',
        {
          p_job_id: jobId,
          p_device_id: deviceId,
          p_reason: reason,
          p_until: until,
          p_pause_device: pauseDevice,
        },
        'row',
      );
      return mapJob(row as Row);
    },
    async cancel(jobId) {
      return mapJob((await g.rpc('cancel_job', { p_job_id: jobId }, 'row')) as Row);
    },
    async expireUnclaimed(workspaceId, maxAgeSeconds = 900) {
      const rows = (await g.rpc(
        'expire_unclaimed_jobs',
        { p_workspace_id: workspaceId, p_max_age_seconds: maxAgeSeconds },
        'rows',
      )) as Row[];
      return rows.map(mapJob);
    },
    async releaseExpiredLeases() {
      return Number(await g.rpc('release_expired_leases', {}, 'scalar'));
    },
  };
}

function memory(g: Gateway): MemoryRepository {
  const read = async (entryId: Id) => {
    const row = await getOne(g, 'memory_entries', [f.eq('id', entryId)]);
    return row ? mapMemory(row) : null;
  };
  return {
    async search(query) {
      const rows = (await g.rpc(
        'search_memory',
        {
          p_workspace_id: query.workspaceId,
          p_query: query.text,
          p_scopes: query.scopes ?? null,
          p_client_id: query.clientId ?? null,
          p_sector_id: query.sectorId ?? null,
          p_agent_slug: query.agentSlug ?? null,
          p_include_archived: query.includeArchived ?? false,
          p_limit: query.limit ?? 20,
        },
        'rows',
        { casts: { p_scopes: 'text[]::public.memory_scope[]' } },
      )) as Row[];
      return rows.map((r) => ({ ...mapMemory(r), rank: Number(r.rank) }));
    },
    read,
    async write(input) {
      const row: Row = {
        ...toRow({
          workspaceId: input.workspaceId,
          scope: input.scope,
          clientId: input.clientId,
          sectorId: input.sectorId,
          agentSlug: input.agentSlug,
          title: input.title,
          body: input.body,
          runId: input.runId,
          confidence: input.confidence,
          expiresAt: input.expiresAt,
          tags: input.tags,
        }),
        ...authorToColumns(input.author),
      };
      return mapMemory(first(await g.insert('memory_entries', row), 'memoria'));
    },
    async append(entryId, markdown) {
      const current = await read(entryId);
      if (!current) throw new HqStoreError('voce di memoria non trovata', 'P0002');
      const row = await updateOne(
        g,
        'memory_entries',
        [f.eq('id', entryId)],
        { body: `${current.body}\n\n${markdown}` },
        'memoria',
      );
      return mapMemory(row);
    },
    async link(input) {
      const rows = await g.insert('memory_links', toRow(input), {
        onConflict: ['from_id', 'to_id', 'relation'],
      });
      return mapMemoryLink(first(rows, 'collegamento'));
    },
    async archive(entryId) {
      const row = await updateOne(
        g,
        'memory_entries',
        [f.eq('id', entryId)],
        { status: 'archived' },
        'memoria',
      );
      return mapMemory(row);
    },
    async listExpiredActive(workspaceId, now) {
      const rows = await g.select('memory_entries', {
        where: [
          f.eq('workspace_id', workspaceId),
          f.eq('status', 'active'),
          f.notNull('expires_at'),
          f.lte('expires_at', now.toISOString()),
        ],
        order: [{ column: 'expires_at' }],
      });
      return rows.map(mapMemory);
    },
  };
}

function learning(g: Gateway): LearningRepository {
  return {
    async addFeedback(input) {
      return mapFeedback(first(await g.insert('feedback', toRow(input)), 'feedback'));
    },
    async proposeLesson(input) {
      const row = toRow({
        workspaceId: input.workspaceId,
        scope: input.scope,
        clientId: input.clientId,
        sectorId: input.sectorId,
        agentSlug: input.agentSlug,
        text: input.text,
        evidence: input.evidence,
        proposedBy: input.proposedBy,
        status: 'proposed',
      });
      return mapLesson(first(await g.insert('lessons', row), 'lezione'));
    },
    async decideLesson(lessonId, status) {
      const current = await getOne(g, 'lessons', [f.eq('id', lessonId)]);
      if (!current) throw new HqStoreError('lezione non trovata', 'P0002');
      const from = current.status as LessonStatus;
      if (from !== status && !canTransitionLesson(from, status))
        throw new HqStoreError(`passaggio di stato della lezione non ammesso: ${from} → ${status}`, '42501');
      return mapLesson(await updateOne(g, 'lessons', [f.eq('id', lessonId)], { status }, 'lezione'));
    },
    async listLessons(workspaceId, filter = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (filter.status) where.push(f.eq('status', filter.status));
      if (filter.agentSlug) where.push(f.eq('agent_slug', filter.agentSlug));
      if (filter.clientId) where.push(f.eq('client_id', filter.clientId));
      const rows = await g.select('lessons', { where, order: [{ column: 'created_at', desc: true }] });
      return rows.map(mapLesson);
    },
    async listFeedback(runId) {
      const direct = await g.select('feedback', { where: [f.eq('run_id', runId)] });
      const drafts = await g.select('drafts', { where: [f.eq('run_id', runId)] });
      const onDrafts =
        drafts.length > 0
          ? await g.select('feedback', {
              where: [
                f.in(
                  'draft_id',
                  drafts.map((d) => d.id),
                ),
              ],
            })
          : [];
      const seen = new Set<unknown>();
      return [...direct, ...onDrafts]
        .filter((r) => {
          if (seen.has(r.id)) return false;
          seen.add(r.id);
          return true;
        })
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map(mapFeedback);
    },
  };
}

function collaboration(g: Gateway): CollaborationRepository {
  return {
    async upsertPresence(input) {
      const rows = await g.insert(
        'presence',
        { ...toRow(input), last_seen_at: nowIso() },
        { onConflict: ['workspace_id', 'user_id', 'device_id'] },
      );
      return mapPresence(first(rows, 'presenza'));
    },
    async listPresence(workspaceId, options = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (options.clientId) where.push(f.eq('client_id', options.clientId));
      const rows = await g.select('presence', { where, order: [{ column: 'last_seen_at', desc: true }] });
      return rows.map(mapPresence);
    },
    async logActivity(input) {
      const row: Row = {
        workspace_id: input.workspaceId,
        client_id: input.clientId,
        type: input.type,
        summary: input.summary,
        subject_type: input.subject?.type ?? null,
        subject_id: input.subject?.id ?? null,
        payload: input.payload ?? {},
        ...actorToColumns(input.actor),
      };
      return mapActivity(first(await g.insert('activity_feed', row), 'attività'));
    },
    async listActivity(workspaceId, options = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (options.clientId) where.push(f.eq('client_id', options.clientId));
      if (options.until) where.push(f.lte('created_at', options.until));
      const rows = await g.select('activity_feed', {
        where,
        // l'id decide fra righe nate nello stesso istante: sfogliando non si saltano e non si ripetono
        order: [
          { column: 'created_at', desc: true },
          { column: 'id', desc: true },
        ],
        limit: options.limit ?? 50,
      });
      return rows.map(mapActivity);
    },
    async registerDevice(input) {
      const rows = await g.insert(
        'devices',
        { ...toRow(input), last_seen_at: nowIso() },
        { onConflict: ['workspace_id', 'user_id', 'machine_id'] },
      );
      return mapDevice(first(rows, 'computer'));
    },
    async pauseDevice(deviceId, until) {
      return mapDevice(
        (await g.rpc('pause_device', { p_device_id: deviceId, p_until: until }, 'row')) as Row,
      );
    },
    async upsertConnectorStatus(input) {
      const rows = await g.insert(
        'connector_status',
        { ...toRow(input), last_checked_at: nowIso() },
        { onConflict: ['workspace_id', 'user_id', 'device_id', 'connector_id'] },
      );
      return mapConnectorStatus(first(rows, 'connettore'));
    },
    async listConnectorStatus(workspaceId, options = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (options.userId) where.push(f.eq('user_id', options.userId));
      return (await g.select('connector_status', { where })).map(mapConnectorStatus);
    },
  };
}

function costs(g: Gateway): CostRepository {
  return {
    async record(input) {
      return mapCost(first(await g.insert('cost_ledger', toRow(input)), 'costo'));
    },
    async monthTotalEur(workspaceId, month, options = {}) {
      // Confini del mese nel fuso indicato (quello con cui il chiamante ha calcolato il mese; default Roma).
      const { from, to } = monthBoundsUtc(month, options.timeZone);
      const where: Filter[] = [
        f.eq('workspace_id', workspaceId),
        f.gte('created_at', from.toISOString()),
        f.lt('created_at', to.toISOString()),
      ];
      if (options.clientId) where.push(f.eq('client_id', options.clientId));
      if (options.service) where.push(f.eq('service', options.service));
      const rows = await g.select('cost_ledger', { where });
      return rows.reduce((sum, r) => sum + Number(r.cost_actual_eur ?? r.cost_estimated_eur ?? 0), 0);
    },
  };
}

function social(g: Gateway): SocialRepository {
  return {
    async createPlan(input) {
      const rows = await g.insert('social_plans', {
        workspace_id: input.workspaceId,
        client_id: input.clientId,
        period: input.period,
      });
      return mapPlan(first(rows, 'piano'));
    },
    async addVersion(input) {
      const existing = await g.select('social_plan_versions', {
        where: [f.eq('plan_id', input.planId)],
        order: [{ column: 'version', desc: true }],
        limit: 1,
      });
      const version = existing[0] ? Number(existing[0].version) + 1 : 1;
      const rows = await g.insert('social_plan_versions', toRow({ ...input, version }));
      await g.update('social_plans', [f.eq('id', input.planId)], { current_version: version });
      return mapPlanVersion(first(rows, 'versione'));
    },
    async transition(planId, to, notes) {
      const patch: Row = { status: to };
      if (notes !== undefined) patch.client_notes = notes;
      return mapPlan(await updateOne(g, 'social_plans', [f.eq('id', planId)], patch, 'piano social'));
    },
    async listPosts(planId) {
      const rows = await g.select('social_posts', {
        where: [f.eq('plan_id', planId)],
        order: [{ column: 'scheduled_at' }],
      });
      return rows.map(mapPost);
    },
    async duePosts(workspaceId, { from, to }) {
      const rows = await g.select('social_posts', {
        where: [
          f.eq('workspace_id', workspaceId),
          f.eq('status', 'scheduled'),
          f.gte('scheduled_at', from),
          f.lte('scheduled_at', to),
          f.notNull('external_id'),
        ],
        order: [{ column: 'scheduled_at' }],
        limit: 200,
      });
      return rows.map(mapPost);
    },
    async upsertPost(input) {
      const rows = await g.insert('social_posts', toRow(input), {
        onConflict: ['plan_id', 'item_ref', 'channel'],
      });
      return mapPost(first(rows, 'post'));
    },
  };
}

// -----------------------------------------------------------------------------
// Estensioni locali (agenti, account e settori dei clienti, lettura dei piani social)
// -----------------------------------------------------------------------------

function agents(g: Gateway): HqStore['agents'] {
  const activate = async (workspaceId: Id, slug: string, versionId: Id) => {
    await updateOne(
      g,
      'agents',
      [f.eq('workspace_id', workspaceId), f.eq('slug', slug)],
      { active_prompt_version_id: versionId },
      'agente',
    );
  };
  return {
    async upsertFromManifest(workspaceId: Id, m: AgentManifest) {
      const rows = await g.insert(
        'agents',
        {
          workspace_id: workspaceId,
          slug: m.id,
          name: m.name,
          role: m.role,
          color: m.color,
          station: m.station,
          version: m.version,
          phase1: m.phase1,
          manifest: m,
        },
        { onConflict: ['workspace_id', 'slug'] },
      );
      return mapInstalledAgent(first(rows, 'agente'));
    },
    async list(workspaceId) {
      const rows = await g.select('agents', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'slug' }],
      });
      return rows.map(mapInstalledAgent);
    },
    async get(workspaceId, slug) {
      const row = await getOne(g, 'agents', [f.eq('workspace_id', workspaceId), f.eq('slug', slug)]);
      return row ? mapInstalledAgent(row) : null;
    },
    async getActivePrompt(workspaceId, slug) {
      const agent = await getOne(g, 'agents', [f.eq('workspace_id', workspaceId), f.eq('slug', slug)]);
      const id = agent?.active_prompt_version_id;
      if (!id) return null;
      const row = await getOne(g, 'prompt_versions', [f.eq('id', id)]);
      return row ? mapPromptVersion(row) : null;
    },
    async listPromptVersions(workspaceId, slug) {
      const rows = await g.select('prompt_versions', {
        where: [f.eq('workspace_id', workspaceId), f.eq('agent_slug', slug)],
        order: [{ column: 'version' }],
      });
      return rows.map(mapPromptVersion);
    },
    activatePromptVersion: activate,
    async getWorkspaceOptions(workspaceId, slug) {
      const row = await getOne(g, 'agent_options', [
        f.eq('workspace_id', workspaceId),
        f.eq('agent_slug', slug),
      ]);
      return row ? (row.options as Record<string, JsonValue>) : null;
    },
    async getClientOptions(clientId, slug) {
      const row = await getOne(g, 'client_agent_options', [
        f.eq('client_id', clientId),
        f.eq('agent_slug', slug),
      ]);
      return row ? (row.options as Record<string, JsonValue>) : null;
    },
    async setWorkspaceOptions(workspaceId, slug, options) {
      await g.insert(
        'agent_options',
        { workspace_id: workspaceId, agent_slug: slug, options },
        { onConflict: ['workspace_id', 'agent_slug'] },
      );
    },
    async addPromptVersion(input) {
      const last = await g.select('prompt_versions', {
        where: [f.eq('workspace_id', input.workspaceId), f.eq('agent_slug', input.agentSlug)],
        order: [{ column: 'version', desc: true }],
        limit: 1,
      });
      const version = last[0] ? Number(last[0].version) + 1 : 1;
      const rows = await g.insert('prompt_versions', {
        workspace_id: input.workspaceId,
        agent_slug: input.agentSlug,
        version,
        body: input.body,
        origin: input.origin,
        created_by: await g.currentUserId(),
      });
      const row = mapPromptVersion(first(rows, 'versione del prompt'));
      await activate(input.workspaceId, input.agentSlug, row.id);
      return row;
    },
  };
}

function clientExtras(g: Gateway): HqStore['clientExtras'] {
  return {
    async linkAccount(clientId, account): Promise<ClientAccount> {
      const a = NewClientAccount.parse(account);
      const row = await g.rpc(
        'link_client_account',
        {
          p_client_id: clientId,
          p_service: a.service,
          p_kind: a.kind,
          p_external_id: a.externalId,
          p_label: a.label ?? null,
        },
        'row',
      );
      return mapAccount(row as Row);
    },
    async listAccounts(clientId): Promise<ClientAccount[]> {
      return (await g.select('client_accounts', { where: [f.eq('client_id', clientId)] })).map(mapAccount);
    },
    async listSectors(clientId) {
      const links = await g.select('client_sectors', { where: [f.eq('client_id', clientId)] });
      if (links.length === 0) return [];
      const sectors = await g.select('sectors', {
        where: [
          f.in(
            'id',
            links.map((l) => l.sector_id),
          ),
        ],
      });
      return links.map((l) => ({
        sectorId: l.sector_id as string,
        slug: (sectors.find((s) => s.id === l.sector_id)?.slug as string | undefined) ?? '',
        confidence: Number(l.confidence),
        isPrimary: l.is_primary === true,
        confirmed: l.confirmed === true,
      }));
    },
    async setSectors(clientId, sectors) {
      await g.rpc(
        'set_client_sectors',
        {
          p_client_id: clientId,
          p_sectors: sectors.map((s) => ({
            sectorId: s.sectorId,
            confidence: s.confidence,
            isPrimary: s.isPrimary,
            source: s.source,
            confirmed: s.confirmed,
          })),
        },
        'rows',
        { json: ['p_sectors'] },
      );
      return this.listSectors(clientId);
    },
    async memberAccess(workspaceId, userId, clientId) {
      const member = await getOne(g, 'members', [f.eq('workspace_id', workspaceId), f.eq('user_id', userId)]);
      if (!member) return null;
      let isAssigned = false;
      if (clientId) {
        isAssigned =
          (await getOne(g, 'client_assignments', [f.eq('client_id', clientId), f.eq('user_id', userId)])) !==
          null;
      }
      return { role: member.role as MemberRole, isAssigned };
    },
  };
}

function socialReader(g: Gateway): HqStore['socialReader'] {
  return {
    async getPlan(planId) {
      const row = await getOne(g, 'social_plans', [f.eq('id', planId)]);
      return row ? mapPlan(row) : null;
    },
    async listPlans(clientId) {
      const rows = await g.select('social_plans', {
        where: [f.eq('client_id', clientId)],
        order: [{ column: 'period', desc: true }],
      });
      return rows.map(mapPlan);
    },
    async latestVersion(planId) {
      const rows = await g.select('social_plan_versions', {
        where: [f.eq('plan_id', planId)],
        order: [{ column: 'version', desc: true }],
        limit: 1,
      });
      return rows[0] ? mapPlanVersion(rows[0]) : null;
    },
  };
}

function chat(g: Gateway): ChatRepository {
  return {
    async postAsPerson(input) {
      const userId = await requireUser(g, 'messaggio in chat');
      const row: Row = {
        workspace_id: input.workspaceId,
        client_id: input.clientId,
        author_type: 'person',
        author_user_id: userId,
        // il nome vero lo scrive il DB (members.display_name)
        author_name: 'Persona',
        kind: 'human',
        text: input.text,
        mentions: input.mentions ?? [],
        proposals: input.proposals ?? [],
        run_id: input.runId ?? null,
        draft_id: input.draftId ?? null,
        reply_to: input.replyTo ?? null,
      };
      return mapChatMessage(first(await g.insert('chat_messages', row), 'messaggio'));
    },
    async postAuthored(input) {
      const row = await g.rpc(
        'post_chat_message',
        {
          p_workspace_id: input.workspaceId,
          p_client_id: input.clientId,
          p_author_type: input.author.type,
          p_agent_slug: input.author.type === 'agent' ? input.author.agentSlug : null,
          p_author_name: input.authorName,
          p_kind: input.kind,
          p_text: input.text,
          p_mentions: input.mentions ?? [],
          p_run_id: input.runId ?? null,
          p_draft_id: input.draftId ?? null,
          p_reply_to: input.replyTo ?? null,
          p_dedupe_key: input.dedupeKey ?? null,
        },
        'row',
        {
          json: ['p_mentions'],
          casts: {
            p_workspace_id: 'uuid',
            p_client_id: 'uuid',
            p_author_type: 'public.actor_type',
            p_kind: 'public.chat_message_kind',
            p_run_id: 'uuid',
            p_draft_id: 'uuid',
            p_reply_to: 'uuid',
            p_mentions: 'jsonb',
          },
        },
      );
      return row ? mapChatMessage(row as Row) : null;
    },
    async list(workspaceId, channel, options = {}) {
      const rows = (await g.rpc(
        'list_chat_messages',
        {
          p_workspace_id: workspaceId,
          p_channel: channel,
          p_before: options.beforeId ?? null,
          p_limit: options.limit ?? 50,
        },
        'rows',
        { casts: { p_workspace_id: 'uuid', p_before: 'uuid', p_limit: 'integer' } },
      )) as Row[];
      return rows.map(mapChatMessage);
    },
    async get(messageId) {
      const row = await getOne(g, 'chat_messages', [f.eq('id', messageId)]);
      return row ? mapChatMessage(row) : null;
    },
    async markRead(workspaceId, channel, upToMessageId) {
      const row = await g.rpc(
        'mark_chat_read',
        { p_workspace_id: workspaceId, p_channel: channel, p_message_id: upToMessageId ?? null },
        'row',
        { casts: { p_workspace_id: 'uuid', p_message_id: 'uuid' } },
      );
      if (!row) throw new HqStoreError('segna letto: nessuna riga restituita', 'P0002');
      return mapChatRead(row as Row);
    },
    async unreadCounts(workspaceId) {
      const rows = (await g.rpc('chat_unread_counts', { p_workspace_id: workspaceId }, 'rows', {
        casts: { p_workspace_id: 'uuid' },
      })) as Row[];
      return rows.map(mapChatUnread);
    },
    async claimReply(messageId, agentSlug) {
      const status = await g.rpc(
        'claim_chat_reply',
        { p_message_id: messageId, p_agent_slug: agentSlug },
        'scalar',
        { casts: { p_message_id: 'uuid' } },
      );
      return ChatReplyClaimStatus.parse(status);
    },
  };
}

/** Costruisce il DataStore completo sopra un gateway (SQL o PostgREST). */
// -----------------------------------------------------------------------------
// Contratti 1.8: import dello storico e inventario dei computer
// -----------------------------------------------------------------------------

function imports(g: Gateway): ClientImportRepository {
  return {
    async create(input) {
      const row = await g.rpc(
        'create_client_import',
        { p_client_id: input.clientId, p_title: input.title, p_sources: input.sources },
        'row',
        { json: ['p_sources'] },
      );
      return mapImport(row as Row);
    },
    async start(importId) {
      return mapImport((await g.rpc('start_client_import', { p_import_id: importId }, 'row')) as Row);
    },
    async get(importId) {
      const row = await getOne(g, 'client_imports', [f.eq('id', importId)]);
      return row ? mapImport(row) : null;
    },
    async list(workspaceId, filter = {}) {
      const where: Filter[] = [f.eq('workspace_id', workspaceId)];
      if (filter.clientId) where.push(f.eq('client_id', filter.clientId));
      const rows = await g.select('client_imports', {
        where,
        order: [{ column: 'created_at', desc: true }],
        limit: filter.limit ?? 50,
      });
      return rows.map(mapImport);
    },
    async listItems(importId) {
      const rows = await g.select('client_import_items', {
        where: [f.eq('import_id', importId)],
        order: [{ column: 'created_at' }],
      });
      return rows.map(mapImportItem);
    },
    async cancel(importId) {
      return mapImport((await g.rpc('cancel_client_import', { p_import_id: importId }, 'row')) as Row);
    },
    async purge(importId) {
      return mapImport((await g.rpc('purge_client_import', { p_import_id: importId }, 'row')) as Row);
    },
    async registerItem(input) {
      const row = await g.rpc(
        'register_client_import_item',
        {
          p_import_id: input.importId,
          p_source: input.source,
          p_name: input.name,
          p_sha256: input.sha256,
          p_bytes: input.bytes,
          p_mime_type: input.mimeType ?? null,
          p_kind: input.kind ?? 'other',
        },
        'row',
      );
      return mapImportItem(row as Row);
    },
    async finishItem(itemId, outcome) {
      const row = await g.rpc(
        'finish_client_import_item',
        {
          p_item_id: itemId,
          p_status: outcome.status,
          p_chunks: outcome.chunks ?? 0,
          p_memory_written: outcome.memoryWritten ?? 0,
          p_reason: outcome.reason ?? null,
        },
        'row',
      );
      return mapImportItem(row as Row);
    },
    async report(importId, update) {
      const row = await g.rpc(
        'report_client_import',
        {
          p_import_id: importId,
          p_status: update.status,
          p_phase: update.phase ?? null,
          p_chunks_total: update.chunksTotal ?? null,
          p_error: update.error ?? null,
        },
        'row',
      );
      return mapImport(row as Row);
    },
  };
}

const isoOf = (v: unknown): string | null =>
  v == null ? null : (v instanceof Date ? v : new Date(String(v))).toISOString();

/** Client OAuth Google di un'agenzia: solo RPC, mai la tabella (migrazione 20261220002000). */
function driveClients(g: Gateway): DriveClientRepository {
  const statusOf = (workspaceId: Id, r: Row | null): DriveClientStatus => ({
    workspaceId,
    configured: r?.configured === true,
    clientIdMasked: typeof r?.client_id_masked === 'string' ? r.client_id_masked : null,
    clientId: typeof r?.client_id === 'string' ? r.client_id : null,
    updatedAt: isoOf(r?.updated_at),
  });
  const status = async (workspaceId: Id): Promise<DriveClientStatus> =>
    statusOf(
      workspaceId,
      (await g.rpc('workspace_drive_client_status', { p_workspace_id: workspaceId }, 'row')) as Row | null,
    );
  return {
    status,
    async set(input) {
      const v = DriveClientInput.parse(input);
      await g.rpc(
        'set_workspace_drive_client',
        { p_workspace_id: v.workspaceId, p_client_id: v.clientId, p_client_secret: v.clientSecret },
        'row',
      );
      // il secret non torna mai indietro: si rilegge lo stato
      return status(v.workspaceId);
    },
    async clear(workspaceId) {
      return (
        (await g.rpc('clear_workspace_drive_client', { p_workspace_id: workspaceId }, 'scalar')) === true
      );
    },
    async credentials(workspaceId) {
      const row = (await g.rpc(
        'get_workspace_drive_client',
        { p_workspace_id: workspaceId },
        'row',
      )) as Row | null;
      if (!row || typeof row.client_id !== 'string' || typeof row.client_secret !== 'string') return null;
      return { clientId: row.client_id, clientSecret: row.client_secret };
    },
  };
}

/** Ricerca degli account di un cliente: solo RPC e lettura con RLS (migrazioni 20261220002400 e 20261220003800). */
function accountDiscoveries(g: Gateway): AccountDiscoveryRepository {
  return {
    async enqueue(input) {
      const hints = DiscoveryHints.parse(input.hints);
      const row = await g.rpc(
        'enqueue_account_discovery',
        { p_workspace_id: input.workspaceId, p_client_id: input.clientId, p_hints: hints },
        'row',
        { json: ['p_hints'] },
      );
      return mapDiscovery(row as Row);
    },
    async enqueueSocial(clientId) {
      return mapDiscovery((await g.rpc('enqueue_social_discovery', { p_client_id: clientId }, 'row')) as Row);
    },
    async latestSocial(clientId) {
      const [row] = await g.select('account_discoveries', {
        where: [f.eq('client_id', clientId), f.eq('kind', 'social')],
        order: [{ column: 'created_at', desc: true }],
        limit: 1,
      });
      return row ? mapDiscovery(row) : null;
    },
    async get(discoveryId) {
      const row = await getOne(g, 'account_discoveries', [f.eq('id', discoveryId)]);
      return row ? mapDiscovery(row) : null;
    },
    async cancel(discoveryId) {
      return mapDiscovery((await g.rpc('cancel_account_discovery', { p_id: discoveryId }, 'row')) as Row);
    },
    async report(discoveryId, update) {
      const u = AccountDiscoveryReport.parse(update);
      const row = await g.rpc(
        'report_account_discovery',
        {
          p_id: discoveryId,
          p_phase: u.phase,
          p_ghl: u.ghl ?? null,
          p_meta: u.meta ?? null,
          p_error: u.error ?? null,
          // solo quando c'è: un database non ancora aggiornato non conosce il parametro
          ...(u.social ? { p_social: u.social } : {}),
        },
        'row',
        { json: ['p_ghl', 'p_meta', 'p_social'] },
      );
      return mapDiscovery(row as Row);
    },
  };
}

function clientResearches(g: Gateway): ClientResearchRepository {
  return {
    async enqueue({ clientId, scope = 'tutto', hint = null }) {
      const args = { p_client_id: clientId, p_scope: scope, p_hint: hint };
      return mapResearch((await g.rpc('enqueue_client_research', args, 'row')) as Row);
    },
    async get(clientId) {
      const row = await getOne(g, 'client_researches', [f.eq('client_id', clientId)]);
      return row ? mapResearch(row) : null;
    },
    async list(workspaceId) {
      const rows = await g.select('client_researches', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'created_at', desc: true }],
        limit: 500,
      });
      return rows.map(mapResearch);
    },
    async cancel(clientId) {
      return mapResearch((await g.rpc('cancel_client_research', { p_client_id: clientId }, 'row')) as Row);
    },
    async report(clientId, requestId, update) {
      const u = ClientResearchReport.parse(update);
      const row = await g.rpc(
        'report_client_research',
        {
          p_client_id: clientId,
          p_request_id: requestId,
          p_phase: u.phase,
          p_web: u.web ?? null,
          p_ghl: u.ghl ?? null,
          p_error: u.error ?? null,
        },
        'row',
        { json: ['p_web', 'p_ghl'] },
      );
      return mapResearch(row as Row);
    },
    async review(clientId, requestId) {
      const args = { p_client_id: clientId, p_request_id: requestId };
      return mapResearch((await g.rpc('review_client_research', args, 'row')) as Row);
    },
  };
}

function inventory(g: Gateway): DeviceInventoryRepository {
  return {
    async report(input) {
      const rows = await g.insert(
        'device_inventory',
        {
          device_id: input.deviceId,
          claude_version: input.claudeVersion,
          skills: input.skills,
          plugins: input.plugins,
          mcp_servers: input.mcpServers,
        },
        { onConflict: ['device_id'] },
      );
      return mapInventory(first(rows, 'inventario'));
    },
    async list(workspaceId) {
      const rows = await g.select('device_inventory', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'reported_at', desc: true }],
      });
      return rows.map(mapInventory);
    },
  };
}

function draftFiles(g: Gateway): DraftFileRepository {
  return {
    async add(workspaceId, draftId, files) {
      if (files.length === 0) return;
      await g.insert(
        'draft_files',
        files.map((x) => ({ workspace_id: workspaceId, draft_id: draftId, ...x })),
      );
    },
    async list(workspaceId, draftId) {
      const rows = await g.select('draft_files', {
        where: [f.eq('workspace_id', workspaceId), f.eq('draft_id', draftId)],
        order: [{ column: 'position' }],
      });
      return rows.map((r) => ({
        name: r.name as string,
        mime: r.mime as DraftFileMime,
        content: r.content as string,
        position: Number(r.position),
      }));
    },
  };
}

export function createStore(g: Gateway): HqStore & { clientOffers: ClientProfileRepository } {
  return {
    // in più rispetto ai contratti: il Runner la usa per le offerte del cliente
    clientOffers: createClientProfileRepository(g),
    draftFiles: draftFiles(g),
    situation: createSituationReader(g),
    workspaces: workspaces(g),
    clients: clients(g),
    runs: runs(g),
    drafts: drafts(g),
    jobs: jobs(g),
    memory: memory(g),
    learning: learning(g),
    collaboration: collaboration(g),
    costs: costs(g),
    social: social(g),
    agents: agents(g),
    clientExtras: clientExtras(g),
    socialReader: socialReader(g),
    chat: chat(g),
    imports: imports(g),
    inventory: inventory(g),
    driveClients: driveClients(g),
    accountDiscoveries: accountDiscoveries(g),
    clientResearches: clientResearches(g),
  };
}
