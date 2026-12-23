import { getAgent, heroNameOf } from '../catalog/agents.ts';
import { AUTOMATION_CATALOG } from '../catalog/automations.ts';
import {
  type AgentManifest,
  type AutomationSpec,
  type Client,
  type ClientStatus,
  canDecideDraft,
  type Id,
  isAutomationActive,
  type Member,
  type MemberRole,
  type WorkspaceSettings,
} from '../contracts/index.ts';
import {
  DEFAULT_TIME_ZONE,
  dateInWords,
  dayStartUtc,
  romeMonth,
  shiftDay,
  zonedDay,
} from '../defaults/time.ts';
import { isClaudeLimitText } from '../executor/limit.ts';
import { normMetaAccount } from '../guard/meta-scope.ts';
import { scheduleOf } from '../jobs/schedule-spec.ts';
import { fireBefore, fireGapMs } from '../jobs/schedule-window.ts';
import type { HqStore } from '../store/extensions.ts';
import type {
  SituationDraft,
  SituationEvent,
  SituationFile,
  SituationReader,
  SituationRows,
  SituationRun,
} from '../store/situation.ts';
import { cutText } from '../text.ts';
import { wrapUntrusted } from './untrusted.ts';

/**
 * Situazione di HQ (decisione 550): cosa aspetta una decisione, cosa è successo da un certo momento e su quali account si
 * leggono i dati di ogni cliente. La riceve chi lavora su più clienti insieme (il briefing di Mira), perché nessuno
 * strumento MCP la legge e un lavoro senza cliente non ha account agganciati.
 */
export const HQ_TOOL = 'hq';

type SituationStore = HqStore & { situation: SituationReader };
export const hasSituation = (store: HqStore): store is SituationStore => store.situation !== undefined;

/** Il lavoro da cui viene la situazione: quello lanciato o, in un lancio libero, il primo attivo che la usa. */
export function situationAutomation(
  manifest: Pick<AgentManifest, 'phase1' | 'automations'>,
  automation: AutomationSpec | null,
  actionId: string | null = null,
): AutomationSpec | null {
  if (automation) return automation.tools.includes(HQ_TOOL) ? automation : null;
  return (
    manifest.automations.find(
      (a) =>
        isAutomationActive(manifest, a) &&
        a.tools.includes(HQ_TOOL) &&
        (!actionId || a.actionId === actionId),
    ) ?? null
  );
}

// --- Per chi e su quali clienti ----------------------------------------------------------------------------------------

export interface SituationAccount {
  id: string;
  label: string | null;
}

export interface SituationClient {
  id: Id;
  name: string;
  slug: string;
  status: ClientStatus;
  locations: SituationAccount[];
  adAccounts: SituationAccount[];
}

export interface SituationScope {
  /** A chi è destinato il lavoro; null quando riguarda un solo cliente e quindi chiunque lo segua. */
  recipient: { userId: Id; name: string; role: MemberRole } | null;
  clients: SituationClient[];
  /** Clienti che il destinatario segue ma per cui l'agente o il lavoro è spento. */
  off: string[];
  /** Anche ciò che non è di nessun cliente: solo al Capo, nei lavori di tutta l'agenzia. */
  agency: boolean;
  people: ReadonlyMap<Id, string>;
}

function clientOf(
  c: Pick<Client, 'id' | 'name' | 'slug' | 'status'>,
  accounts: ReadonlyArray<{ service: string; kind: string; externalId?: string; label?: string | null }>,
): SituationClient {
  const pick = (service: string, kind: string, norm = (id: string) => id.trim()) => {
    const byId = new Map<string, SituationAccount>();
    for (const a of accounts) {
      const id = a.service === service && a.kind === kind ? norm(a.externalId ?? '') : '';
      if (id && !byId.has(id)) byId.set(id, { id, label: a.label ?? null });
    }
    return [...byId.values()];
  };
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    status: c.status,
    locations: pick('ghl', 'location'),
    adAccounts: pick('meta-ads', 'ad_account', normMetaAccount),
  };
}

