/**
 * «Passa a Claude Code» (decisioni 510-514): testi e regole pure per l'interfaccia, i dati dimostrativi e i test.
 * La conversazione che arriva da Claude Code è un canale a parte: non sono messaggi della chat di squadra.
 */
import {
  CLAUDE_CODE_EVENTS_PAGE,
  CLAUDE_CODE_KEEP_DAYS,
  CLAUDE_CODE_QUEUE_HINT_SECONDS,
  CLAUDE_CODE_START_TIMEOUT_SECONDS,
  type ClaudeCodeAgent,
  type ClaudeCodeAgentState,
  type ClaudeCodeEvent,
  type ClaudeCodePhase,
  isClaudeCodeOpen,
  type MemberRole,
} from '@hq/core/browser';

export const CLAUDE_CODE_BUTTON = 'Passa a Claude Code';
export const CLAUDE_CODE_REOPEN_BUTTON = 'Riapri la finestra';
export const CLAUDE_CODE_CLOSE_BUTTON = 'Chiudi la sessione';
export const CLAUDE_CODE_FIRST_TIME_NOTE =
  'La prima volta Claude Code chiede, nella finestra che si apre sul computer, se ti fidi della cartella: rispondi lì. Finché non rispondi gli agenti non partono.';
/** Da mostrare accanto al bottone, prima del clic. */
export const CLAUDE_CODE_PRIVACY_NOTE = `Quello che scrivi agli agenti in quella finestra, e le loro risposte, compare anche qui: lo vedete tu e il Capo, per ${CLAUDE_CODE_KEEP_DAYS} giorni. Non scrivere password o codici.`;

/** Ogni quanto rileggere sessione ed eventi mentre si apre: chi ha cliccato sta guardando. */
const OPENING_POLL_MS = 2000;
const WORKING_POLL_MS = 10_000;
const QUIET_POLL_MS = 60_000;

/**
 * Errori di «Passa a Claude Code»: gli stessi testi delle RPC (migrazione 20261220003300), usati dai dati dimostrativi.
 * Quelli del server arrivano già pronti in `DataError.message`: l'interfaccia li mostra così come sono.
 */
export const CLAUDE_CODE_ERRORS = {
  viewer: 'permesso negato: chi guarda soltanto non apre Claude Code',
  noComputer: 'nessun computer tuo è collegato a questa agenzia: collegalo da «Collega Claude» e riprova',
  off: 'il tuo computer HQ è spento: accendilo (icona vicino all\u2019orologio) e riprova',
  starting:
    'il tuo computer HQ si sta accendendo: riprova tra un minuto (se continua, controlla che Claude Code sia collegato)',
  noClaude: 'Claude Code non è collegato sul tuo computer: collegalo da «Collega Claude» e riprova',
  oldComputer:
    'il tuo computer HQ non sa ancora aprire Claude Code: aggiornalo e riavvialo (per ora funziona solo su Windows)',
  notYours: 'permesso negato: la sessione di Claude Code è di chi l\u2019ha aperta',
  client: 'permesso negato: scegli un cliente che segui',
} as const;

export const canUseClaudeCode = (role: MemberRole): boolean => role !== 'viewer';

export const AGENT_STATE_LABEL: Record<ClaudeCodeAgentState, string> = {
  da_aprire: 'Da aprire',
  pronto: 'Pronto',
  al_lavoro: 'Al lavoro',
  aspetta_te: 'Aspetta te',
  chiuso: 'Chiuso',
  non_aperto: 'Non aperto',
};

interface SessionTimes {
  phase: ClaudeCodePhase;
  message: string | null;
  requestedAt: string;
}
/** Con la vista intera (`ClaudeCodeSessionView`) lo stato di una sessione aperta è più preciso. */
interface SessionLive {
  agents?: readonly ClaudeCodeAgent[];
  deviceOnline?: boolean | null;
}
const OPEN_STATES: readonly ClaudeCodeAgentState[] = ['pronto', 'al_lavoro', 'aspetta_te'];

/** Richiesta che non aprirà più niente (regola dei 3 minuti): si può riprovare. */
export function isStartExpired(s: SessionTimes, now: Date): boolean {
  if (s.phase !== 'in_coda' && s.phase !== 'apertura') return false;
  return now.getTime() - Date.parse(s.requestedAt) > CLAUDE_CODE_START_TIMEOUT_SECONDS * 1000;
}

