import { buildWorkspaceCatalog, type MemberRole } from '@hq/core';
import type { Gateway } from '@hq/db';
import type {
  AgencySummary,
  Id,
  NewAgencyInput,
  NewAgencyResult,
  PendingInvite,
  PlatformAuditEntry,
  SuspendedAgency,
} from '../src/data/types.ts';
import { DataError } from '../src/data/types.ts';
import { camelRow } from './util.ts';

/**
 * Servizio del super admin di piattaforma (docs/PRODUZIONE.md §8, decisioni 232-235 e 240).
 *
 * Vale in simulazione (PGlite) e in produzione (Supabase) perché passa SOLO da RPC `security definer` che ricontrollano
 * `auth.uid()` (`private.require_platform_admin()`): la barriera vera è nel database, qui non si ripete come seconda
 * fonte di verità. Il gateway è quello della persona (RLS): mai la service-role.
 *
 * Il super admin vede solo dati di servizio; per i dati di lavoro di un'agenzia deve entrare come membro esplicito
 * (`joinAgency`), e la cosa resta nel registro e nel feed dell'agenzia.
 */

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const num = (v: unknown): number => Number(v ?? 0);
const iso = (v: unknown): string | null => (v == null ? null : String(v));

/** "Agenzia Rossi & Figli" → "agenzia-rossi-figli" (solo a-z, 0-9 e trattini, al massimo 40 caratteri). */
export function slugify(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return s;
}

/** Il super admin della sessione? (per la voce di menu e la pagina; non è una barriera). */
export async function amIPlatformAdmin(gw: Gateway): Promise<boolean> {
  return (await gw.rpc('am_i_platform_admin', {}, 'scalar')) === true;
}

export async function listAgencies(gw: Gateway): Promise<AgencySummary[]> {
  const rows = (await gw.rpc('platform_list_workspaces', {}, 'rows')) as Record<string, unknown>[];
  return rows.map((r) => {
    const c = camelRow(r);
    return {
      id: c.id as Id,
      slug: c.slug as string,
      name: c.name as string,
      status: c.status === 'suspended' ? 'suspended' : 'active',
      createdAt: String(c.createdAt),
      suspendedAt: iso(c.suspendedAt),
      suspendedReason: (c.suspendedReason as string | null) ?? null,
      members: num(c.members),
      clients: num(c.clients),
      pendingInvites: num(c.pendingInvites),
      capoEmails: (c.capoEmails as string[] | null) ?? [],
      lastSignInAt: iso(c.lastSignInAt),
      lastActivityAt: iso(c.lastActivityAt),
      devicesOnline: num(c.devicesOnline),
      iAmMember: c.iAmMember === true,
    } satisfies AgencySummary;
  });
}

/** Testo d'invito da copiare (l'email automatica non c'è in tutti gli ambienti: decisione 240). */
export function inviteText(agencyName: string, email: string, appUrl: string): string {
  return [
    `Ciao! Ti ho creato l'agenzia "${agencyName}" su HQ Lab e ti ho invitato come Capo.`,
    `Apri ${appUrl} ed entra con questo indirizzo email (${email}): troverai l'invito: premi «Accetta» e l'agenzia è tua.`,
    'Da lì potrai invitare il tuo team e creare i tuoi clienti.',
  ].join('\n');
}

/** Invio dell'email d'invito. In simulazione è finto (nessuna rete); in produzione l'Edge Function `platform-invite`. */
export interface AgencyMailer {
  sendCapoInvite(input: { email: string; agencyName: string; appUrl: string }): Promise<boolean>;
}

/** Mailer finto: registra cosa avrebbe mandato, non esce mai sulla rete. */
export class FakeAgencyMailer implements AgencyMailer {
  readonly sent: { email: string; agencyName: string; appUrl: string }[] = [];
  async sendCapoInvite(input: { email: string; agencyName: string; appUrl: string }): Promise<boolean> {
    this.sent.push(input);
    return true;
  }
}

/** Il mailer della simulazione (un'istanza sola per processo): i test leggono `simulatedMailer.sent`. */
export const simulatedMailer = new FakeAgencyMailer();

/** Produzione senza servizio email: nessun invio, l'app mostra il testo dell'invito da copiare (decisione 240). */
export const noMailer: AgencyMailer = { sendCapoInvite: async () => false };

export interface CreateAgencyContext {
  /** Nome con cui il super admin compare come Capo delle sue agenzie. */
  displayName: string;
  appUrl: string;
  mailer: AgencyMailer;
}