/** Il Capo vede tutti i clienti; Manager e Operatore quelli che seguono. Fuori chi è in pausa o ha l'agente spento. */
export async function situationScope(
  store: Pick<HqStore, 'clients' | 'clientExtras' | 'workspaces'>,
  reader: Pick<SituationReader, 'states'>,
  p: {
    workspaceId: Id;
    agentSlug: string;
    automation: Pick<AutomationSpec, 'id' | 'perPerson'>;
    clientId: Id | null;
    /** Di chi è il computer che esegue, o chi ha premuto Lancia. */
    runBy: Id | null;
  },
): Promise<SituationScope> {
  const members = await store.workspaces.listMembers(p.workspaceId);
  const people = new Map(members.map((m) => [m.userId, m.displayName]));
  const me = members.find((m) => m.userId === p.runBy);
  const boss = me?.role === 'capo' ? me : members.find((m) => m.role === 'capo');
  const to: Member | undefined = p.automation.perPerson ? (me ?? boss) : p.clientId ? undefined : boss;
  const recipient = to ? { userId: to.userId, name: to.displayName, role: to.role } : null;
  if (p.clientId) {
    const [client, accounts] = await Promise.all([
      store.clients.get(p.clientId),
      store.clientExtras.listAccounts(p.clientId),
    ]);
    return { recipient, clients: client ? [clientOf(client, accounts)] : [], off: [], agency: false, people };
  }
  const onlyTheirs = to?.role === 'manager' || to?.role === 'operatore';
  const [clients, states] = await Promise.all([
    store.clients.list(p.workspaceId, onlyTheirs && to ? { assignedTo: to.userId } : {}),
    reader.states(p.workspaceId),
  ]);
  const working = new Map(states.map((s) => [s.clientId, s]));
  const on: SituationClient[] = [];
  const off: string[] = [];
  for (const c of [...clients].sort((a, b) => a.name.localeCompare(b.name, 'it'))) {
    const s = working.get(c.id);
    if (!s) continue; // in pausa o archiviato
    if (s.agents.get(p.agentSlug) === true && s.overrides.get(p.automation.id) !== false)
      on.push(clientOf(c, s.accounts));
    else off.push(c.name);
  }
  return { recipient, clients: on, off, agency: to?.role === 'capo', people };
}

// --- Da quando ---------------------------------------------------------------------------------------------------------

