import { AGENT_CATALOG } from '../catalog/agents.ts';
import type { AgentManifest, Id, TeamState } from '../contracts/index.ts';
import { DEFAULT_TIME_ZONE, romeMonth } from '../defaults/time.ts';
import type { HqStore } from '../store/extensions.ts';

/**
 * L'orchestratore (Zeno, `nick-fury`) è l'agente che pianifica le catene di altri agenti: le sue automazioni usano lo
 * pseudo-strumento `agents`. Solo lui riceve lo stato della squadra nel contesto (decisione 133).
 */
export function isOrchestrator(manifest: Pick<AgentManifest, 'automations'>): boolean {
  return manifest.automations.some((a) => a.tools.includes('agents'));
}

const LIGHTS = ['green', 'yellow', 'red', 'grey'] as const;
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Stato della squadra letto dal DB al momento del lancio, con la sessione di chi esegue (RLS): accensioni per il
 * cliente (o su quanti clienti, nelle run di workspace), automazioni accese, spie dei connettori, tetto di spesa
 * residuo. Solo dati strutturati: nessun testo libero (il dettaglio delle spie resta fuori).
 */
export async function composeTeamState(
  store: HqStore,
  params: {
    workspaceId: Id;
    clientId: Id | null;
    /** Manifest degli agenti installati (di solito dal registry). */
    manifests: readonly AgentManifest[];
    now: Date;
  },
): Promise<TeamState> {
  const { workspaceId, clientId } = params;
  const manifests = [...params.manifests].sort((a, b) => a.id.localeCompare(b.id));
  const hero = (slug: string, fallback: string) =>
    AGENT_CATALOG.find((c) => c.slug === slug)?.hero.name ?? fallback;
  const activeAutomations = (m: AgentManifest) =>
    m.phase1 === 'active' ? m.automations.filter((a) => a.phase1 === 'active') : [];

  let agents: TeamState['agents'];
  if (clientId) {
    const [toggles, overrides] = await Promise.all([
      store.clients.listAgentToggles(clientId),
      store.clients.listAutomationOverrides(clientId),
    ]);
    const on = new Map(toggles.map((t) => [t.agentSlug, t.enabled]));
    const over = new Map(overrides.map((o) => [o.automationId, o.enabled]));
    agents = manifests.map((m) => {
      const enabled = on.get(m.id) === true;
      return {
        slug: m.id,
        hero: hero(m.id, m.name),
        phase1: m.phase1,
        enabledForClient: enabled,
        clientsEnabled: null,
        automationsOn: enabled
          ? activeAutomations(m)
              .filter((a) => over.get(a.id) ?? a.defaultEnabled)
              .map((a) => a.id)
          : [],
      };
    });
  } else {
    const clients = (await store.clients.list(workspaceId)).filter(
      (c) => c.status === 'active' || c.status === 'onboarding',
    );
    const counts = new Map<string, number>();
    for (const c of clients)
      for (const t of await store.clients.listAgentToggles(c.id))
        if (t.enabled) counts.set(t.agentSlug, (counts.get(t.agentSlug) ?? 0) + 1);
    agents = manifests.map((m) => ({
      slug: m.id,
      hero: hero(m.id, m.name),
      phase1: m.phase1,
      enabledForClient: null,
      clientsEnabled: counts.get(m.id) ?? 0,
      automationsOn: activeAutomations(m)
        .filter((a) => a.defaultEnabled)
        .map((a) => a.id),
    }));
  }

  const statuses = await store.collaboration.listConnectorStatus(workspaceId);
  const byConnector = new Map<string, Record<(typeof LIGHTS)[number], number>>();
  for (const s of statuses) {
    const row = byConnector.get(s.connectorId) ?? { green: 0, yellow: 0, red: 0, grey: 0 };
    row[s.light] += 1;
    byConnector.set(s.connectorId, row);
  }
  const connectors = [...byConnector.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([connectorId, lights]) => ({ connectorId, ...lights }));

  const settings = await store.workspaces.getSettings(workspaceId);
  const timeZone = settings.timezone ?? DEFAULT_TIME_ZONE;
  const month = romeMonth(params.now, timeZone);
  const spent = await store.costs.monthTotalEur(workspaceId, month, { timeZone });
  const client = clientId ? await store.clients.get(clientId) : null;
  const clientCap = client?.monthlySpendCapEur ?? null;
  const clientSpent = clientId
    ? await store.costs.monthTotalEur(workspaceId, month, { timeZone, clientId })
    : null;
  return {
    clientId,
    agents,
    connectors,
    spend: {
      workspaceMonthlyCapEur: settings.monthlySpendCapEur,
      spentThisMonthEur: round2(spent),
      workspaceRemainingEur: round2(Math.max(0, settings.monthlySpendCapEur - spent)),
      clientMonthlyCapEur: clientCap,
      clientSpentThisMonthEur: clientSpent === null ? null : round2(clientSpent),
      clientRemainingEur:
        clientCap === null || clientSpent === null ? null : round2(Math.max(0, clientCap - clientSpent)),
    },
  };
}

