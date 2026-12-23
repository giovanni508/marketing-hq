import type {
  Id,
  SituationDraft,
  SituationEvent,
  SituationQuery,
  SituationReader,
  SituationRows,
} from '@hq/core';
import { createAutomationStateReader } from './automation-state.ts';
import { type Filter, f, type Gateway, type Row, type SelectOptions } from './gateway.ts';

/** Clienti per richiesta: con PostgREST l'elenco sta nell'indirizzo, che ha un limite. */
const CLIENTS_PER_READ = 50;
const LIMIT = { drafts: 300, runs: 1000, events: 200, files: 400, costs: 1000, lights: 200 } as const;
/** Un'esecuzione ferma da più tempo non è una cosa di oggi. */
const OPEN_DAYS = 30;
const FOLDERS = ['01_Materiali cliente', '02_Brand'];
const NEWS = [
  'agent.alert',
  'run.needs_input',
  'agent.injection_detected',
  'system.db_size_warning',
  'drive.materials_added',
];

const DRAFT_COLUMNS = [
  'id',
  'client_id',
  'agent_slug',
  'title',
  'level',
  'is_publication',
  'requires_capo',
  'status',
  'estimated_cost_eur',
  'created_at',
  'decided_by',
  'decided_at',
  'executed_at',
  'execution_unverified_at',
];

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const iso = (v: unknown): string | null => (v ? new Date(v as string | Date).toISOString() : null);
const object = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});

const draft = (r: Row): SituationDraft => ({
  id: r.id as Id,
  clientId: text(r.client_id),
  agentSlug: r.agent_slug as string,
  title: r.title as string,
  level: r.level as SituationDraft['level'],
  isPublication: r.is_publication === true,
  requiresCapo: r.requires_capo === true,
  status: r.status as SituationDraft['status'],
  costEur: r.estimated_cost_eur == null ? null : Number(r.estimated_cost_eur),
  createdAt: iso(r.created_at) as string,
  decidedBy: text(r.decided_by),
  decidedAt: iso(r.decided_at),
  executedAt: iso(r.executed_at),
  unverified: r.status === 'failed' && r.execution_unverified_at != null,
});

const byId = (rows: Row[]): Row[] => [...new Map(rows.map((r) => [r.id, r])).values()];