/**
 * Fra quanti millisecondi rileggere, null = non serve. Le novità le annuncia già il tempo reale (argomento
 * `claudeCode`): questa è la rete di sicurezza se si perde. Ogni lettura è una chiamata al server e la finestra può
 * restare aperta tutto il giorno, quindi si va veloci solo mentre si apre, e una richiesta scaduta non si insegue.
 */
export function claudeCodePollMs(s: (SessionTimes & SessionLive) | null, now: Date): number | null {
  if (!s || !isClaudeCodeOpen(s.phase) || isStartExpired(s, now)) return null;
  if (s.phase !== 'aperta') return OPENING_POLL_MS;
  const working = s.deviceOnline !== false && s.agents?.some((a) => a.state === 'al_lavoro');
  return working ? WORKING_POLL_MS : QUIET_POLL_MS;
}

export interface ClaudeCodeStatus {
  title: string;
  detail: string | null;
  tone: 'attesa' | 'ok' | 'fermo' | 'errore';
  /** Il bottone principale si può premere (apre, riapre o riprova). */
  canStart: boolean;
  /** Si può chiudere o ritirare. */
  canClose: boolean;
}

/** Cosa dire della mia sessione (null = mai aperta). */
export function claudeCodeStatus(s: (SessionTimes & SessionLive) | null, now: Date): ClaudeCodeStatus {
  const idle = { canStart: true, canClose: false };
  if (!s) return { title: 'Claude Code non è aperto', detail: null, tone: 'fermo', ...idle };
  if (isStartExpired(s, now))
    return {
      title: 'Il computer non ha risposto',
      detail: 'Controlla che sia acceso (icona vicino all\u2019orologio) e riprova.',
      tone: 'errore',
      canStart: true,
      canClose: true,
    };
  const waiting = { tone: 'attesa' as const, canStart: false, canClose: true };
  switch (s.phase) {
    case 'in_coda': {
      const late = now.getTime() - Date.parse(s.requestedAt) > CLAUDE_CODE_QUEUE_HINT_SECONDS * 1000;
      return {
        title: 'Chiamo il tuo computer',
        detail: late ? 'Ci sta mettendo un po\u2019: controlla che il computer sia acceso e sveglio.' : null,
        ...waiting,
      };
    }
    case 'apertura':
      return { title: 'Apro Claude Code sul tuo computer', detail: s.message, ...waiting };
    case 'aperta': {
      const open = { canStart: true, canClose: true };
      if (s.deviceOnline === false)
        return {
          title: 'Il computer HQ è spento',
          detail: `Questa è l\u2019ultima situazione arrivata: le novità arrivano quando si riaccende. Se la finestra non c\u2019è più, allora premi «${CLAUDE_CODE_REOPEN_BUTTON}».`,
          tone: 'fermo',
          ...open,
        };
      // il computer è stato spento, o la persona li ha fermati tutti
      const has = (...states: ClaudeCodeAgentState[]) => s.agents?.some((a) => states.includes(a.state));
      if (has('chiuso') && !has(...OPEN_STATES))
        return {
          title: 'Gli agenti sono fermi',
          detail: `Per riprenderli premi «${CLAUDE_CODE_REOPEN_BUTTON}».`,
          tone: 'fermo',
          ...open,
        };
      return { title: 'Claude Code è aperto', detail: s.message, tone: 'ok', ...open };
    }
    case 'chiusa':
      return { title: 'Sessione chiusa', detail: s.message, tone: 'fermo', ...idle };
    case 'annullata':
      return { title: 'Richiesta annullata', detail: s.message, tone: 'fermo', ...idle };
    case 'errore':
      return { title: 'Claude Code non si è aperto', detail: s.message, tone: 'errore', ...idle };
  }
}

export interface ClaudeCodeAgentsSummary {
  total: number;
  /** Sessioni in piedi: pronte, al lavoro o in attesa. */
  open: number;
  working: number;
  waiting: number;
  notOpened: number;
  text: string;
}

