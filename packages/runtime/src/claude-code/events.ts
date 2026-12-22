/**
 * Dagli eventi scritti dal ponte agli eventi e agli stati di HQ Lab (decisione 518). Funzioni pure sullo stato del
 * servizio: niente disco, niente rete. Di uno strumento passa solo cosa sta facendo, mai cosa gli è stato chiesto.
 */
import {
  AGENT_CATALOG,
  CLAUDE_CODE_MESSAGE_MAX,
  CLAUDE_CODE_TEXT_MAX,
  type ClaudeCodeAgent,
  type ClaudeCodeAgentState,
  type ClaudeCodeEventKind,
} from '@hq/core';
import { cleanText, cutText, obscureSecrets } from './redact.ts';

/** Una riga scritta da `ponte.mjs` o dallo script `avvia-squadra.mjs`. */
export interface BridgeEntry {
  v: 1;
  at: string;
  evento: string;
  claude?: string;
  agente?: string | null;
  origine?: string;
  strumento?: string;
  testo?: string | null;
  tipo?: string;
  motivo?: string;
  aperte?: string[];
  nonAperte?: string[];
}

export interface BridgeState {
  nextSeq: number;
  /** Numero già assegnato a un file non ancora confermato: se si rimanda, resta lo stesso (niente doppioni). */
  pending: Record<string, number>;
  /** Sessione di Claude Code → slug dell'agente. */
  sessions: Record<string, string>;
  /** Stati degli agenti ancora da riportare. */
  changes: Record<string, ClaudeCodeAgentState>;
  squad: { open: string[]; missing: string[] } | null;
  message: string | null;
  /** Ultima attività per sessione, per non ripetere «Sta leggendo un file» dieci volte. */
  lastActivity: Record<string, string>;
  /** Momento (ms) dell'ultimo evento applicato per sessione: uno più vecchio, arrivato tardi, non cambia lo stato. */
  lastAt: Record<string, number>;
  /** Ultimo stato di ogni agente, anche se già riportato. */
  current: Record<string, ClaudeCodeAgentState>;
}

export const emptyState = (nextSeq: number): BridgeState => ({
  nextSeq,
  pending: {},
  sessions: {},
  changes: {},
  squad: null,
  message: null,
  lastActivity: {},
  lastAt: {},
  current: {},
});

