/**
 * "Collega con Claude" (decisioni 350-357): logica pura della pagina, dell'avviso nella Caverna e della colonna
 * "Claude collegato" per il Capo. Parte dai dati che l'app ha già (matrice delle connessioni e inventario dei
 * computer): niente token, niente account completi, solo nomi, stati e spie.
 */
import type { DeviceInventory, MemberRole } from '@hq/core/browser';
import { connectorName } from '../data/connectors-meta.ts';
import type { ConnectionsMatrix, ConnectionsPerson, Id, Light, WhoCanRun } from '../data/types.ts';
import { offFor } from './connections-matrix.ts';
import { isPaused, resumeText } from './pausa.ts';

/** Pagina ufficiale per installare Claude Code e collegarlo al proprio piano. */
export const CLAUDE_CODE_DOCS_URL = 'https://docs.claude.com/en/docs/claude-code/setup';
/** Dove si collegano i connettori (GHL, Gmail, Meta, Dropbox…) una volta sola. */
export const CLAUDE_CONNECTORS_URL = 'https://claude.ai/settings/connectors';

export const NO_INSTALLER_TEXT = 'L\u2019installer non è ancora pubblicato: chiedi a chi gestisce HQ Lab.';

/** Link dell'installer: solo un indirizzo https valido; altrimenti il pulsante resta spento. */
export function installerLink(raw: string | undefined | null): { href: string } | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? { href: u.toString() } : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ stato della connessione di una persona

export type ClaudeLinkKind =
  /** Computer acceso e Claude Code risponde. */
  | 'linked'
  /** Computer acceso, ma è finito il limite di Claude: riprende da solo (decisione 553). */
  | 'paused'
  /** Computer acceso ma Claude Code non risponde (non ha fatto l'accesso, o è scaduto). */
  | 'claude_issue'
  /** Ha un computer, ma è spento. */
  | 'off'
  /** Nessun computer collegato a HQ. */
  | 'none'
  /** Viewer: guarda soltanto, non fa girare agenti. */
  | 'not_needed';

export interface ClaudeLink {
  kind: ClaudeLinkKind;
  light: Light;
  /** Etichetta breve per la colonna. */
  label: string;
  /** Frase per chi legge. */
  detail: string;
  deviceName: string | null;
}

/** Il computer da giudicare: prima uno acceso (meglio se non in pausa), poi quello visto più di recente. */
function bestDevice(p: ConnectionsPerson, nowMs: number) {
  return [...p.devices].sort(
    (a, b) =>
      Number(b.online) - Number(a.online) ||
      Number(isPaused(a, nowMs)) - Number(isPaused(b, nowMs)) ||
      b.lastSeenAt.localeCompare(a.lastSeenAt),
  )[0];
}

export function claudeLinkOf(p: ConnectionsPerson, nowMs: number): ClaudeLink {
  if (p.role === 'viewer')
    return {
      kind: 'not_needed',
      light: 'grey',
      label: 'Non serve',
      detail: 'Sola lettura: non fa girare agenti.',
      deviceName: null,
    };
  const dev = bestDevice(p, nowMs);
  if (!dev)
    return {
      kind: 'none',
      light: 'grey',
      label: 'Non collegato',
      detail: 'Nessun computer collegato a HQ: senza un computer gli agenti non possono partire.',
      deviceName: null,
    };
  if (!dev.online)
    return {
      kind: 'off',
      light: 'yellow',
      label: 'Computer spento',
      detail: `Il computer «${dev.name}» è spento da ${offFor(dev.lastSeenAt, nowMs)}: gli agenti partono appena lo accende.`,
      deviceName: dev.name,
    };
  const claude = p.connectors.find((c) => c.id === 'claude');
  if (!claude || claude.light === 'red' || claude.light === 'grey')
    return {
      kind: 'claude_issue',
      light: 'red',
      label: 'Claude non risponde',
      detail: `Il computer «${dev.name}» è acceso, ma Claude Code non risponde: va riaperto e collegato al piano.`,
      deviceName: dev.name,
    };
  const resumes = resumeText(dev, nowMs);
  if (resumes)
    return {
      kind: 'paused',
      light: 'yellow',
      label: 'In pausa',
      detail: `È finito il limite di Claude sul computer «${dev.name}»: il lavoro ${resumes}.`,
      deviceName: dev.name,
    };
  return {
    kind: 'linked',
    light: claude.light,
    label: 'Collegato',
    detail: `Claude Code risponde dal computer «${dev.name}».`,
    deviceName: dev.name,
  };
}

