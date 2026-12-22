import { AGENT_CATALOG, type AgentCatalogEntry } from '../catalog/agents.ts';
import { CHAT_MENTIONS_MAX, type ChatMention, type ChatWorkProposal } from '../contracts/chat.ts';
import type { Id } from '../contracts/common.ts';

/**
 * Menzioni nella chat (funzioni pure, anche nel browser): `@Kai` (eroe), `@tony-stark` (slug), `@Giovanni` (persona).
 * Ordine di risoluzione: nome dell'eroe → persona del workspace (nome completo, primo nome se unico, parte locale
 * dell'email) → slug o nome dell'agente. Così `@Giovanni` è la persona e l'agente "giovanni" si chiama `@Bruno`.
 * Nel campo `mentions` di una consegna, invece, lo slug scritto identico (`giovanni`) è l'agente: vedi `resolveExplicit`.
 */

export interface MentionPerson {
  userId: Id;
  displayName: string;
  email?: string | null;
}

export interface MentionDirectory {
  byHero: Map<string, AgentCatalogEntry>;
  byPerson: Map<string, MentionPerson>;
  byAgent: Map<string, AgentCatalogEntry>;
}

const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

/** Elenco per risolvere le menzioni: agenti del catalogo e persone del workspace. */
export function mentionDirectoryOf(
  people: readonly MentionPerson[],
  agents: readonly AgentCatalogEntry[] = AGENT_CATALOG,
): MentionDirectory {
  const byHero = new Map<string, AgentCatalogEntry>();
  const byAgent = new Map<string, AgentCatalogEntry>();
  for (const a of agents) {
    byHero.set(norm(a.hero.name), a);
    byAgent.set(norm(a.slug), a);
    byAgent.set(norm(a.name), a);
  }
  const byPerson = new Map<string, MentionPerson>();
  const firstNames = new Map<string, MentionPerson[]>();
  for (const p of people) {
    byPerson.set(norm(p.displayName), p);
    const first = norm(p.displayName.split(/\s+/)[0] ?? '');
    if (first) firstNames.set(first, [...(firstNames.get(first) ?? []), p]);
  }
  for (const [first, list] of firstNames) {
    const only = list.length === 1 ? list[0] : undefined;
    if (only && !byPerson.has(first)) byPerson.set(first, only);
  }
  for (const p of people) {
    const local = norm(p.email?.split('@')[0] ?? '');
    if (local && !byPerson.has(local)) byPerson.set(local, p);
  }
  return { byHero, byPerson, byAgent };
}

/**
 * Token `@nome` nel testo (non dentro un'email). Gli apostrofi (`'` e `’`) stanno dentro il nome (`@D'Angelo`), mai in
 * fondo; se il token intero non corrisponde a nessuno vale il pezzo prima del primo apostrofo (`@Kai's` è `@Kai`).
 */
const TOKEN_RE = /(?<![\p{L}\p{N}_.@])@([\p{L}\p{N}](?:[\p{L}\p{N}_.'\u2019-]*[\p{L}\p{N}])?)/gu;
const APOSTROPHE_RE = /['\u2019]/;

function resolve(token: string, dir: MentionDirectory): ChatMention | null {
  const key = norm(token.replace(/^@/, ''));
  if (!key) return null;
  const label = token.startsWith('@') ? token : null;
  const hero = dir.byHero.get(key);
  if (hero) return { type: 'agent', agentSlug: hero.slug, label: label ?? `@${hero.hero.name}` };
  const person = dir.byPerson.get(key);
  if (person) return { type: 'person', userId: person.userId, label: label ?? `@${person.displayName}` };
  const agent = dir.byAgent.get(key);
  if (agent) return { type: 'agent', agentSlug: agent.slug, label: label ?? `@${agent.hero.name}` };
  return null;
}

const targetOf = (m: ChatMention): string => (m.type === 'agent' ? `a:${m.agentSlug}` : `p:${m.userId}`);

/**
 * Una voce di `mentions`: lì il formato chiede lo slug, quindi uno slug scritto identico è l'agente anche se una persona
 * del team ha lo stesso nome. Senza, «@Bruno» con `giovanni` avvisava anche il Capo (decisione 498). Se il testo ha
 * già menzionato quella persona (`@Giovanni`), la voce ripete lei e non aggiunge l'agente.
 */
function resolveExplicit(
  entry: string,
  dir: MentionDirectory,
  seen: ReadonlySet<string>,
): ChatMention | null {
  const agent = dir.byAgent.get(norm(entry));
  const person = dir.byPerson.get(norm(entry));
  if (agent?.slug === entry && !(person && seen.has(`p:${person.userId}`)))
    return { type: 'agent', agentSlug: agent.slug, label: `@${agent.hero.name}` };
  return resolve(entry, dir);
}

/**
 * Menzioni risolte del testo, più quelle esplicite (es. `mentions` della consegna, senza `@`): senza doppioni, nell'ordine
 * in cui compaiono, al massimo 5. I token che non corrispondono a nessuno si ignorano.
 */
export function parseMentions(
  text: string,
  dir: MentionDirectory,
  explicit: readonly string[] = [],
): ChatMention[] {
  const out: ChatMention[] = [];
  const seen = new Set<string>();
  const push = (m: ChatMention | null) => {
    if (!m || out.length >= CHAT_MENTIONS_MAX) return;
    const k = targetOf(m);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ ...m, label: m.label.slice(0, 80) });
  };
  for (const match of text.matchAll(TOKEN_RE)) {
    const token = match[0];
    const cut = token.search(APOSTROPHE_RE);
    push(resolve(token, dir) ?? (cut > 1 ? resolve(token.slice(0, cut), dir) : null));
  }
  for (const e of explicit) push(resolveExplicit(e.trim(), dir, seen));
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Testo senza le menzioni degli agenti (le istruzioni di una proposta di lavoro). */
export function stripMentions(text: string, mentions: readonly ChatMention[]): string {
  let t = text;
  for (const m of mentions) {
    if (m.type !== 'agent') continue;
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}_.@])${escapeRe(m.label)}(?![\\p{L}\\p{N}_-])`, 'gu'), ' ');
  }
  return t
    .replace(/[ \t]+/g, ' ')
    .replace(/^[\s,;:.-]+/, '')
    .trim();
}

/**
 * Proposte di lavoro di un messaggio di una persona: una per agente menzionato, con il cliente del canale. Non lanciano
 * nulla: la UI mostra "Lancia" e passa dal flusso normale.
 */
export function proposalsFrom(
  text: string,
  mentions: readonly ChatMention[],
  clientId: Id | null,
): ChatWorkProposal[] {
  const instructions = stripMentions(text, mentions);
  return mentions
    .filter((m): m is Extract<ChatMention, { type: 'agent' }> => m.type === 'agent')
    .map((m) => ({ agentSlug: m.agentSlug, clientId, text: instructions }));
}