/** Lo stato della squadra in Markdown, per il contesto della run dell'orchestratore. */
export function renderTeamState(team: TeamState): string {
  const yes = (b: boolean | null) => (b === null ? '—' : b ? 'sì' : 'no');
  const rows = team.agents.map(
    (a) =>
      `| \`${a.slug}\` | ${a.hero} | ${a.phase1 === 'active' ? 'attivo' : 'in arrivo'} | ${
        team.clientId ? yes(a.enabledForClient) : `${a.clientsEnabled ?? 0} clienti`
      } | ${a.automationsOn.length ? a.automationsOn.map((x) => `\`${x}\``).join(', ') : '—'} |`,
  );
  const lights = team.connectors.length
    ? team.connectors
        .map(
          (c) =>
            `- \`${c.connectorId}\`: ${c.green} verdi, ${c.yellow} gialle, ${c.red} rosse, ${c.grey} grigie`,
        )
        .join('\n')
    : '- Nessuna spia registrata (Bit non ha ancora controllato i collegamenti): connettori da verificare.';
  const s = team.spend;
  const spend = [
    `- Tetto mensile del workspace: ${s.workspaceMonthlyCapEur} €; speso nel mese: ${s.spentThisMonthEur} €; residuo: ${s.workspaceRemainingEur} €${s.workspaceMonthlyCapEur === 0 ? ' (tetto 0 €: ogni spesa a consumo chiede la conferma del Capo)' : ''}.`,
    s.clientMonthlyCapEur !== null
      ? `- Sotto-tetto del cliente: ${s.clientMonthlyCapEur} €; speso dal cliente nel mese: ${s.clientSpentThisMonthEur ?? 0} €; residuo: ${s.clientRemainingEur ?? 0} €.`
      : team.clientId
        ? `- Nessun sotto-tetto del cliente; speso dal cliente nel mese: ${s.clientSpentThisMonthEur ?? 0} €.`
        : '',
  ]
    .filter(Boolean)
    .join('\n');
  return [
    '## Stato della squadra (dal DB, al momento del lancio)',
    team.clientId
      ? 'Agenti accesi per il cliente della run e automazioni che per lui partono da sole. Vale questo, non la tabella del prompt, per sapere cosa è acceso. Una che qui non compare si può comunque usare come passo di un piano, se il suo agente è acceso.'
      : 'Run di workspace: su quanti clienti è acceso ogni agente e le automazioni accese di default.',
    '',
    `| Agente | Eroe | Fase 1 | ${team.clientId ? 'Acceso per il cliente' : 'Acceso su'} | Partono da sole |`,
    '|---|---|---|---|---|',
    ...rows,
    '',
    '### Spie dei connettori',
    lights,
    '',
    '### Spesa del mese',
    spend,
  ].join('\n');
}
