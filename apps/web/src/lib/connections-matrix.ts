/**
 * "Chi della squadra può eseguire cosa" per un cliente (docs/PRODUZIONE.md §7, decisione 278).
 *
 * Funzione pura, usata dal server (su dati del DB) e dalle fixture (su dati finti): stesse regole del claim dei job
 * (`private.job_eligible_device_online` e `can_operate_as`): computer acceso (visto negli ultimi 120 s), persona che
 * può operare sul cliente (Capo; Manager e Operatore se assegnati; mai Viewer), tutte le capacità richieste.
 * Nessun token e nessun account completo: solo etichette e spie.
 */
import type { AgentCatalogEntry, Device, MemberRole } from '@hq/core/browser';
import { CONNECTOR_META, connectorName } from '../data/connectors-meta.ts';
import type {
  ConnectionsAgentRow,
  ConnectionsMatrix,
  ConnectionsPerson,
  Id,
  Light,
  WhoCanRun,
  WhoState,
} from '../data/types.ts';
import { isPaused, resumeText } from './pausa.ts';

/** Un computer è acceso se ha dato segni di vita negli ultimi 120 s (`DEVICE_ONLINE_SECONDS` del core). */
export const DEVICE_ONLINE_MS = 120_000;
/** Servizi per cui il cliente deve avere un account agganciato (come `needs` del server). */
const ACCOUNT_SERVICES = ['ghl', 'meta-ads', 'elevenlabs'] as const;

export type MatrixDevice = Pick<
  Device,
  'id' | 'userId' | 'name' | 'platform' | 'capabilities' | 'lastSeenAt' | 'pausedUntil'
>;

export interface MatrixInput {
  nowMs: number;
  client: { id: Id; name: string; accountServices: string[] } | null;
  members: { userId: Id; displayName: string; role: MemberRole; avatarColor: string | null }[];
  /** Persone assegnate al cliente. */
  assignedUserIds: Id[];
  devices: MatrixDevice[];
  statuses: {
    userId: Id;
    connectorId: string;
    light: Light;
    accountLabel: string | null;
    lastCheckedAt?: string | null;
  }[];
  agents: { entry: AgentCatalogEntry; enabled: boolean }[];
}

/** "2 ore", "35 minuti", "3 giorni": quanto è spento un computer, senza "fa". */
export function offFor(lastSeenAt: string, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - new Date(lastSeenAt).getTime()) / 1000));
  const m = Math.round(s / 60);
  if (m < 60) return `${Math.max(m, 1)} ${m <= 1 ? 'minuto' : 'minuti'}`;
  const h = Math.round(s / 3600);
  if (h < 24) return `${h} ${h === 1 ? 'ora' : 'ore'}`;
  const d = Math.round(s / 86400);
  return `${d} ${d === 1 ? 'giorno' : 'giorni'}`;
}