export interface SituationWindow {
  from: Date;
  to: Date;
  /** `last`: l'ultima volta che il lavoro è riuscito; `schedule`: l'orario prima; `recent`: un tratto fisso. */
  basis: 'last' | 'schedule' | 'recent';
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Oltre due settimane un elenco di novità non serve più. */
export const SITUATION_LOOK_BACK_MS = 14 * DAY_MS;

/**
 * Le novità partono dall'ultima volta che il lavoro è riuscito. Una volta recente non conta: chi lo rilancia dopo dieci
 * minuti vuole lo stesso briefing, non le novità di dieci minuti.
 */
export function situationWindow(p: {
  trigger: AutomationSpec['trigger'];
  settings: Pick<WorkspaceSettings, 'briefingTime'> | null;
  done: readonly string[];
  now: Date;
}): SituationWindow {
  const now = p.now.getTime();
  const spec = p.trigger.type === 'schedule' ? scheduleOf(p.trigger, p.settings) : null;
  const gap = (spec && fireGapMs(spec, p.now)) || DAY_MS;
  const latest = now - gap * 0.6;
  const oldest = now - SITUATION_LOOK_BACK_MS;
  const last = Math.max(
    ...p.done.map((at) => new Date(at).getTime()).filter((at) => at <= latest && at >= oldest),
    Number.NEGATIVE_INFINITY,
  );
  if (Number.isFinite(last)) return { from: new Date(last), to: p.now, basis: 'last' };
  const fire = spec ? fireBefore(spec, new Date(latest)) : null;
  if (fire && fire.getTime() >= oldest) return { from: fire, to: p.now, basis: 'schedule' };
  return { from: new Date(Math.max(oldest, now - gap)), to: p.now, basis: 'recent' };
}

// --- Lettura -----------------------------------------------------------------------------------------------------------

export interface HqSituation {
  scope: SituationScope;
  window: SituationWindow;
  rows: SituationRows;
  spend: { capEur: number; monthEur: number };
  timeZone: string;
}

/** Legge per chi, su quali clienti e da quando. Va fatto prima della run: da qui dipendono gli account che può leggere. */
export async function openSituation(
  store: SituationStore,
  p: {
    workspaceId: Id;
    agentSlug: string;
    automation: AutomationSpec;
    clientId: Id | null;
    runBy: Id | null;
    now: Date;
  },
): Promise<Pick<HqSituation, 'scope' | 'window'>> {
  const [scope, settings, done] = await Promise.all([
    situationScope(store, store.situation, p),
    store.workspaces.getSettings(p.workspaceId),
    store.situation.doneRuns({
      workspaceId: p.workspaceId,
      automationId: p.automation.id,
      clientId: p.clientId,
      since: new Date(p.now.getTime() - SITUATION_LOOK_BACK_MS).toISOString(),
    }),
  ]);
  const mine = p.automation.perPerson
    ? done.filter((r) => r.forUserId === (scope.recipient?.userId ?? null))
    : done;
  return {
    scope,
    window: situationWindow({
      trigger: p.automation.trigger,
      settings,
      done: mine.map((r) => r.at),
      now: p.now,
    }),
  };
}

export async function readSituation(
  store: SituationStore,
  workspaceId: Id,
  open: Pick<HqSituation, 'scope' | 'window'>,
): Promise<HqSituation> {
  const settings = await store.workspaces.getSettings(workspaceId);
  const timeZone = settings.timezone ?? DEFAULT_TIME_ZONE;
  const [rows, monthEur] = await Promise.all([
    store.situation.rows({
      workspaceId,
      clientIds: open.scope.clients.map((c) => c.id),
      agency: open.scope.agency,
      from: open.window.from.toISOString(),
    }),
    store.costs.monthTotalEur(workspaceId, romeMonth(open.window.to, timeZone), { timeZone }),
  ]);
  return { ...open, rows, spend: { capEur: settings.monthlySpendCapEur, monthEur }, timeZone };
}

// --- Testo per l'agente ------------------------------------------------------------------------------------------------

/** Quante voci per elenco: le altre si contano. */
const MAX = { pending: 40, toRun: 20, broken: 15, decided: 30, failed: 15, events: 20, files: 30 };
const WRAP = 14_000;

const ROLES: Record<MemberRole, string> = {
  capo: 'Capo: vede tutti i clienti e decide tutto, spese e pubblicazioni comprese',
  manager: 'Manager: vede i clienti che segue e decide le loro bozze, tranne spese e pubblicazioni',
  operatore: 'Operatore: vede i clienti che segue, prepara i lavori e non approva',
  viewer: 'Viewer: vede tutto e non decide niente',
};
const STATUS: Record<ClientStatus, string> = {
  active: 'attivo',
  onboarding: 'in avvio',
  paused: 'in pausa',
  archived: 'archiviato',
};
const DONE_AS: Partial<Record<SituationDraft['status'], string>> = {
  approved: 'approvata',
  edited: 'modificata e approvata',
  rejected: 'rifiutata',
  executed: 'eseguita',
  failed: 'approvata, esecuzione non riuscita',
};
const SEVERITY: Record<string, { label: string; order: number }> = {
  critical: { label: 'grave', order: 0 },
  warning: { label: 'da guardare', order: 1 },
  info: { label: 'informazione', order: 2 },
};

const clip = (s: string, n: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > n ? `${cutText(flat, n)}…` : flat;
};
const euro = (n: number): string =>
  `${n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const who = (slug: string): string => (getAgent(slug) ? heroNameOf(slug) : slug);
const jobName = (id: string | null): string | null =>
  id ? (AUTOMATION_CATALOG.find((a) => a.id === id)?.name ?? id.split('.')[1] ?? id) : null;
const kindOf = (d: SituationDraft): string =>
  d.level === 'spend'
    ? 'spesa'
    : d.isPublication
      ? 'pubblicazione'
      : d.level === 'action'
        ? 'azione'
        : 'testo';

function waiting(from: string, now: Date): string {
  const hours = Math.floor((now.getTime() - new Date(from).getTime()) / 3_600_000);
  if (hours < 1) return 'da meno di un’ora';
  if (hours < 24) return hours === 1 ? 'da un’ora' : `da ${hours} ore`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'da un giorno' : `da ${days} giorni`;
}

/** Il testo e, a parte, ciò che è arrivato da fuori (nomi di file, errori, avvisi): in chat non si copia. */
export function renderSituation(
  s: HqSituation,
  self: { agentSlug: string; runId: Id | null },
): { text: string; external: string } {
  const { scope, window, rows, timeZone: tz } = s;
  const clients = new Map(scope.clients.map((c) => [c.id, c.name]));
  const nameOf = (id: Id | null) => (id ? (clients.get(id) ?? 'altro cliente') : 'agenzia');
  const person = (id: Id | null) => (id ? (scope.people.get(id) ?? 'una persona della squadra') : null);
  const at = (iso: string) => {
    const [, , month, day, time] = /^(\d{4})-(\d{2})-(\d{2}) (.+)$/.exec(stamp(iso, tz)) ?? [];
    return `${day}/${month} alle ${time}`;
  };
  const line = (parts: Array<string | null | false>) => `- ${parts.filter(Boolean).join(' · ')}`;
  const section = (title: string, note: string | null, lines: string[], max: number, none: string) => {
    if (lines.length === 0) return `### ${title}\n${none}`;
    const rest = lines.length - max;
    const shown = rest > 0 ? [...lines.slice(0, max), `- e altre ${rest} voci`] : lines;
    return [
      `### ${title} (${lines.length})`,
      ...(note ? [note] : []),
      wrapUntrusted(`HQ: ${title.toLowerCase()}`, shown.join('\n'), WRAP),
    ].join('\n');
  };

  // bozze
  const decides = (d: SituationDraft): string => {
    const r = scope.recipient;
    const follows = d.clientId === null || clients.has(d.clientId);
    if (r && canDecideDraft(r.role, d, follows)) return 'la decide il destinatario';
    return d.requiresCapo ? 'la decide solo il Capo' : 'la decide il Capo o il Manager del cliente';
  };
  const link = (d: SituationDraft) => `hq://approvazioni/${d.id}`;
  const title = (d: SituationDraft) => `«${clip(d.title, 160)}»`;
  const pending = rows.open.filter((d) => d.status === 'pending');
  const unsure = rows.open.filter((d) => d.unverified);
  const broken = rows.open.filter((d) => d.status === 'failed' && !d.unverified);
  const toRun = rows.open.filter((d) => d.status === 'approved' || d.status === 'edited');
  const elsewhere = new Set([...unsure, ...broken, ...toRun].map((d) => d.id));
  const decided = rows.decided.filter((d) => d.status !== 'pending' && !elsewhere.has(d.id));

  // lavori: uno non riuscito e poi rifatto bene non è un problema
  const key = (r: SituationRun) => `${r.agentSlug}|${r.automationId ?? ''}|${r.clientId ?? ''}`;
  const runs = rows.runs.filter((r) => r.id !== self.runId).sort((a, b) => b.at.localeCompare(a.at));
  const done = runs.filter((r) => r.status === 'succeeded' || r.status === 'awaiting_approval');
  const okAt = new Map<string, string>();
  for (const r of done) if (!okAt.has(key(r))) okAt.set(key(r), r.at);
  const failures = new Map<string, { last: SituationRun; times: number }>();
  let fixed = 0;
  for (const r of runs) {
    // fermato dal limite di Claude: non è un guasto, il lavoro è tornato in coda da solo (553)
    if (r.status !== 'failed' || isClaudeLimitText(r.error)) continue;
    if ((okAt.get(key(r)) ?? '') > r.at) {
      fixed += 1;
      continue;
    }
    const known = failures.get(key(r));
    if (known) known.times += 1;
    else failures.set(key(r), { last: r, times: 1 });
  }

  const events = rows.events
    .filter((e) => e.agentSlug !== self.agentSlug)
    .sort(
      (a, b) =>
        (SEVERITY[a.severity ?? '']?.order ?? 1) - (SEVERITY[b.severity ?? '']?.order ?? 1) ||
        b.at.localeCompare(a.at),
    );
  const eventLine = (e: SituationEvent) =>
    line([
      SEVERITY[e.severity ?? '']?.label ?? (e.type === 'run.needs_input' ? 'aspetta una risposta' : null),
      clip(e.summary, 320),
      nameOf(e.clientId),
      at(e.at),
      e.link ?? (e.runId ? `hq://live/${e.runId}` : null),
    ]);

  // file: quelli della prima lettura di una cartella c'erano già
  const firstRead = new Map(rows.firstReads.map((f) => [f.clientId, f]));
  const isNews = (f: SituationFile) => f.seenAt > (firstRead.get(f.clientId)?.at ?? '');
  const files = rows.files
    .filter((f) => clients.has(f.clientId) && isNews(f))
    .sort(
      (a, b) =>
        nameOf(a.clientId).localeCompare(nameOf(b.clientId), 'it') || b.seenAt.localeCompare(a.seenAt),
    );
  const fileLines = files.map((f) =>
    line([
      `«${clip(f.name, 140)}»`,
      nameOf(f.clientId),
      f.folder,
      `caricato da ${f.uploadedBy ? clip(f.uploadedBy, 60) : 'non si sa chi'}`,
      `visto il ${at(f.seenAt)}`,
      f.url,
    ]),
  );
  const firstLines = rows.firstReads
    .filter((f) => clients.has(f.clientId))
    .map(
      (f) =>
        `- ${nameOf(f.clientId)}: prima lettura della cartella il ${at(f.at)}, ${f.count} file che c’erano già: non sono novità.`,
    );

  const work = new Map<string, Map<string, number>>();
  for (const r of done) {
    const by = work.get(nameOf(r.clientId)) ?? new Map<string, number>();
    by.set(who(r.agentSlug), (by.get(who(r.agentSlug)) ?? 0) + 1);
    work.set(nameOf(r.clientId), by);
  }
  const workLines = [...work].map(
    ([name, by]) => `- ${name}: ${[...by].map(([agent, n]) => `${agent} ${n}`).join(', ')}`,
  );

  const spent = new Map<string, number>();
  for (const c of rows.costs) {
    const k = `${nameOf(c.clientId)}, ${c.service}`;
    spent.set(k, (spent.get(k) ?? 0) + c.eur);
  }
  const { capEur, monthEur } = s.spend;

  const failedLines = [...failures.values()].map(({ last, times }) =>
    line([
      [who(last.agentSlug), jobName(last.automationId)].filter(Boolean).join(', '),
      nameOf(last.clientId),
      times > 1 ? `${times} volte, l’ultima il ${at(last.at)}` : at(last.at),
      `motivo: ${clip(last.error ?? 'non registrato', 220)}`,
      `hq://live/${last.id}`,
    ]),
  );
  const eventLines = events.map(eventLine);

  const accounts = (list: SituationAccount[], prefix = '') =>
    list.length ? list.map((a) => `\`${prefix}${a.id}\``).join(', ') : 'nessuno';
  const today = zonedDay(window.to, tz);
  const instant = (d: Date) => `\`${d.toISOString()}\` (${d.getTime()} ms)`;
  const back = (n: number) => shiftDay(today, -n);
  const basis = {
    last: 'è quando questo lavoro è riuscito l’ultima volta',
    schedule: 'non risulta una volta precedente: è l’orario prima di questo',
    recent: 'non risulta una volta precedente',
  }[window.basis];

  const text = [
    '## Situazione di HQ (dal database, al momento del lancio)',
    [
      scope.recipient
        ? `Destinatario: ${scope.recipient.name}. ${ROLES[scope.recipient.role]}.`
        : 'Destinatario: la squadra che segue il cliente.',
      `Finestra: da ${dateInWords(window.from, tz)} a ${dateInWords(window.to, tz)}; l’inizio ${basis}. Per te «nuovo» vuol dire arrivato in questa finestra, in ogni fonte che leggi.`,
      'Queste liste sono complete per i clienti qui sotto: un elenco vuoto vuol dire che non c’è niente. I collegamenti `hq://…` si riportano identici.',
    ].join('\n'),
    [
      '### Date pronte',
      `- Inizio della finestra: ${instant(window.from)}. Adesso: ${instant(window.to)}.`,
      `- Oggi, ${today}: da ${instant(dayStartUtc(today, tz))} a ${instant(dayStartUtc(shiftDay(today, 1), tz))}.`,
      `- Ieri: ${back(1)}. I 7 giorni prima di ieri: dal ${back(8)} al ${back(2)}.`,
      `- Ultimi 7 giorni interi: dal ${back(7)} al ${back(1)}. I 7 prima: dal ${back(14)} al ${back(8)}.`,
    ].join('\n'),
    [
      `### Clienti (${scope.clients.length})`,
      ...(scope.clients.length
        ? [
            '| Cliente | Stato | Scheda | Location GoHighLevel | Account pubblicitari Meta |',
            '|---|---|---|---|---|',
            ...scope.clients.map(
              (c) =>
                `| ${clip(c.name, 80).replace(/\|/g, '/')} | ${STATUS[c.status]} | hq://clienti/${c.slug} | ${accounts(c.locations)} | ${accounts(c.adAccounts, 'act_')} |`,
            ),
            'Leggi ogni cliente con i suoi id. «Nessuno» = account non agganciato: quel dato manca, non è zero.',
          ]
        : ['Nessun cliente rientra in questo lavoro.']),
      ...(scope.off.length
        ? [
            `Restano fuori perché questo lavoro è spento per loro: ${scope.off.map((n) => clip(n, 80)).join(', ')}.`,
          ]
        : []),
    ].join('\n'),
    section(
      'Bozze in attesa di una decisione',
      null,
      pending.map((d) =>
        line([
          title(d),
          nameOf(d.clientId),
          `preparata da ${who(d.agentSlug)}`,
          kindOf(d),
          `aspetta ${waiting(d.createdAt, window.to)} (${at(d.createdAt)})`,
          decides(d),
          d.costEur ? `costo stimato ${euro(d.costEur)}` : null,
          link(d),
        ]),
      ),
      MAX.pending,
      'Nessuna.',
    ),
    section(
      'Bozze approvate e non ancora eseguite',
      'HQ esegue da solo, di solito in pochi minuti, quelle con un collegamento pronto. Le altre le fa una persona con i passi scritti nella bozza: se è passata più di un’ora vanno aperte.',
      toRun.map((d) =>
        line([
          title(d),
          nameOf(d.clientId),
          `di ${who(d.agentSlug)}`,
          kindOf(d),
          d.decidedAt ? `approvata ${waiting(d.decidedAt, window.to)}` : null,
          link(d),
        ]),
      ),
      MAX.toRun,
      'Nessuna.',
    ),
    section(
      'Esecuzioni non riuscite o da verificare',
      '«Da verificare»: HQ non sa se l’azione è avvenuta. Il Capo guarda sull’account e lo conferma nella bozza.',
      [...unsure, ...broken].map((d) =>
        line([
          d.unverified ? 'da verificare' : 'non riuscita',
          title(d),
          nameOf(d.clientId),
          `di ${who(d.agentSlug)}`,
          kindOf(d),
          link(d),
        ]),
      ),
      MAX.broken,
      'Nessuna.',
    ),
    section(
      'Bozze decise nella finestra',
      null,
      decided.map((d) =>
        line([
          title(d),
          nameOf(d.clientId),
          `di ${who(d.agentSlug)}`,
          kindOf(d),
          DONE_AS[d.status] ?? d.status,
          d.decidedAt
            ? `decisa il ${at(d.decidedAt)}${d.decidedBy ? ` da ${person(d.decidedBy)}` : ''}`
            : null,
          link(d),
        ]),
      ),
      MAX.decided,
      'Nessuna.',
    ),
    section(
      'Lavori non riusciti nella finestra',
      null,
      failedLines,
      MAX.failed,
      fixed > 0 ? 'Nessuno ancora aperto.' : 'Nessuno.',
    ) +
      (fixed > 0
        ? `\n${fixed === 1 ? 'Uno non riuscito al primo colpo è poi stato rifatto' : `${fixed} non riusciti al primo colpo sono poi stati rifatti`} bene.`
        : ''),
    section('Avvisi e domande degli agenti nella finestra', null, eventLines, MAX.events, 'Nessuno.'),
    section('File nuovi dei clienti su Drive', null, fileLines, MAX.files, 'Nessuno.') +
      (firstLines.length ? `\n${firstLines.join('\n')}` : ''),
    `### Lavori riusciti nella finestra (${done.length})\n${workLines.length ? workLines.join('\n') : 'Nessuno.'}`,
    [
      '### Spesa a consumo',
      `- Nel mese: ${euro(monthEur)} su un tetto di ${euro(capEur)}${capEur > 0 ? `, restano ${euro(Math.max(0, capEur - monthEur))}` : ' (tetto a zero: ogni spesa chiede l’ok del Capo)'}.`,
      ...(spent.size
        ? [`- Nella finestra: ${[...spent].map(([k, v]) => `${k} ${euro(v)}`).join('; ')}.`]
        : ['- Nella finestra: niente.']),
    ].join('\n'),
    section(
      'Collegamenti da controllare',
      'Si sistemano in hq://connessioni.',
      rows.lights
        .filter((l) => scope.agency || l.userId === scope.recipient?.userId)
        .map((l) =>
          line([l.connectorId, l.light === 'red' ? 'spia rossa' : 'spia gialla', person(l.userId)]),
        ),
      20,
      'Nessuno.',
    ),
  ].join('\n\n');
  return { text, external: [...eventLines, ...failedLines, ...fileLines].join('\n') };
}

/** Una riga per il Live: chi guarda capisce da quando e su quanti clienti sta lavorando. */
export function situationSummary({ scope, window, rows, timeZone }: HqSituation): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return [
    `Letta la situazione di HQ${scope.recipient ? ` per ${scope.recipient.name}` : ''}, da ${dateInWords(window.from, timeZone)}:`,
    [
      n(scope.clients.length, 'cliente', 'clienti'),
      n(rows.open.filter((d) => d.status === 'pending').length, 'bozza in attesa', 'bozze in attesa'),
      n(rows.runs.length, 'lavoro', 'lavori'),
    ].join(', '),
  ].join(' ');
}

/** «2026-12-22 20:40» nel fuso indicato. */
function stamp(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat('it-IT', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);
  return `${zonedDay(d, timeZone)} ${time}`;
}
