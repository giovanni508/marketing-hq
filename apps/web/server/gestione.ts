import {
  AGENT_CATALOG,
  type Client,
  ClientDetailsPatch,
  ClientProfilePatch,
  type Device,
  type HqStore,
  type Id,
  type Member,
  type MemberRole,
} from '@hq/core';
import { createClientProfileRepository, f, type Gateway } from '@hq/db/supabase';
import {
  type ConnectionsMatrix,
  type CreateClientResult,
  DataError,
  type InviteView,
  type NewClientForm,
} from '../src/data/types.ts';
import { buildConnectionsMatrix, type MatrixDevice } from '../src/lib/connections-matrix.ts';

/**
 * Gestione di clienti, inviti e connessioni (pezzi F3, F4, F5 di docs/PRODUZIONE.md): la logica sta qui, in un file
 * a sé, e `BackendService` la chiama con poche righe. Così il servizio di produzione (B1) potrà cambiare i due
 * ganci che dipendono dal runtime (`drive`) senza riscrivere nulla.
 */

export interface GestioneCtx {
  role: MemberRole;
  members: Member[];
  assignments: { clientId: Id; userId: Id }[];
}

export interface GestioneEnv {
  store: HqStore;
  gw: Gateway;
  userId: string;
  ctx: GestioneCtx;
  /** Ganci del runtime: in simulazione il Drive su disco, in produzione un job `drive_sync` sul computer. */
  drive: {
    /** Dal testo scritto nel campo "cartella Drive" alla cartella radice del cliente (id e link). */
    resolve(raw: string): Promise<{ id: string; url: string }>;
    /**
     * `true` (produzione): il link lo salva la RPC `create_client`. `false` (Drive simulato, dove la cartella può
     * anche essere un nome appena creato): la radice si salva dopo, con l'id già risolto.
     */
    rpcSavesLink: boolean;
    /** Le sottocartelle del template. `done` = fatte adesso, `queued` = job in coda per un computer con Drive. */
    ensureStructure(workspaceId: Id, clientId: Id, rootFolderId: string): Promise<'done' | 'queued'>;
  };
}

const text = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim();
  return t ? t : null;
};

// ------------------------------------------------------------------ Nuovo cliente (decisioni 221-222, 276)

/**
 * Crea il cliente con la RPC `create_client` (una transazione: scheda, settore, account, cartella Drive, assegnazioni)
 * e poi prepara ciò che la RPC non fa: le sottocartelle di Drive. I toggle degli agenti li crea il trigger del DB,
 * il canale di chat esiste da sé.
 */
export async function createClientFlow(
  env: GestioneEnv,
  ws: Id,
  input: NewClientForm,
): Promise<CreateClientResult> {
  const { role } = env.ctx;
  if (role !== 'capo' && role !== 'manager')
    throw new DataError('forbidden', 'Solo il Capo o un Manager può creare un cliente.');
  if (role === 'manager' && input.assigneeUserIds?.some((u) => u !== env.userId))
    throw new DataError('forbidden', 'Solo il Capo può assegnare il cliente ad altre persone.');

  const drive = text(input.driveFolderUrl);
  // se la cartella non si risolve, non si crea nemmeno il cliente
  const root = drive ? await env.drive.resolve(drive) : null;
  const client = await env.store.clients.createNew({
    ...input,
    workspaceId: ws,
    name: input.name.trim(),
    slug: text(input.slug),
    notes: text(input.notes),
    website: text(input.website),
    driveFolderUrl: root && env.drive.rpcSavesLink ? root.url : null,
  });

  // il cliente c'è già: un profilo non salvato si dice, non diventa un errore che fa ricreare il cliente da capo
  const profile = input.profile
    ? await writeClientProfile(env, client.id, input.profile).then(
        () => 'saved' as const,
        () => 'failed' as const,
      )
    : undefined;
  const toggles = await env.store.clients.listAgentToggles(client.id);
  const enabledAgents = toggles
    .filter((t) => t.enabled)
    .flatMap((t) => {
      const a = AGENT_CATALOG.find((x) => x.slug === t.agentSlug);
      return a ? [{ slug: a.slug, name: a.name }] : [];
    });

  let driveState: CreateClientResult['drive'] = 'none';
  if (root) {
    try {
      if (!env.drive.rpcSavesLink)
        await env.store.clients.upsertDriveFolders([
          {
            workspaceId: ws,
            clientId: client.id,
            driveFolderId: root.id,
            logicalPath: '',
            url: root.url,
            isRoot: true,
          },
        ]);
      const rootId =
        (await env.store.clients.listDriveFolders(client.id)).find((x) => x.isRoot)?.driveFolderId ?? root.id;
      driveState = await env.drive.ensureStructure(ws, client.id, rootId);
    } catch {
      // il cliente c'è già: le cartelle si rifanno dalla scheda ("Crea struttura")
      driveState = 'failed';
    }
  }
  return {
    client: client as Client,
    enabledAgents,
    chatChannel: `cliente:${client.id}`,
    drive: driveState,
    ...(profile ? { profile } : {}),
  };
}