type ComputerRow = ConnectionsPerson['devices'][number];

/** «Acceso», «In pausa, riprende alle 15:00», «Spento da 2 ore»: lo stato di un computer, a parole. */
export function computerState(d: ComputerRow, nowMs: number): string {
  if (!d.online) return `Spento da ${offFor(d.lastSeenAt, nowMs)}`;
  const resumes = resumeText(d, nowMs);
  return resumes ? `In pausa, ${resumes}` : 'Acceso';
}

export const computerLight = (d: ComputerRow, nowMs: number): Light =>
  !d.online ? 'grey' : isPaused(d, nowMs) ? 'yellow' : 'green';

/** Riepilogo per il Capo: chi, tra chi può operare, ha Claude collegato. */
export interface ClaudeTeamSummary {
  /** Persone che dovrebbero collegarlo (tutti tranne i Viewer). */
  total: number;
  linked: number;
  /** Nomi di chi non ha ancora collegato niente (nessun computer, o Claude che non risponde). */
  toDo: string[];
  text: string;
}

export function claudeTeamSummary(people: ConnectionsPerson[], nowMs: number): ClaudeTeamSummary {
  const ops = people.filter((p) => p.role !== 'viewer');
  const states = ops.map((p) => ({ p, s: claudeLinkOf(p, nowMs) }));
  const linked = states.filter((x) => ['linked', 'paused', 'off'].includes(x.s.kind)).length;
  const toDo = states.filter((x) => x.s.kind === 'none' || x.s.kind === 'claude_issue').map((x) => x.p.name);
  const text =
    ops.length === 0
      ? 'Nessuno deve collegare Claude in questo workspace.'
      : toDo.length === 0
        ? `Tutti hanno collegato Claude (${linked} su ${ops.length}).`
        : `${linked} su ${ops.length} ${linked === 1 ? 'ha' : 'hanno'} collegato Claude. Manca a: ${toDo.join(', ')}.`;
  return { total: ops.length, linked, toDo, text };
}

// ------------------------------------------------------------------ avviso nella Caverna

/** Avviso "Collega il tuo Claude": solo a chi può far lavorare gli agenti e non ha nessun computer in HQ. */
export function needsClaudeNotice(people: ConnectionsPerson[], userId: Id, role: MemberRole | null): boolean {
  if (!role || role === 'viewer') return false;
  const me = people.find((p) => p.userId === userId);
  return me != null && me.devices.length === 0;
}

// ------------------------------------------------------------------ cosa posso eseguire

export interface MyAgentRow {
  slug: string;
  heroName: string;
  agentName: string;
  color: string;
  state: WhoCanRun['state'];
  message: string;
  missing: { id: string; name: string }[];
}

export interface MyAgents {
  ready: MyAgentRow[];
  waiting: MyAgentRow[];
  /** Connettori che mancano almeno a un agente (nomi senza ripetizioni). */
  missingConnectors: string[];
}

/** Quelli che si collegano su claude.ai (nomi), e se manca Google Drive, che si collega dal suo riquadro. */
export function toConnect(a: MyAgents): { onClaude: string[]; drive: boolean } {
  const all = new Map(a.waiting.flatMap((r) => r.missing.map((x) => [x.id, x.name] as const)));
  const drive = all.delete('google-drive');
  all.delete('claude');
  return { onClaude: [...all.values()], drive };
}