export async function createAgency(
  gw: Gateway,
  input: NewAgencyInput,
  ctx: CreateAgencyContext,
): Promise<NewAgencyResult> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 80) throw new DataError('invalid', 'Il nome va da 1 a 80 caratteri.');
  const slug = (input.slug?.trim() || slugify(name)).toLowerCase();
  if (!SLUG_RE.test(slug) || slug.length > 40)
    throw new DataError(
      'invalid',
      'Indirizzo non valido: solo lettere minuscole, numeri e trattini (al massimo 40 caratteri).',
    );
  const capoEmail = input.capoEmail?.trim().toLowerCase() ?? '';
  if (capoEmail && (!EMAIL_RE.test(capoEmail) || capoEmail.length > 254))
    throw new DataError('invalid', 'L’email del Capo non è valida.');
  const catalog = buildWorkspaceCatalog();
  const json = { json: ['p_catalog'] };

  if (!capoEmail) {
    // agenzia del super admin: ne diventa Capo (le sue "Giovanni" e "Sales Process")
    const row = (await gw.rpc(
      'create_workspace',
      { p_name: name, p_slug: slug, p_display_name: ctx.displayName, p_catalog: catalog },
      'row',
      json,
    )) as Record<string, unknown>;
    return { agency: { id: row.id as Id, slug: row.slug as string, name: row.name as string }, invite: null };
  }
  // agenzia di altri: il super admin NON ne diventa membro; il primo Capo è invitato (decisione 240)
  const row = (await gw.rpc(
    'platform_create_workspace',
    {
      p_name: name,
      p_slug: slug,
      p_catalog: catalog,
      p_capo_email: capoEmail,
      p_capo_name: input.capoName?.trim() || null,
    },
    'row',
    json,
  )) as Record<string, unknown>;
  const agency = { id: row.id as Id, slug: row.slug as string, name: row.name as string };
  let emailSent = false;
  try {
    emailSent = await ctx.mailer.sendCapoInvite({
      email: capoEmail,
      agencyName: agency.name,
      appUrl: ctx.appUrl,
    });
  } catch {
    emailSent = false; // l'invito è nel DB comunque: resta il testo da copiare
  }
  return {
    agency,
    invite: { email: capoEmail, text: inviteText(agency.name, capoEmail, ctx.appUrl), emailSent },
  };
}

export async function setAgencyStatus(
  gw: Gateway,
  workspaceId: Id,
  status: 'active' | 'suspended',
  reason: string | null,
): Promise<void> {
  await gw.rpc(
    'platform_set_workspace_status',
    { p_workspace_id: workspaceId, p_status: status, p_reason: status === 'suspended' ? reason : null },
    'row',
  );
}

/** Entra come membro ESPLICITO (assistenza): resta nel registro e nel feed dell'agenzia. */
export async function joinAgency(
  gw: Gateway,
  workspaceId: Id,
  role: MemberRole,
  displayName: string | null,
): Promise<void> {
  await gw.rpc(
    'platform_join_workspace',
    { p_workspace_id: workspaceId, p_role: role, p_display_name: displayName },
    'row',
    { casts: { p_role: 'public.member_role' } },
  );
}

export async function leaveAgency(gw: Gateway, workspaceId: Id): Promise<void> {
  await gw.rpc('platform_leave_workspace', { p_workspace_id: workspaceId }, 'scalar');
}

/** Registro delle azioni del super admin (le RLS lo mostrano solo a lui), dalla più recente. */
export async function listPlatformAudit(gw: Gateway, limit = 200): Promise<PlatformAuditEntry[]> {
  const [rows, agencies] = await Promise.all([
    gw.select('platform_audit', { order: [{ column: 'at', desc: true }], limit }),
    listAgencies(gw),
  ]);
  const names = new Map(agencies.map((a) => [a.id, a.name]));
  return rows.map((r) => {
    const c = camelRow(r);
    const detail = (c.detail as Record<string, unknown> | null) ?? {};
    const wsId = (c.workspaceId as Id | null) ?? null;
    return {
      id: c.id as Id,
      at: String(c.at),
      action: c.action as PlatformAuditEntry['action'],
      actorUserId: (c.actorUserId as Id | null) ?? null,
      workspaceId: wsId,
      workspaceName: (wsId && names.get(wsId)) || (typeof detail.name === 'string' ? detail.name : null),
      targetEmail: (c.targetEmail as string | null) ?? null,
      detail,
    };
  });
}

/** I miei inviti in attesa (RPC `list_my_invites`): solo agenzia, ruolo, chi invita e scadenza. */
export async function listMyInvites(gw: Gateway): Promise<PendingInvite[]> {
  const rows = (await gw.rpc('list_my_invites', {}, 'rows')) as Record<string, unknown>[];
  return rows.map((r) => {
    const c = camelRow(r);
    return {
      id: c.id as Id,
      workspaceId: c.workspaceId as Id,
      workspaceName: c.workspaceName as string,
      role: c.role as MemberRole,
      invitedByName: (c.invitedByName as string | null) ?? null,
      createdAt: String(c.createdAt),
      expiresAt: String(c.expiresAt),
    };
  });
}

/** Accetta UN invito: la RPC controlla email verificata, scadenza e agenzia attiva. Restituisce l'agenzia in cui sono entrato. */
export async function acceptInvite(gw: Gateway, inviteId: Id): Promise<Id> {
  const row = (await gw.rpc('accept_workspace_invite', { p_invite_id: inviteId }, 'row')) as Record<
    string,
    unknown
  >;
  return camelRow(row).workspaceId as Id;
}

export async function declineInvite(gw: Gateway, inviteId: Id): Promise<void> {
  await gw.rpc('decline_workspace_invite', { p_invite_id: inviteId }, 'scalar');
}

/** Le agenzie sospese di cui faccio parte (nome e motivo): sparirebbero senza spiegazione dalla scelta del workspace. */
export async function listSuspendedAgencies(gw: Gateway): Promise<SuspendedAgency[]> {
  const rows = (await gw.rpc('my_suspended_workspaces', {}, 'rows')) as Record<string, unknown>[];
  return rows.map((r) => {
    const c = camelRow(r);
    return {
      id: c.id as Id,
      name: c.name as string,
      suspendedAt: iso(c.suspendedAt),
      reason: (c.suspendedReason as string | null) ?? null,
    };
  });
}