const joinNames = (xs: string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;

/** La più recente tra le ore di controllo delle spie di una persona (null se nessuna). */
function latestCheck(rows: { lastCheckedAt?: string | null }[]): string | null {
  let best: string | null = null;
  for (const r of rows) {
    const t = r.lastCheckedAt;
    if (t && (best === null || new Date(t).getTime() > new Date(best).getTime())) best = t;
  }
  return best;
}

/** Connettori che una persona mostra: quelli di sistema (app) no, `claude` sì (senza Claude Code nulla parte). */
const personalConnectors = () => CONNECTOR_META.filter((c) => c.ownership !== 'app' || c.id === 'hq-memory');

export function buildConnectionsMatrix(input: MatrixInput): ConnectionsMatrix {
  const { nowMs, client } = input;
  const online = (d: { lastSeenAt: string }) => nowMs - new Date(d.lastSeenAt).getTime() < DEVICE_ONLINE_MS;

  const people: ConnectionsPerson[] = input.members.map((m) => {
    const devs = input.devices.filter((d) => d.userId === m.userId);
    const caps = new Set(devs.flatMap((d) => d.capabilities));
    return {
      userId: m.userId,
      name: m.displayName,
      role: m.role,
      avatarColor: m.avatarColor,
      devices: devs.map((d) => ({
        id: d.id,
        name: d.name,
        platform: d.platform,
        online: online(d),
        lastSeenAt: d.lastSeenAt,
        pausedUntil: isPaused(d, nowMs) ? d.pausedUntil : null,
      })),
      connectors: personalConnectors().map((c) => {
        const st = input.statuses.find((s) => s.userId === m.userId && s.connectorId === c.id);
        const light: Light = st?.light ?? (caps.has(c.id) ? 'green' : 'grey');
        return { id: c.id, name: c.name, light, accountLabel: st?.accountLabel ?? null };
      }),
      lastCheckedAt: latestCheck(input.statuses.filter((s) => s.userId === m.userId)),
    };
  });

  const agents: ConnectionsAgentRow[] = input.agents
    .filter((a) => a.entry.phase1 === 'active' && !a.entry.system)
    .map(({ entry, enabled }) => {
      const required = entry.connectors.required.filter((id) => id !== 'supabase' && id !== 'claude');
      const needCaps = ['claude', ...required];
      const clientIssues = client
        ? required
            .filter(
              (id) =>
                (ACCOUNT_SERVICES as readonly string[]).includes(id) && !client.accountServices.includes(id),
            )
            .map((id) => `Nessun account ${connectorName(id)} agganciato a ${client.name}.`)
        : [];
      const who: WhoCanRun[] = input.members.map((m) => {
        const base = { userId: m.userId, name: m.displayName };
        const devs = input.devices.filter((d) => d.userId === m.userId);
        const mk = (
          state: WhoState,
          message: string,
          extra: Partial<Pick<WhoCanRun, 'deviceName' | 'missing'>> = {},
        ): WhoCanRun => ({ ...base, state, deviceName: null, missing: [], message, ...extra });

        if (m.role === 'viewer') return mk('cannot_operate', 'Viewer: può guardare, non lanciare agenti.');
        if (client && m.role !== 'capo' && !input.assignedUserIds.includes(m.userId))
          return mk('not_assigned', `Non è assegnato a ${client.name}: chiedi al Capo di assegnarlo.`);
        if (devs.length === 0)
          return mk('no_device', 'Non ha ancora collegato un computer: si fa dalla pagina Collega Claude.');

        // il computer più adatto: prima quelli con tutte le capacità, poi quelli accesi, poi quelli non in pausa, poi il più recente
        const scored = devs
          .map((d) => ({
            d,
            missing: needCaps.filter((c) => !d.capabilities.includes(c)),
            on: online(d),
          }))
          .sort(
            (a, b) =>
              a.missing.length - b.missing.length ||
              Number(b.on) - Number(a.on) ||
              Number(isPaused(a.d, nowMs)) - Number(isPaused(b.d, nowMs)) ||
              b.d.lastSeenAt.localeCompare(a.d.lastSeenAt),
          );
        const best = scored[0] as (typeof scored)[number];
        if (best.missing.length > 0) {
          const miss = best.missing.map((id) => ({ id, name: connectorName(id) }));
          return mk(
            'missing_connectors',
            `Manca ${joinNames(miss.map((x) => x.name))} sul computer «${best.d.name}»: va collegato nel suo Claude Code.`,
            { deviceName: best.d.name, missing: miss },
          );
        }
        if (!best.on)
          return mk(
            'device_off',
            `Il computer «${best.d.name}» è spento da ${offFor(best.d.lastSeenAt, nowMs)}: appena lo accende, l'agente parte.`,
            { deviceName: best.d.name },
          );
        const resumes = resumeText(best.d, nowMs);
        if (resumes)
          return mk(
            'paused',
            `Sul computer «${best.d.name}» è finito il limite di Claude: ${resumes}, da solo.`,
            { deviceName: best.d.name },
          );
        return mk('ready', `Può partire adesso dal computer «${best.d.name}».`, { deviceName: best.d.name });
      });

      const ready = who.filter((w) => w.state === 'ready');
      const paused = who.filter((w) => w.state === 'paused');
      const off = who.filter((w) => w.state === 'device_off');
      const on = client ? `su ${client.name}` : '';
      const hero = entry.hero.name;
      const need = required.length
        ? `qualcuno${client ? ' assegnato' : ''} con ${joinNames(required.map(connectorName))} collegato`
        : `qualcuno${client ? ' assegnato' : ''} con Claude Code collegato`;
      let summary: string;
      if (!enabled && client)
        summary = `${hero} è spento per ${client.name}: si accende dalla scheda del cliente.`;
      else if (ready.length) summary = `Può partire adesso: ${joinNames(ready.map((w) => w.name))}.`;
      else if (paused.length)
        summary = `In pausa per ${joinNames(paused.map((w) => w.name))}: è finito il limite di Claude, riprende da solo.`;
      else if (off.length)
        summary = `Per lanciare ${hero} (${entry.name}) ${on} serve ${need}: ${joinNames(
          off.map((w) => {
            const dev = input.devices.find((d) => d.userId === w.userId && d.name === w.deviceName);
            return `${w.name} (spento da ${dev ? offFor(dev.lastSeenAt, nowMs) : 'un po\u2019'})`;
          }),
        )}.`;
      else summary = `Oggi nessuno può lanciare ${hero} ${on}: serve ${need}.`.replace(/\s+\./, '.');
      return {
        agentSlug: entry.slug,
        agentName: entry.name,
        heroName: hero,
        color: entry.color,
        enabled,
        required: required.map((id) => ({ id, name: connectorName(id) })),
        clientIssues,
        people: who,
        readyCount: ready.length,
        summary,
      };
    });

  return { client: client ? { id: client.id, name: client.name } : null, people, agents };
}