const typeName = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Il file agente della light (nome dell'eroe) → slug della web. */
export const SLUG_BY_TYPE: ReadonlyMap<string, string> = new Map(
  AGENT_CATALOG.map((a) => [typeName(a.hero.name), a.slug]),
);

const ACTIVITY: Readonly<Record<string, string>> = {
  Read: 'Sta leggendo un file',
  Write: 'Sta scrivendo un file',
  Edit: 'Sta scrivendo un file',
  MultiEdit: 'Sta scrivendo un file',
  Glob: 'Sta cercando tra i file',
  Grep: 'Sta cercando tra i file',
  WebSearch: 'Sta cercando sul web',
  WebFetch: 'Sta leggendo una pagina web',
  Bash: 'Sta usando il terminale',
  PowerShell: 'Sta usando il terminale',
  Skill: 'Sta seguendo una skill',
};

export function activityText(tool: string): string {
  if (tool.startsWith('mcp__')) {
    const server = (tool.split('__')[1] ?? '')
      .replace(/^claude_ai_/i, '')
      .replace(/[^A-Za-z0-9 -]+/g, ' ')
      .trim();
    return `Sta usando il connettore ${server.slice(0, 60)}`.trim();
  }
  return (
    ACTIVITY[tool] ?? `Sta usando ${tool.replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 60) || 'uno strumento'}`
  );
}

export interface BridgeEvent {
  agentSlug: string | null;
  kind: ClaudeCodeEventKind;
  text: string;
  at: string;
}

const NEEDS_PERSON = new Set([
  'permission_prompt',
  'elicitation_dialog',
  'elicitation_url_dialog',
  'agent_needs_input',
]);

/** Perché una risposta non è arrivata (`StopFailure`): la persona deve fare qualcosa, e qui legge cosa. */
const FAILURES: Readonly<Record<string, string>> = {
  rate_limit: 'Non ha risposto: hai raggiunto il limite di uso di Claude. Riprova più tardi.',
  authentication_failed: 'Non ha risposto: devi rifare l’accesso a Claude. Nella sua finestra scrivi /login.',
  oauth_org_not_allowed:
    'Non ha risposto: questo account Claude non è ammesso. Nella sua finestra scrivi /login.',
  account_on_hold: 'Non ha risposto: il tuo account Claude è sospeso. Controllalo su claude.ai.',
  billing_error: 'Non ha risposto: c’è un problema con l’abbonamento Claude. Controllalo su claude.ai.',
  server_error: 'Non ha risposto: il servizio di Claude ha avuto un errore. Riprova tra poco.',
  max_output_tokens: 'La risposta era troppo lunga e si è interrotta: chiedila in più parti.',
};
const FAILED = 'Non ha risposto: guarda l’errore nella sua finestra.';

/** Un evento arrivato fuori ordine dista poco; se dista di più è l'orologio del computer che è stato corretto. */
const LATE_MS = 60_000;

/** Il testo che esce dal computer: pulito, poi oscurato, poi accorciato (un taglio non lascia mezza chiave in chiaro). */
const outgoing = (text: string, max: number, note?: string): string =>
  cutText(obscureSecrets(cleanText(text)), max, note);

/**
 * Applica una riga allo stato e restituisce l'evento da mandare (null = nessuno). `name` è il file: se ha già un
 * numero, è un reinvio e non si salta come ripetizione.
 */
export function applyEntry(state: BridgeState, entry: BridgeEntry, name: string): BridgeEvent | null {
  const claude = typeof entry.claude === 'string' ? entry.claude : '';
  const own = entry.agente ? SLUG_BY_TYPE.get(typeName(entry.agente)) : undefined;
  if (own && claude) state.sessions[claude] = own;
  const slug = own ?? state.sessions[claude] ?? null;
  const resent = state.pending[name] !== undefined;
  // due hook vicini possono finire al contrario: l'ultimo stato è quello dell'evento più recente
  const at = Date.parse(entry.at);
  const last = state.lastAt[claude];
  const late = last !== undefined && at < last && last - at < LATE_MS;
  if (claude && !late && Number.isFinite(at)) state.lastAt[claude] = at;
  const before = slug ? state.current[slug] : undefined;
  const set = (s: ClaudeCodeAgentState) => {
    if (!slug || late) return;
    state.changes[slug] = s;
    state.current[slug] = s;
  };
  const event = (kind: ClaudeCodeEventKind, text: string): BridgeEvent | null => {
    const out = outgoing(text, CLAUDE_CODE_TEXT_MAX);
    return out.trim() ? { agentSlug: slug, kind, text: out, at: entry.at } : null;
  };
  if (entry.evento !== 'PreToolUse' && !late) delete state.lastActivity[claude];
  switch (entry.evento) {
    case 'SessionStart':
      if (entry.origine === 'compact') return null;
      set('pronto');
      // Claude Code riavvia da solo le sessioni ferme (aggiornamento, memoria): si annuncia solo la prima volta
      if (entry.origine !== 'startup' || (!resent && before !== undefined && before !== 'chiuso'))
        return null;
      return event('stato', 'Sessione aperta');
    case 'UserPromptSubmit':
      set('al_lavoro');
      return entry.testo?.trim() ? event('persona', entry.testo) : null;
    case 'PreToolUse': {
      set('al_lavoro');
      const text = activityText(String(entry.strumento ?? ''));
      // arrivata dopo la risposta: scritta sotto, sembrerebbe ancora al lavoro
      if (!resent && (late || state.lastActivity[claude] === text)) return null;
      if (!late) state.lastActivity[claude] = text;
      return event('attivita', text);
    }
    case 'Stop':
      set('pronto');
      return entry.testo?.trim() ? event('agente', entry.testo) : null;
    case 'StopFailure':
      set('aspetta_te');
      return event('stato', FAILURES[entry.motivo ?? ''] ?? FAILED);
    case 'Interrupt':
      set('pronto');
      return event('stato', 'Risposta interrotta.');
    case 'Notification':
      // un minuto dopo la fine della risposta: se un evento si è perso, l'agente non resta «al lavoro» per sempre
      if (entry.tipo === 'idle_prompt' && before === 'al_lavoro') set('pronto');
      if (!NEEDS_PERSON.has(entry.tipo ?? '')) return null;
      set('aspetta_te');
      return event('stato', 'Aspetta una tua risposta nella sua finestra.');
    case 'SessionEnd':
      delete state.sessions[claude];
      if (entry.motivo === 'clear' || entry.motivo === 'resume') return null;
      // mai aperta in questa conversazione: è un agente di quella di prima, che si sta chiudendo
      if (before === undefined) return null;
      // la persona può avere due sessioni dello stesso agente: finché ne resta una, è aperto
      if (slug && Object.values(state.sessions).includes(slug)) return null;
      set('chiuso');
      return event('stato', 'Sessione chiusa');
    case 'Squadra': {
      const slugs = (list: string[] | undefined) =>
        (list ?? []).map((t) => SLUG_BY_TYPE.get(typeName(t))).filter((s): s is string => Boolean(s));
      state.squad = { open: slugs(entry.aperte), missing: slugs(entry.nonAperte) };
      for (const s of state.squad.open) state.current[s] ??= 'pronto';
      const text = entry.testo?.trim();
      const e = text ? event('stato', text) : null;
      if (!text || !e) return null;
      state.message = outgoing(text, CLAUDE_CODE_MESSAGE_MAX, '…');
      return { ...e, agentSlug: null };
    }
    default:
      return null;
  }
}

/** L'elenco intero degli agenti con gli stati nuovi. */
export function nextAgents(agents: readonly ClaudeCodeAgent[], state: BridgeState): ClaudeCodeAgent[] {
  return agents.map((a) => {
    let s = state.changes[a.slug] ?? a.state;
    // aperta dallo script (o già aperta da prima, senza un nuovo SessionStart)
    if (state.squad?.open.includes(a.slug) && ['da_aprire', 'non_aperto', 'chiuso'].includes(s)) s = 'pronto';
    if (state.squad?.missing.includes(a.slug) && !state.changes[a.slug]) s = 'non_aperto';
    return { slug: a.slug, state: s };
  });
}
