import {
  AGENT_CATALOG,
  type AgentCatalogEntry,
  CHAT_WORKSPACE_CHANNEL,
  type ChatChannelKey,
  type ChatMention,
  type ChatMessage,
  type ChatMessageKind,
  chatChannelKey,
} from '@hq/core/browser';
import type { Id } from '@/data/types';

/** Funzioni pure della chat della squadra (niente React): chi parla, testo con menzioni, canale del cliente attivo. */

const bySlug = new Map(AGENT_CATALOG.map((a) => [a.slug, a]));
export const agentOf = (slug: string): AgentCatalogEntry | undefined => bySlug.get(slug);

/** Canale del cliente selezionato (`squadra` se nessuno). */
export const channelOfClient = (clientId: Id | null): ChatChannelKey => chatChannelKey(clientId);
export const SQUADRA: ChatChannelKey = CHAT_WORKSPACE_CHANNEL;

/**
 * Il canale da aprire da soli: quello del cliente scelto, o `#squadra`. Se in `#squadra` non ha mai scritto nessuno si
 * apre il canale dove si è parlato per ultimo: gli agenti lavorano quasi sempre nei canali dei clienti.
 */
export function defaultChannel(
  list: ReadonlyArray<{ channel: { key: ChatChannelKey }; lastMessageAt: string | null }>,
  clientId: Id | null,
): ChatChannelKey {
  if (clientId) return channelOfClient(clientId);
  if (list.find((c) => c.channel.key === SQUADRA)?.lastMessageAt) return SQUADRA;
  const lively = list
    .filter((c) => c.lastMessageAt)
    .reduce<(typeof list)[number] | null>(
      (a, c) => (!a || (c.lastMessageAt ?? '') > (a.lastMessageAt ?? '') ? c : a),
      null,
    );
  return lively?.channel.key ?? SQUADRA;
}

/**
 * Il canale da mostrare sapendo quale si sta già guardando: un messaggio arrivato altrove non lo cambia sotto gli occhi
 * di chi legge o scrive. Si sceglie di nuovo solo cambiando cliente, o se quel canale non c'è più.
 */
export function channelToShow(
  list: Parameters<typeof defaultChannel>[0],
  clientId: Id | null,
  seen: { client: Id | null; key: ChatChannelKey } | null,
): ChatChannelKey {
  return seen && seen.client === clientId && list.some((c) => c.channel.key === seen.key)
    ? seen.key
    : defaultChannel(list, clientId);
}

export interface Speaker {
  type: 'agent' | 'person' | 'system';
  /** Nome in evidenza: l'eroe ("Nilo"), la persona o "HQ". */
  name: string;
  /** Piccolo: l'agente ("Clark Kent") e il suo ruolo. */
  agent: string | null;
  role: string | null;
  color: string;
  slug: string | null;
  userId: Id | null;
}

const HQ_COLOR = 'var(--color-text-dim)';
const PERSON_COLOR = 'var(--color-info)';

export function speakerOf(m: ChatMessage): Speaker {
  if (m.author.type === 'agent') {
    const e = agentOf(m.author.agentSlug);
    return {
      type: 'agent',
      name: e?.hero.name ?? m.authorName,
      agent: e?.name ?? null,
      role: e?.role ?? null,
      color: e?.color ?? HQ_COLOR,
      slug: m.author.agentSlug,
      userId: null,
    };
  }
  if (m.author.type === 'person')
    return {
      type: 'person',
      name: m.authorName,
      agent: null,
      role: null,
      color: PERSON_COLOR,
      slug: null,
      userId: m.author.userId,
    };
  return { type: 'system', name: 'HQ', agent: null, role: null, color: HQ_COLOR, slug: null, userId: null };
}

/** Pezzo di testo con la posizione di partenza (chiave stabile per React). */
export type Segment = { at: number; text: string } | { at: number; mention: ChatMention; text: string };

/** Spezza il testo nei pezzi normali e nelle menzioni (cerca l'etichetta scritta, es. `@Kai`, senza maiuscole). */
export function segmentsOf(text: string, mentions: readonly ChatMention[]): Segment[] {
  if (mentions.length === 0) return [{ at: 0, text }];
  const lower = text.toLowerCase();
  const hits: { from: number; to: number; mention: ChatMention }[] = [];
  for (const m of mentions) {
    const label = m.label.toLowerCase();
    let at = 0;
    for (;;) {
      const i = lower.indexOf(label, at);
      if (i < 0) break;
      const before = i === 0 ? '' : (lower[i - 1] ?? '');
      const after = lower[i + label.length] ?? '';
      const wordChar = /[\p{L}\p{N}_]/u;
      at = i + label.length;
      if (wordChar.test(before) || wordChar.test(after)) continue;
      if (hits.some((h) => i < h.to && at > h.from)) continue;
      hits.push({ from: i, to: at, mention: m });
    }
  }
  hits.sort((a, b) => a.from - b.from);
  const out: Segment[] = [];
  let pos = 0;
  for (const h of hits) {
    if (h.from > pos) out.push({ at: pos, text: text.slice(pos, h.from) });
    out.push({ at: h.from, mention: h.mention, text: text.slice(h.from, h.to) });
    pos = h.to;
  }
  if (pos < text.length) out.push({ at: pos, text: text.slice(pos) });
  return out;
}

export const KIND_LABEL: Record<ChatMessageKind, string> = {
  status: 'Stato',
  handoff: 'Passaggio',
  question: 'Domanda',
  result: 'Risultato',
  alert: 'Allarme',
  human: 'Messaggio',
};

/** Giorno dei messaggi per i separatori ("Oggi", "Ieri", "17 dicembre"). */
export function dayLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, now)) return 'Oggi';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (same(d, y)) return 'Ieri';
  return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' });
}

export const clockTime = (iso: string): string =>
  new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

/** Menzioni che toccano la persona (per evidenziare il messaggio). */
export const mentionsMe = (m: ChatMessage, userId: Id | null): boolean =>
  !!userId && m.mentions.some((x) => x.type === 'person' && x.userId === userId);

/**
 * Annuncio per gli screen reader dei messaggi arrivati in fondo alla conversazione. Mai il primo caricamento, mai i
 * messaggi più vecchi caricati in cima, mai i propri (chi scrive sa già cosa ha scritto): solo il lavoro nuovo.
 */
export function announceNew(
  before: readonly ChatMessage[],
  after: readonly ChatMessage[],
  me: Id | null,
): string | null {
  const lastBefore = before[before.length - 1];
  if (!lastBefore) return null;
  const at = after.findIndex((m) => m.id === lastBefore.id);
  if (at < 0) return null;
  const known = new Set(before.map((m) => m.id));
  const added = after
    .slice(at + 1)
    .filter((m) => !known.has(m.id) && !(m.author.type === 'person' && m.author.userId === me));
  const last = added[added.length - 1];
  if (!last) return null;
  const who = speakerOf(last).name;
  return added.length === 1
    ? `${who}: ${last.text}`
    : `${added.length} messaggi nuovi. L’ultimo, di ${who}: ${last.text}`;
}
