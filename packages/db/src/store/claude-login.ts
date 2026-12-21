import { f, type Gateway, HqStoreError, type Row } from './gateway.ts';

/**
 * Cambio dell'account Claude dall'app e indirizzi "Autorizza" dei connettori (decisioni 401-408). Tutto passa da RPC
 * `security definer` (migrazione `20261220002500`): nessuna scrittura diretta. Mai token né credenziali di Claude; il
 * codice incollato non si legge mai da qui: lo consegna solo `takeCode`, che lo cancella.
 */
export const CLAUDE_LOGIN_PHASES = [
  'in_coda',
  'avvio',
  'attesa_browser',
  'attesa_codice',
  'verifica',
  'fatto',
  'errore',
  'annullato',
] as const;
export type ClaudeLoginPhase = (typeof CLAUDE_LOGIN_PHASES)[number];

export const CLAUDE_LOGIN_OPEN_PHASES: readonly ClaudeLoginPhase[] = [
  'in_coda',
  'avvio',
  'attesa_browser',
  'attesa_codice',
  'verifica',
];

export interface ClaudeLoginSessionRow {
  id: string;
  workspaceId: string;
  phase: ClaudeLoginPhase;
  /** Indirizzo di accesso di claude.ai (pubblico, scade); null finché il computer non l'ha riportato. */
  loginUrl: string | null;
  /** `claude auth login` ha chiesto "Paste code here". */
  needsCode: boolean;
  /** La persona ha incollato un codice e il computer non l'ha ancora preso. */
  codePending: boolean;
  message: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

export interface ConnectorAuthLinkRow {
  serverName: string;
  connectorId: string | null;
  /** null = l'id del server non si è trovato: ripiego con le istruzioni. */
  url: string | null;
}

export interface ClaudeLoginReport {
  phase: Exclude<ClaudeLoginPhase, 'in_coda' | 'annullato'>;
  url?: string | null;
  needsCode?: boolean | null;
  message?: string | null;
}

export interface ClaudeLoginRepository {
  enqueue(workspaceId: string): Promise<ClaudeLoginSessionRow>;
  /** L'ultima sessione di cambio account della persona in questa agenzia (RLS: solo la sua). */
  latest(workspaceId: string): Promise<ClaudeLoginSessionRow | null>;
  submitCode(sessionId: string, code: string): Promise<ClaudeLoginSessionRow>;
  cancel(sessionId: string): Promise<ClaudeLoginSessionRow>;
  /** Computer: riporta fase/indirizzo; restituisce la riga (se la persona ha annullato lo si vede dalla fase). */
  report(sessionId: string, input: ClaudeLoginReport): Promise<ClaudeLoginSessionRow>;
  /** Computer: prende il codice incollato (lo cancella dal DB); null se non c'è. */
  takeCode(sessionId: string): Promise<string | null>;
  /** Computer: sostituisce gli indirizzi "Autorizza" della persona. */
  reportAuthLinks(workspaceId: string, deviceId: string, links: ConnectorAuthLinkRow[]): Promise<number>;
  listAuthLinks(workspaceId: string): Promise<ConnectorAuthLinkRow[]>;
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());

export function mapClaudeLoginSession(r: Row): ClaudeLoginSessionRow {
  const phase = String(r.phase);
  if (!(CLAUDE_LOGIN_PHASES as readonly string[]).includes(phase))
    throw new HqStoreError(`fase dell'accesso sconosciuta: ${phase}`);
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    phase: phase as ClaudeLoginPhase,
    loginUrl: typeof r.login_url === 'string' ? r.login_url : null,
    needsCode: r.needs_code === true,
    codePending: r.code_pending === true,
    message: typeof r.message === 'string' ? r.message : null,
    expiresAt: iso(r.expires_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    finishedAt: r.finished_at == null ? null : iso(r.finished_at),
  };
}

export function createClaudeLoginRepository(g: Gateway): ClaudeLoginRepository {
  const one = async (fn: string, args: Row, casts: Record<string, string>) =>
    mapClaudeLoginSession((await g.rpc(fn, args, 'row', { casts })) as Row);
  return {
    enqueue: (workspaceId) =>
      one('enqueue_claude_account_switch', { p_workspace_id: workspaceId }, { p_workspace_id: 'uuid' }),
    async latest(workspaceId) {
      const rows = await g.select('claude_login_sessions', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'created_at', desc: true }],
        limit: 1,
      });
      return rows[0] ? mapClaudeLoginSession(rows[0]) : null;
    },
    submitCode: (sessionId, code) =>
      one('submit_claude_login_code', { p_id: sessionId, p_code: code }, { p_id: 'uuid' }),
    cancel: (sessionId) => one('cancel_claude_account_switch', { p_id: sessionId }, { p_id: 'uuid' }),
    report: (sessionId, input) =>
      one(
        'report_claude_login',
        {
          p_id: sessionId,
          p_phase: input.phase,
          p_url: input.url ?? null,
          p_needs_code: input.needsCode ?? null,
          p_message: input.message ?? null,
        },
        { p_id: 'uuid', p_url: 'text', p_needs_code: 'boolean', p_message: 'text' },
      ),
    async takeCode(sessionId) {
      const v = await g.rpc('take_claude_login_code', { p_id: sessionId }, 'scalar', {
        casts: { p_id: 'uuid' },
      });
      return typeof v === 'string' && v ? v : null;
    },
    async reportAuthLinks(workspaceId, deviceId, links) {
      const n = await g.rpc(
        'report_connector_auth_links',
        { p_workspace_id: workspaceId, p_device_id: deviceId, p_links: links },
        'scalar',
        { casts: { p_workspace_id: 'uuid', p_device_id: 'uuid' }, json: ['p_links'] },
      );
      return Number(n ?? 0);
    },
    async listAuthLinks(workspaceId) {
      const rows = await g.select('connector_auth_links', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'server_name' }],
        limit: 50,
      });
      return rows.map((r) => ({
        serverName: String(r.server_name),
        connectorId: typeof r.connector_id === 'string' ? r.connector_id : null,
        url: typeof r.url === 'string' ? r.url : null,
      }));
    },
  };
}
