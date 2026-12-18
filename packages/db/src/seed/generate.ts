import {
  AGENT_CATALOG,
  DEFAULT_FOLDER_TEMPLATE,
  DEFAULT_TAXONOMY,
  DEMO_USER_IDS,
  sectorId,
  WORKSPACE_IDS,
} from '@hq/core';
import {
  clientAccounts,
  clientAssignments,
  clientSectors,
  devices,
  members,
  pilotClient,
  workspaces,
} from '@hq/core/fixtures';
import { insert, type SqlValue } from './sql.ts';

const HEADER = `-- File generato da packages/db/src/seed (pnpm db:seed:gen). Non modificare a mano.
`;

/**
 * Seed di base: workspace, impostazioni (tetto 0 €, template cartelle), tassonomia,
 * agenti del catalogo, cliente pilota finto con account finti e settore.
 * I toggle degli agenti del cliente li crea il trigger su clients (accesi solo Charles Xavier, Victor Stone, Alfred).
 */
export function generateSeedSql(): string {
  const parts: string[] = [HEADER, '-- Workspace\n'];
  parts.push(
    insert(
      'public.workspaces',
      workspaces.map((w) => ({ id: w.id, slug: w.slug, name: w.name })),
    ),
  );

  parts.push('\n-- Impostazioni: tetto di spesa 0 €, template cartelle Drive, briefing alle 08:00\n');
  parts.push(
    insert(
      'public.workspace_settings',
      workspaces.map((w) => ({
        workspace_id: w.id,
        monthly_spend_cap_eur: 0,
        folder_template: { json: DEFAULT_FOLDER_TEMPLATE },
        expected_agency_accounts: { json: {} },
        timezone: 'Europe/Rome',
        briefing_time: '08:00',
      })),
    ),
  );

  parts.push('\n-- Tassonomia dei settori (per workspace)\n');
  for (const w of workspaces) {
    const roots: Array<Record<string, SqlValue>> = [];
    const children: Array<Record<string, SqlValue>> = [];
    for (const root of DEFAULT_TAXONOMY) {
      roots.push({
        id: sectorId(w.id, root.slug),
        workspace_id: w.id,
        slug: root.slug,
        name: root.name,
        parent_id: null,
      });
      for (const c of root.children) {
        children.push({
          id: sectorId(w.id, c.slug),
          workspace_id: w.id,
          slug: c.slug,
          name: c.name,
          parent_id: sectorId(w.id, root.slug),
        });
      }
    }
    parts.push(insert('public.sectors', roots), insert('public.sectors', children));
  }

  parts.push('\n-- Agenti dal catalogo (packages/core/src/catalog/agents.ts)\n');
  parts.push(
    insert(
      'public.agents',
      workspaces.flatMap((w) =>
        AGENT_CATALOG.map((a) => ({
          workspace_id: w.id,
          slug: a.slug,
          name: a.name,
          role: a.role,
          color: a.color,
          station: a.station.slug,
          version: '0.0.0',
          phase1: a.phase1,
          enabled: true,
        })),
      ),
    ),
  );

  parts.push('\n-- Cliente pilota finto (docs/DOMANDE.md, punto 4)\n');
  const c = pilotClient;
  parts.push(
    insert('public.clients', [
      {
        id: c.id,
        workspace_id: c.workspaceId,
        slug: c.slug,
        name: c.name,
        status: c.status,
        website: c.website,
        description: c.description,
        brand_voice: c.brandVoice,
        services: c.services,
        price_list: { json: c.priceList },
        competitors: { json: c.competitors },
        monthly_spend_cap_eur: c.monthlySpendCapEur,
      },
    ]),
  );
  parts.push(
    insert(
      'public.client_accounts',
      clientAccounts.map((a) => ({
        id: a.id,
        workspace_id: a.workspaceId,
        client_id: a.clientId,
        service: a.service,
        kind: a.kind,
        external_id: a.externalId,
        label: a.label,
      })),
    ),
  );
  parts.push(
    insert(
      'public.client_sectors',
      clientSectors.map((s) => ({
        workspace_id: s.workspaceId,
        client_id: s.clientId,
        sector_id: s.sectorId,
        confidence: s.confidence,
        source: s.source,
        confirmed: s.confirmed,
        is_primary: s.isPrimary,
      })),
    ),
  );
  return parts.join('');
}

const DEMO_EMAILS: Record<string, string> = Object.fromEntries(members.map((m) => [m.userId, m.email]));
const DEMO_NAMES: Record<string, string> = Object.fromEntries(members.map((m) => [m.userId, m.displayName]));

/**
 * Seed demo: SOLO in locale e nei test, mai sul progetto Supabase di produzione.
 * Utenti finti di docs/DOMANDE.md, membri, assegnazioni sul cliente pilota, computer.
 */
export function generateDemoSeedSql(): string {
  const parts: string[] = [
    HEADER,
    '-- SOLO LOCALE/TEST: utenti finti. Non applicare al progetto Supabase di produzione.\n\n',
  ];
  parts.push(
    insert(
      'auth.users',
      Object.values(DEMO_USER_IDS).map((id) => ({
        instance_id: '00000000-0000-0000-0000-000000000000',
        id,
        aud: 'authenticated',
        role: 'authenticated',
        email: DEMO_EMAILS[id] ?? null,
        encrypted_password: '',
        email_confirmed_at: { raw: 'now()' },
        raw_app_meta_data: { json: { provider: 'email', providers: ['email'] } },
        raw_user_meta_data: { json: { display_name: DEMO_NAMES[id] ?? null } },
        created_at: { raw: 'now()' },
        updated_at: { raw: 'now()' },
      })),
    ),
  );
  parts.push(
    insert(
      'public.members',
      members.map((m) => ({
        id: m.id,
        workspace_id: m.workspaceId,
        user_id: m.userId,
        role: m.role,
        display_name: m.displayName,
        email: m.email,
        avatar_color: m.avatarColor,
      })),
    ),
  );
  parts.push(
    insert(
      'public.client_assignments',
      clientAssignments.map((a) => ({
        workspace_id: a.workspaceId,
        client_id: a.clientId,
        user_id: a.userId,
      })),
    ),
  );
  parts.push(
    insert(
      'public.devices',
      devices.map((d) => ({
        id: d.id,
        workspace_id: d.workspaceId,
        user_id: d.userId,
        machine_id: d.machineId,
        name: d.name,
        platform: d.platform,
        app_version: d.appVersion,
        capabilities: d.capabilities,
      })),
    ),
  );
  return parts.join('');
}

export const SEED_FILES = { base: 'seed.sql', demo: 'seed-demo.sql' } as const;
export { WORKSPACE_IDS };