export function claudeCodeAgentsSummary(agents: readonly ClaudeCodeAgent[]): ClaudeCodeAgentsSummary {
  const count = (...s: ClaudeCodeAgentState[]) => agents.filter((a) => s.includes(a.state)).length;
  const total = agents.length;
  const open = count(...OPEN_STATES);
  const working = count('al_lavoro');
  const waiting = count('aspetta_te');
  const notOpened = count('non_aperto');
  const parts = [open === total ? `${total} agenti aperti` : `${open} agenti aperti su ${total}`];
  if (working) parts.push(`${working} al lavoro`);
  if (waiting) parts.push(`${waiting} aspetta${waiting === 1 ? '' : 'no'} te`);
  if (notOpened) parts.push(`${notOpened} non apert${notOpened === 1 ? 'o' : 'i'}`);
  return { total, open, working, waiting, notOpened, text: parts.join(', ') };
}

/** Aggiunge solo gli eventi nuovi: due letture vicine possono ridare gli stessi. Tiene la coda della conversazione. */
export function addClaudeCodeEvents(
  had: ClaudeCodeEvent[],
  read: readonly ClaudeCodeEvent[],
): ClaudeCodeEvent[] {
  const last = had.at(-1)?.seq ?? Number.NEGATIVE_INFINITY;
  const fresh = read.filter((e) => e.seq > last);
  return fresh.length ? [...had, ...fresh].slice(-4 * CLAUDE_CODE_EVENTS_PAGE) : had;
}

/** Una battuta: ciò che la persona ha scritto a un agente e ciò che è successo dopo, per quell'agente. */
export interface ClaudeCodeTurn {
  /** Stabile tra una lettura e l'altra: il `seq` del primo evento. */
  key: string;
  agentSlug: string | null;
  /** null = l'agente ha parlato senza una domanda (inizio pagina, messaggi di stato). */
  person: ClaudeCodeEvent | null;
  replies: ClaudeCodeEvent[];
  /** Strumenti usati (solo il nome in chiaro). */
  activity: ClaudeCodeEvent[];
  notes: ClaudeCodeEvent[];
  startedAt: string;
  lastAt: string;
}

/**
 * Raggruppa gli eventi in battute (persona → agente). Le sessioni sono parallele, una per agente: gli eventi si
 * intrecciano, quindi ogni agente ha la sua battuta aperta finché la persona non gli scrive di nuovo. Le battute
 * escono nell'ordine in cui sono cominciate.
 */
export function groupClaudeCodeTurns(events: readonly ClaudeCodeEvent[]): ClaudeCodeTurn[] {
  const turns: ClaudeCodeTurn[] = [];
  const openByAgent = new Map<string | null, ClaudeCodeTurn>();
  const bySeq = [...new Map(events.map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq);
  for (const e of bySeq) {
    let turn = openByAgent.get(e.agentSlug);
    if (!turn || e.kind === 'persona') {
      turn = {
        key: String(e.seq),
        agentSlug: e.agentSlug,
        person: e.kind === 'persona' ? e : null,
        replies: [],
        activity: [],
        notes: [],
        startedAt: e.at,
        lastAt: e.at,
      };
      turns.push(turn);
      openByAgent.set(e.agentSlug, turn);
    }
    if (e.kind === 'agente') turn.replies.push(e);
    else if (e.kind === 'attivita') turn.activity.push(e);
    else if (e.kind === 'stato') turn.notes.push(e);
    turn.lastAt = e.at;
  }
  return turns;
}

const dayIn = (timeZone: string, iso: string | Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );

/** Le sessioni degli altri che il Capo vede: ancora in piedi, oppure usate oggi (fuso dell'agenzia). */
export function isClaudeCodeOfToday(
  s: { phase: ClaudeCodePhase; requestedAt: string; lastEventAt: string | null },
  now: Date,
  timeZone: string,
): boolean {
  const today = dayIn(timeZone, now);
  if (dayIn(timeZone, s.lastEventAt ?? s.requestedAt) === today) return true;
  if (dayIn(timeZone, s.requestedAt) === today) return true;
  // aperta da ieri e mai chiusa: resta in elenco solo se è aperta davvero, non una richiesta rimasta appesa
  return isClaudeCodeOpen(s.phase) && !isStartExpired({ ...s, message: null }, now);
}