/** Le letture della situazione di HQ (decisione 550), con la sessione della persona e senza i contenuti pesanti. */
export function createSituationReader(g: Gateway): SituationReader {
  /** Le righe di quei clienti e, se serve, quelle di nessun cliente. */
  const read = async (q: SituationQuery, table: string, options: SelectOptions, agency = q.agency) => {
    const whose: Filter[] = [];
    for (let i = 0; i < q.clientIds.length; i += CLIENTS_PER_READ)
      whose.push(f.in('client_id', q.clientIds.slice(i, i + CLIENTS_PER_READ)));
    if (agency) whose.push(f.isNull('client_id'));
    const parts = await Promise.all(
      whose.map((who) =>
        g.select(table, {
          ...options,
          where: [f.eq('workspace_id', q.workspaceId), who, ...(options.where ?? [])],
        }),
      ),
    );
    return parts.flat();
  };

  return {
    states: createAutomationStateReader(g),

    async doneRuns({ workspaceId, automationId, clientId, since }) {
      const rows = await g.select('runs', {
        columns: ['started_at', 'input'],
        where: [
          f.eq('workspace_id', workspaceId),
          f.eq('automation_id', automationId),
          clientId ? f.eq('client_id', clientId) : f.isNull('client_id'),
          f.in('status', ['succeeded', 'awaiting_approval']),
          f.gte('created_at', since),
        ],
        order: [{ column: 'created_at', desc: true }],
        limit: 200,
      });
      return rows.flatMap((r) => {
        const at = iso(r.started_at);
        return at ? [{ at, forUserId: text(object(r.input).forUserId) }] : [];
      });
    },

    async rows(q): Promise<SituationRows> {
      const since = new Date(q.from).getTime();
      const stale = new Date(Math.min(since, Date.now() - OPEN_DAYS * 86_400_000)).toISOString();
      const drafts = (where: Filter[], order: string, desc = true) =>
        read(q, 'drafts', {
          columns: DRAFT_COLUMNS,
          where,
          order: [{ column: order, desc }],
          limit: LIMIT.drafts,
        });
      const [pending, unfinished, decided, executed, runs, events, files, costs, lights] = await Promise.all([
        drafts([f.eq('status', 'pending')], 'created_at', false),
        drafts(
          [
            f.in('status', ['approved', 'edited', 'failed']),
            f.in('level', ['action', 'spend']),
            f.gte('decided_at', stale),
          ],
          'decided_at',
        ),
        drafts([f.gte('decided_at', q.from)], 'decided_at'),
        drafts([f.gte('executed_at', q.from)], 'executed_at'),
        read(q, 'runs', {
          columns: ['id', 'client_id', 'agent_slug', 'automation_id', 'status', 'error', 'created_at'],
          where: [f.gte('created_at', q.from), f.isNull('hidden_at')],
          order: [{ column: 'created_at', desc: true }],
          limit: LIMIT.runs,
        }),
        read(q, 'activity_feed', {
          columns: [
            'type',
            'summary',
            'client_id',
            'actor_agent_slug',
            'subject_type',
            'subject_id',
            'payload',
            'created_at',
          ],
          where: [f.gte('created_at', q.from), f.in('type', NEWS)],
          order: [{ column: 'created_at', desc: true }],
          limit: LIMIT.events,
        }),
        // solo ciò che ha caricato una persona: i file fatti dagli agenti hanno la loro run
        read(
          q,
          'drive_files',
          {
            columns: [
              'client_id',
              'name',
              'url',
              'logical_path',
              'uploaded_by_name',
              'modified_at',
              'indexed_at',
            ],
            where: [f.gte('indexed_at', q.from), f.isNull('run_id'), f.isNull('deleted_at')],
            order: [{ column: 'indexed_at', desc: true }],
            limit: LIMIT.files,
          },
          false,
        ),
        read(q, 'cost_ledger', {
          columns: ['client_id', 'service', 'cost_actual_eur', 'cost_estimated_eur'],
          where: [f.gte('created_at', q.from)],
          order: [{ column: 'created_at', desc: true }],
          limit: LIMIT.costs,
        }),
        g.select('connector_status', {
          columns: ['user_id', 'connector_id', 'light'],
          where: [f.eq('workspace_id', q.workspaceId), f.in('light', ['red', 'yellow'])],
          order: [{ column: 'connector_id' }],
          limit: LIMIT.lights,
        }),
      ]);

      const firstReads: SituationRows['firstReads'] = [];
      const news: SituationEvent[] = [];
      for (const e of events) {
        const at = iso(e.created_at) as string;
        const payload = object(e.payload);
        if (e.type === 'drive.materials_added') {
          // i file nuovi si leggono dall'indice, uno per uno; qui serve solo sapere se la cartella era alla prima lettura
          const clientId = text(e.client_id);
          if (clientId && payload.firstRead === true)
            firstReads.push({ clientId, count: Number(payload.count) || 0, at });
          continue;
        }
        news.push({
          type: e.type as string,
          summary: e.summary as string,
          clientId: text(e.client_id),
          agentSlug: text(e.actor_agent_slug),
          severity: text(payload.severity),
          link: text(payload.link),
          runId: e.subject_type === 'run' ? text(e.subject_id) : null,
          at,
        });
      }
      return {
        open: byId([...pending, ...unfinished]).map(draft),
        decided: byId([...decided, ...executed]).map(draft),
        runs: runs.map((r) => ({
          id: r.id as Id,
          clientId: text(r.client_id),
          agentSlug: r.agent_slug as string,
          automationId: text(r.automation_id),
          status: r.status as SituationRows['runs'][number]['status'],
          error: text(r.error),
          at: iso(r.created_at) as string,
        })),
        events: news,
        files: files
          .filter((x) => FOLDERS.some((p) => (x.logical_path as string).startsWith(p)))
          .map((x) => ({
            clientId: x.client_id as Id,
            name: x.name as string,
            url: x.url as string,
            folder: x.logical_path as string,
            uploadedBy: text(x.uploaded_by_name),
            modifiedAt: iso(x.modified_at) as string,
            seenAt: iso(x.indexed_at) as string,
          })),
        firstReads,
        costs: costs.map((c) => ({
          clientId: text(c.client_id),
          service: c.service as string,
          eur: Number(c.cost_actual_eur ?? c.cost_estimated_eur ?? 0),
        })),
        lights: lights.map((l) => ({
          userId: l.user_id as Id,
          connectorId: l.connector_id as string,
          light: l.light as SituationRows['lights'][number]['light'],
        })),
      };
    },
  };
}