const joinNames = (xs: string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;

/** Claude Code e Google Drive non si collegano su claude.ai come gli altri: il primo sul PC, il secondo con il suo comando. */
function collegaDove(id: string | undefined): string {
  if (id === 'claude') return 'riaprilo ed entra con il tuo account';
  if (id === 'google-drive') return 'collegalo dal riquadro Google Drive di questa pagina';
  return 'collegalo nel tuo account Claude';
}

/** La frase della matrice è per chi legge la squadra ("Non ha ancora…"): qui si parla alla persona stessa. */
function secondPerson(w: WhoCanRun): string {
  switch (w.state) {
    case 'no_device':
      return 'Ti serve il computer collegato a HQ: segui i passi di questa pagina.';
    case 'device_off':
      return `Il computer «${w.deviceName}» è spento: accendilo e l\u2019agente può partire.`;
    case 'missing_connectors': {
      const names = joinNames(w.missing.map((x) => x.name));
      return w.missing.length === 1
        ? `Manca ${names} sul computer «${w.deviceName}»: ${collegaDove(w.missing[0]?.id)}.`
        : `Mancano ${names} sul computer «${w.deviceName}»: collegali da questa pagina.`;
    }
    default:
      return w.message;
  }
}

/** Gli agenti dal punto di vista di una persona (matrice senza cliente: nessun filtro di assegnazione). */
export function myAgents(m: ConnectionsMatrix, userId: Id): MyAgents {
  const rows: MyAgentRow[] = m.agents.flatMap((a) => {
    const w = a.people.find((x) => x.userId === userId);
    return w
      ? [
          {
            slug: a.agentSlug,
            heroName: a.heroName,
            agentName: a.agentName,
            color: a.color,
            state: w.state,
            message: secondPerson(w),
            missing: w.missing,
          },
        ]
      : [];
  });
  const missing = new Map<string, string>();
  for (const r of rows) for (const x of r.missing) missing.set(x.id, x.name);
  return {
    ready: rows.filter((r) => r.state === 'ready'),
    waiting: rows.filter((r) => r.state !== 'ready'),
    missingConnectors: [...missing.values()],
  };
}

// ------------------------------------------------------------------ connettori nel mio Claude

export interface ClaudeConnectorRow {
  key: string;
  name: string;
  light: Light;
  label: string;
  /** Nome del server in `claude mcp list` (solo dall'inventario): serve a trovare l'indirizzo "Autorizza". */
  serverName: string | null;
  connectorId: string | null;
  /** Da autorizzare in claude.ai: l'app mostra «Autorizza» (decisioni 401-408). */
  needsAuth: boolean;
}

const MCP_LIGHT: Record<DeviceInventory['mcpServers'][number]['status'], { light: Light; label: string }> = {
  connected: { light: 'green', label: 'Collegato' },
  needs_auth: { light: 'yellow', label: 'Da autorizzare' },
  failed: { light: 'red', label: 'Non funziona' },
  unknown: { light: 'grey', label: 'Sconosciuto' },
};

/**
 * Connettori (MCP) che il Claude della persona ha: dall'inventario del computer se c'è (la fonte più fedele), altrimenti
 * dalle spie che HQ già conosce. Il nome è quello del connettore di HQ quando lo riconosce; mai URL, token o account.
 */
export function claudeConnectors(
  inventory: Pick<DeviceInventory, 'mcpServers'> | null,
  person: ConnectionsPerson | null,
): { source: 'inventory' | 'status' | 'none'; rows: ClaudeConnectorRow[] } {
  if (inventory) {
    const rows = inventory.mcpServers.map((m) => ({
      key: `${m.connectorId ?? 'mcp'}:${m.name}`,
      name: m.connectorId ? connectorName(m.connectorId) : m.name,
      ...MCP_LIGHT[m.status],
      serverName: m.name,
      connectorId: m.connectorId ?? null,
      needsAuth: m.status === 'needs_auth',
    }));
    return { source: 'inventory', rows };
  }
  const linked = (person?.connectors ?? []).filter((c) => c.light !== 'grey' && c.id !== 'claude');
  if (linked.length === 0) return { source: 'none', rows: [] };
  return {
    source: 'status',
    rows: linked.map((c) => ({
      key: c.id,
      name: c.name,
      light: c.light,
      label:
        c.light === 'green' ? 'Collegato' : c.light === 'yellow' ? 'Lento o da controllare' : 'Non funziona',
      serverName: null,
      connectorId: c.id,
      needsAuth: false,
    })),
  };
}

// ------------------------------------------------------------------ agenzie abilitate sul computer

/**
 * Per ogni nome di computer, le agenzie dove ha una riga `devices` (il computer dichiara un dispositivo per agenzia
 * abilitata, decisione 326). `perAgency` = i miei computer in ciascuna agenzia di cui sono membro.
 */
export function agenciesByComputer(
  perAgency: { agencyName: string; deviceNames: string[] }[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of perAgency)
    for (const d of new Set(a.deviceNames)) {
      const list = out[d] ?? [];
      if (!list.includes(a.agencyName)) list.push(a.agencyName);
      out[d] = list;
    }
  return out;
}