// ------------------------------------------------------------------ Profilo del cliente (decisione 532)

const PROFILE_LABELS: Record<string, string> = {
  brandVoice: 'tono di voce',
  services: 'servizi',
  priceList: 'listino',
  competitors: 'concorrenti',
  offers: 'offerte',
};

/** Scrive i soli campi indicati, come la persona (le RLS ammettono il Capo e il Manager assegnato). */
export async function writeClientProfile(
  env: Pick<GestioneEnv, 'gw'>,
  clientId: Id,
  patch: ClientProfilePatch,
): Promise<string[]> {
  const fields = ClientProfilePatch.parse(patch);
  if (fields.brandVoice === '') fields.brandVoice = null;
  const changed = Object.entries(fields).flatMap(([k, v]) =>
    v === undefined ? [] : [PROFILE_LABELS[k] ?? k],
  );
  if (changed.length > 0) await createClientProfileRepository(env.gw).save(clientId, fields);
  return changed;
}

// ------------------------------------------------------------------ Dati di base del cliente (decisione 542)

const DETAIL_LABELS: Record<keyof ClientDetailsPatch, string> = {
  name: 'nome',
  sectorId: 'settore',
  notes: 'note',
  website: 'sito',
  status: 'stato',
};

/** Scrive i soli campi indicati, come la persona. Il settore scelto diventa quello principale: gli altri restano. */
export async function writeClientDetails(
  env: Pick<GestioneEnv, 'gw' | 'store'>,
  clientId: Id,
  patch: ClientDetailsPatch,
): Promise<string[]> {
  const p = ClientDetailsPatch.parse(patch);
  const repo = createClientProfileRepository(env.gw);
  if (p.sectorId !== undefined) {
    const others = (await repo.sectors(clientId)).filter((s) => !s.isPrimary && s.sectorId !== p.sectorId);
    await env.store.clientExtras.setSectors(
      clientId,
      p.sectorId
        ? [
            { sectorId: p.sectorId, confidence: 1, isPrimary: true, source: 'person', confirmed: true },
            ...others,
          ]
        : [],
    );
  }
  const row = {
    ...(p.name !== undefined ? { name: p.name } : {}),
    ...(p.website !== undefined ? { website: p.website } : {}),
    ...(p.notes !== undefined ? { description: text(p.notes) } : {}),
    ...(p.status !== undefined ? { status: p.status } : {}),
  };
  if (Object.keys(row).length > 0) await repo.saveDetails(clientId, row);
  return (Object.keys(DETAIL_LABELS) as (keyof ClientDetailsPatch)[]).flatMap((k) =>
    p[k] === undefined ? [] : [DETAIL_LABELS[k]],
  );
}

// ------------------------------------------------------------------ Inviti (decisione 219, 277)

