import {
  STYLE_EXAMPLE_KINDS,
  STYLE_EXAMPLE_ORIGINS,
  STYLE_GHL_STATUSES,
  STYLE_GUIDE_TAG,
  STYLE_RUN_PHASES,
  type StyleExampleKind,
  type StyleExampleOrigin,
  type StyleGhlStatus,
  type StyleRunPhase,
} from '@hq/core';
import { f, type Gateway, HqStoreError, type Row } from './gateway.ts';

/**
 * «Stile e lavori già fatti» di un cliente (decisioni 431-438, migrazione `20261220002600`). Tutte le scritture passano
 * da RPC `security definer`; le letture con le RLS (Capo o assegnati al cliente). Non è un repository dei contratti:
 * lo usano il servizio web e il computer con il loro `Gateway`, come il cambio dell'account Claude.
 */

export interface StyleExampleRow {
  id: string;
  workspaceId: string;
  clientId: string;
  kind: StyleExampleKind;
  origin: StyleExampleOrigin;
  title: string;
  note: string | null;
  url: string | null;
  /** Testo incollato o letto da un file di testo/HTML, o estratto da GHL. Solo per chi prepara la guida e nella scheda. */
  content: string | null;
  fileName: string | null;
  fileBytes: number | null;
  mimeType: string | null;
  ghlRef: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface StyleRunRow {
  id: string;
  workspaceId: string;
  clientId: string;
  requestedBy: string;
  readGhl: boolean;
  phase: StyleRunPhase;
  examplesTotal: number;
  examplesRead: number;
  ghlStatus: StyleGhlStatus | null;
  ghlFound: number;
  memoryId: string | null;
  error: string | null;
  jobId: string | null;
  cancelRequestedAt: string | null;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface StyleGuideMemory {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

export interface NewStyleExample {
  clientId: string;
  kind: StyleExampleKind;
  origin: Exclude<StyleExampleOrigin, 'ghl'>;
  title: string;
  note?: string | null;
  url?: string | null;
  content?: string | null;
  fileName?: string | null;
  fileBytes?: number | null;
  mimeType?: string | null;
}

export interface GhlStyleExample {
  kind: StyleExampleKind;
  title: string;
  url?: string | null;
  content?: string | null;
  ghlRef?: string | null;
}

export interface StyleRunReport {
  phase: Exclude<StyleRunPhase, 'in_coda' | 'annullato'>;
  examplesTotal?: number | null;
  examplesRead?: number | null;
  error?: string | null;
  /** Solo con `fatto`: la guida in Markdown (al massimo 12.000 caratteri), che il DB scrive nella memoria del cliente. */
  guide?: string | null;
}

export interface StyleRepository {
  listExamples(clientId: string): Promise<StyleExampleRow[]>;
  getExample(exampleId: string): Promise<StyleExampleRow | null>;
  addExample(input: NewStyleExample): Promise<StyleExampleRow>;
  removeExample(exampleId: string): Promise<StyleExampleRow>;
  /** L'ultima preparazione della guida per il cliente (null se mai chiesta). */
  latestRun(clientId: string): Promise<StyleRunRow | null>;
  getRun(runId: string): Promise<StyleRunRow | null>;
  /** La guida attiva nella memoria del cliente (null se non c'è). */
  currentGuide(clientId: string): Promise<StyleGuideMemory | null>;
  enqueue(clientId: string, readGhl: boolean): Promise<StyleRunRow>;
  cancel(runId: string): Promise<StyleRunRow>;
  /** Computer di chi ha chiesto: fase, contatori e, alla fine, la guida. */
  report(runId: string, input: StyleRunReport): Promise<StyleRunRow>;
  /** Computer di chi ha chiesto: esito della lettura da GHL ed esempi trovati (sostituiscono quelli precedenti da GHL). */
  reportGhl(runId: string, status: StyleGhlStatus, examples: GhlStyleExample[]): Promise<StyleRunRow>;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const isoOrNull = (v: unknown): string | null => (v == null ? null : iso(v));
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const pick = <T extends string>(v: unknown, all: readonly T[], what: string): T => {
  if (typeof v === 'string' && (all as readonly string[]).includes(v)) return v as T;
  throw new HqStoreError(`${what} sconosciuto: ${String(v)}`);
};

export function mapStyleExample(r: Row): StyleExampleRow {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    clientId: String(r.client_id),
    kind: pick(r.kind, STYLE_EXAMPLE_KINDS, 'tipo di esempio'),
    origin: pick(r.origin, STYLE_EXAMPLE_ORIGINS, "origine dell'esempio"),
    title: String(r.title),
    note: str(r.note),
    url: str(r.url),
    content: str(r.content),
    fileName: str(r.file_name),
    fileBytes: r.file_bytes == null ? null : Number(r.file_bytes),
    mimeType: str(r.mime_type),
    ghlRef: str(r.ghl_ref),
    createdBy: str(r.created_by),
    createdAt: iso(r.created_at),
  };
}

export function mapStyleRun(r: Row): StyleRunRow {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    clientId: String(r.client_id),
    requestedBy: String(r.requested_by),
    readGhl: r.read_ghl === true,
    phase: pick(r.phase, STYLE_RUN_PHASES, 'fase della guida'),
    examplesTotal: Number(r.examples_total ?? 0),
    examplesRead: Number(r.examples_read ?? 0),
    ghlStatus: r.ghl_status == null ? null : pick(r.ghl_status, STYLE_GHL_STATUSES, 'esito di GHL'),
    ghlFound: Number(r.ghl_found ?? 0),
    memoryId: str(r.memory_id),
    error: str(r.error),
    jobId: str(r.job_id),
    cancelRequestedAt: isoOrNull(r.cancel_requested_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    finishedAt: isoOrNull(r.finished_at),
  };
}

export function createStyleRepository(g: Gateway): StyleRepository {
  const run = async (fn: string, args: Row, casts: Record<string, string>, json?: string[]) =>
    mapStyleRun((await g.rpc(fn, args, 'row', { casts, ...(json ? { json } : {}) })) as Row);
  return {
    async listExamples(clientId) {
      const rows = await g.select('client_style_examples', {
        where: [f.eq('client_id', clientId)],
        order: [{ column: 'created_at', desc: true }],
        limit: 100,
      });
      return rows.map(mapStyleExample);
    },
    async getExample(exampleId) {
      const rows = await g.select('client_style_examples', { where: [f.eq('id', exampleId)], limit: 1 });
      return rows[0] ? mapStyleExample(rows[0]) : null;
    },
    async addExample(input) {
      const row = await g.rpc(
        'add_client_style_example',
        {
          p_client_id: input.clientId,
          p_kind: input.kind,
          p_origin: input.origin,
          p_title: input.title,
          p_note: input.note ?? null,
          p_url: input.url ?? null,
          p_content: input.content ?? null,
          p_file_name: input.fileName ?? null,
          p_file_bytes: input.fileBytes ?? null,
          p_mime_type: input.mimeType ?? null,
        },
        'row',
        {
          casts: {
            p_client_id: 'uuid',
            p_kind: 'text',
            p_origin: 'text',
            p_title: 'text',
            p_note: 'text',
            p_url: 'text',
            p_content: 'text',
            p_file_name: 'text',
            p_file_bytes: 'bigint',
            p_mime_type: 'text',
          },
        },
      );
      return mapStyleExample(row as Row);
    },
    async removeExample(exampleId) {
      const row = await g.rpc('remove_client_style_example', { p_id: exampleId }, 'row', {
        casts: { p_id: 'uuid' },
      });
      return mapStyleExample(row as Row);
    },
    async latestRun(clientId) {
      const rows = await g.select('client_style_runs', {
        where: [f.eq('client_id', clientId)],
        order: [{ column: 'created_at', desc: true }],
        limit: 1,
      });
      return rows[0] ? mapStyleRun(rows[0]) : null;
    },
    async getRun(runId) {
      const rows = await g.select('client_style_runs', { where: [f.eq('id', runId)], limit: 1 });
      return rows[0] ? mapStyleRun(rows[0]) : null;
    },
    async currentGuide(clientId) {
      const rows = await g.select('memory_entries', {
        where: [f.eq('client_id', clientId), f.eq('status', 'active')],
        order: [{ column: 'created_at', desc: true }],
        limit: 200,
      });
      const r = rows.find((x) => Array.isArray(x.tags) && (x.tags as unknown[]).includes(STYLE_GUIDE_TAG));
      return r
        ? { id: String(r.id), title: String(r.title), body: String(r.body), updatedAt: iso(r.updated_at) }
        : null;
    },
    enqueue: (clientId, readGhl) =>
      run(
        'enqueue_client_style_guide',
        { p_client_id: clientId, p_read_ghl: readGhl },
        { p_client_id: 'uuid', p_read_ghl: 'boolean' },
      ),
    cancel: (runId) => run('cancel_client_style_guide', { p_id: runId }, { p_id: 'uuid' }),
    report: (runId, input) =>
      run(
        'report_client_style_run',
        {
          p_id: runId,
          p_phase: input.phase,
          p_examples_total: input.examplesTotal ?? null,
          p_examples_read: input.examplesRead ?? null,
          p_error: input.error ?? null,
          p_guide: input.guide ?? null,
        },
        {
          p_id: 'uuid',
          p_phase: 'text',
          p_examples_total: 'integer',
          p_examples_read: 'integer',
          p_error: 'text',
          p_guide: 'text',
        },
      ),
    reportGhl: (runId, status, examples) =>
      run(
        'report_client_style_ghl',
        { p_id: runId, p_status: status, p_examples: examples },
        { p_id: 'uuid', p_status: 'text', p_examples: 'jsonb' },
        ['p_examples'],
      ),
  };
}
