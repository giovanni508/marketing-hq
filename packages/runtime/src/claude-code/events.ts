/**
 * Dagli eventi scritti dal ponte agli eventi e agli stati di HQ Lab (decisione 518). Funzioni pure sullo stato del
 * servizio: niente disco, niente rete. Di uno strumento passa solo cosa sta facendo, mai cosa gli è stato chiesto.
 */
import {
  AGENT_CATALOG,
  CLAUDE_CODE_TEXT_MAX,
  type ClaudeCodeAgent,
  type ClaudeCodeAgentState,
  type ClaudeCodeEventKind,
} from '@hq/core';
import { obscureSecrets } from './redact.ts';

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
}

export const emptyState = (nextSeq: number): BridgeState => ({
  nextSeq,
  pending: {},
  sessions: {},
  changes: {},
  squad: null,
  message: null,
  lastActivity: {},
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

const NEEDS_PERSON = new Set(['permission_prompt', 'elicitation_dialog', 'agent_needs_input']);

/**
 * Applica una riga allo stato e restituisce l'evento da mandare (null = nessuno). `name` è il file: se ha già un
 * numero, è un reinvio e non si salta come ripetizione.
 */
export function applyEntry(state: BridgeState, entry: BridgeEntry, name: string): BridgeEvent | null {
  const claude = typeof entry.claude === 'string' ? entry.claude : '';
  const own = entry.agente ? SLUG_BY_TYPE.get(typeName(entry.agente)) : undefined;
  if (own && claude) state.sessions[claude] = own;
  const slug = own ?? state.sessions[claude] ?? null;
  const set = (s: ClaudeCodeAgentState) => {
    if (slug) state.changes[slug] = s;
  };
  const event = (kind: ClaudeCodeEventKind, text: string): BridgeEvent => ({
    agentSlug: slug,
    kind,
    // prima si oscura, poi si accorcia: un taglio non deve lasciare mezza chiave in chiaro
    text: obscureSecrets(text).slice(0, CLAUDE_CODE_TEXT_MAX),
    at: entry.at,
  });
  if (entry.evento !== 'PreToolUse') delete state.lastActivity[claude];
  switch (entry.evento) {
    case 'SessionStart':
      if (entry.origine === 'compact') return null;
      set('pronto');
      return entry.origine === 'startup' ? event('stato', 'Sessione aperta') : null;
    case 'UserPromptSubmit':
      set('al_lavoro');
      return entry.testo?.trim() ? event('persona', entry.testo) : null;
    case 'PreToolUse': {
      set('al_lavoro');
      const text = activityText(String(entry.strumento ?? ''));
      if (state.pending[name] === undefined && state.lastActivity[claude] === text) return null;
      state.lastActivity[claude] = text;
      return event('attivita', text);
    }
    case 'Stop':
      set('pronto');
      return entry.testo?.trim() ? event('agente', entry.testo) : null;
    case 'Notification':
      if (!NEEDS_PERSON.has(entry.tipo ?? '')) return null;
      set('aspetta_te');
      return event('stato', 'Aspetta una tua risposta nella sua finestra.');
    case 'SessionEnd':
      if (entry.motivo === 'clear' || entry.motivo === 'resume') return null;
      set('chiuso');
      return event('stato', 'Sessione chiusa');
    case 'Squadra': {
      const slugs = (list: string[] | undefined) =>
        (list ?? []).map((t) => SLUG_BY_TYPE.get(typeName(t))).filter((s): s is string => Boolean(s));
      state.squad = { open: slugs(entry.aperte), missing: slugs(entry.nonAperte) };
      const text = entry.testo?.trim();
      if (!text) return null;
      state.message = obscureSecrets(text).slice(0, 400);
      return { ...event('stato', text), agentSlug: null };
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