export async function listInviteViews(env: GestioneEnv, ws: Id): Promise<InviteView[]> {
  // solo il Capo li legge (RLS): per gli altri l'elenco è vuoto, non un errore
  if (env.ctx.role !== 'capo') return [];
  const rows = await env.store.workspaces.listInvites(ws);
  return rows
    .filter((i) => !i.acceptedAt)
    .map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      displayName: i.displayName,
      invitedByName: env.ctx.members.find((m) => m.userId === i.invitedBy)?.displayName ?? null,
      createdAt: i.createdAt,
      expiresAt: i.expiresAt,
    }));
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Il Capo invita un'email con un ruolo, solo in questo workspace. Nessuna email parte da HQ. */
export async function inviteFlow(
  env: GestioneEnv,
  ws: Id,
  email: string,
  role: MemberRole,
  displayName?: string | null,
): Promise<void> {
  if (env.ctx.role !== 'capo') throw new DataError('forbidden', 'Solo il Capo può invitare persone.');
  const e = email.trim().toLowerCase();
  if (!EMAIL.test(e) || e.length > 254)
    throw new DataError('invalid', 'Inserisci un indirizzo email valido.');
  if (env.ctx.members.some((m) => m.email.toLowerCase() === e))
    throw new DataError('conflict', 'Questa persona è già nel team.');
  const open = (await env.store.workspaces.listInvites(ws)).find((i) => !i.acceptedAt && i.email === e);
  if (open)
    throw new DataError(
      'conflict',
      'Questa email ha già un invito in attesa: se è scaduto o sbagliato, revocalo e rifallo.',
    );
  const name = text(displayName);
  if (name && name.length > 80)
    throw new DataError('invalid', 'Il nome può essere lungo al massimo 80 caratteri.');
  await env.store.workspaces.invite({ workspaceId: ws, email: e, role, displayName: name });
}

export async function revokeInviteFlow(env: GestioneEnv, ws: Id, inviteId: Id): Promise<void> {
  if (env.ctx.role !== 'capo') throw new DataError('forbidden', 'Solo il Capo può revocare un invito.');
  // l'invito deve essere di questo workspace (la RLS lo garantirebbe, ma l'errore sarebbe poco chiaro)
  const mine = (await env.store.workspaces.listInvites(ws)).find((i) => i.id === inviteId);
  if (!mine) throw new DataError('not_found', 'Invito non trovato: forse è già stato accettato o revocato.');
  await env.store.workspaces.revokeInvite(inviteId);
}

// ------------------------------------------------------------------ Connessioni (decisione 229, 278)

export async function connectionsFlow(
  env: GestioneEnv,
  ws: Id,
  clientId: Id | null,
  nowMs: number,
): Promise<ConnectionsMatrix> {
  const [devices, statuses, toggles, accounts, client] = await Promise.all([
    env.gw.select('devices', { where: [f.eq('workspace_id', ws)] }),
    env.store.collaboration.listConnectorStatus(ws),
    clientId ? env.store.clients.listAgentToggles(clientId) : Promise.resolve([]),
    clientId ? env.store.clientExtras.listAccounts(clientId) : Promise.resolve([]),
    clientId ? env.store.clients.get(clientId) : Promise.resolve(null),
  ]);
  if (clientId && (!client || client.workspaceId !== ws))
    throw new DataError('not_found', 'Cliente non trovato.');
  const devs: MatrixDevice[] = devices.map((d) => ({
    id: d.id as string,
    userId: d.user_id as string,
    name: d.name as string,
    platform: d.platform as Device['platform'],
    capabilities: (d.capabilities as string[] | null) ?? [],
    lastSeenAt: new Date(d.last_seen_at as string).toISOString(),
    pausedUntil: d.paused_until ? new Date(d.paused_until as string).toISOString() : null,
  }));
  return buildConnectionsMatrix({
    nowMs,
    client: client
      ? { id: client.id, name: client.name, accountServices: accounts.map((a) => a.service) }
      : null,
    members: env.ctx.members.map((m) => ({
      userId: m.userId,
      displayName: m.displayName,
      role: m.role,
      avatarColor: m.avatarColor,
    })),
    assignedUserIds: env.ctx.assignments.filter((a) => a.clientId === clientId).map((a) => a.userId),
    devices: devs,
    statuses: statuses.map((s) => ({
      userId: s.userId,
      connectorId: s.connectorId,
      light: s.light,
      accountLabel: s.accountLabel,
      lastCheckedAt: s.lastCheckedAt,
    })),
    agents: AGENT_CATALOG.map((entry) => ({
      entry,
      enabled: clientId ? (toggles.find((t) => t.agentSlug === entry.slug)?.enabled ?? false) : true,
    })),
  });
}
