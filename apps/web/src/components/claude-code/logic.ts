import type { ClaudeCodeAgent, ClaudeCodeEvent } from '@hq/core/browser';
import { AGENT_CATALOG, heroNameOf } from '@hq/core/browser';

/** Funzioni pure del canale «Claude Code»: cosa si legge della conversazione che arriva dal computer. */

/** Il canale di Claude Code sta accanto a quelli della squadra, ma non è un canale della chat. */
export const CLAUDE_CODE_CHANNEL = 'claude-code';

export type ClaudeCodeRow =
  | { kind: 'persona'; id: string; at: string; to: string | null; text: string }
  | {
      kind: 'agente';
      id: string;
      at: string;
      slug: string | null;
      text: string;
      /** La domanda a cui risponde, solo se nel frattempo si è parlato con altri. */
      asked: string | null;
      /** Cosa ha fatto per rispondere: «ricerche sul web», «file letti». */
      used: string[];
    }
  | { kind: 'avviso'; id: string; at: string; slug: string | null; text: string };

/** Le frasi del ponte («Sta cercando sul web») raccontate a lavoro fatto. */
const DONE: Readonly<Record<string, string>> = {
  'Sta leggendo un file': 'file letti',
  'Sta scrivendo un file': 'file scritti',
  'Sta cercando tra i file': 'ricerche tra i file',
  'Sta cercando sul web': 'ricerche sul web',
  'Sta leggendo una pagina web': 'pagine web lette',
  'Sta usando il terminale': 'comandi nel terminale',
  'Sta seguendo una skill': 'skill seguite',
};
export const usedText = (text: string): string => DONE[text] ?? text.replace(/^Sta usando (il )?/, '');

/** Diciannove «Sessione aperta» di fila non dicono niente: lo stato degli agenti si vede già accanto. */
const NOISE = new Set(['Sessione aperta', 'Sessione chiusa']);

/**
 * La conversazione in ordine di tempo, come in un gruppo: le sessioni sono parallele, quindi una risposta può arrivare
 * dopo che si è scritto a un altro; in quel caso porta con sé la domanda. Con `only` si legge un agente solo.
 */
export function claudeCodeRows(
  events: readonly ClaudeCodeEvent[],
  only: string | null = null,
): ClaudeCodeRow[] {
  const rows: ClaudeCodeRow[] = [];
  const open = new Map<string | null, { asked: string | null; used: string[] }>();
  const bySeq = [...new Map(events.map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq);
  for (const e of bySeq) {
    if (only && e.agentSlug !== only) continue;
    const id = String(e.seq);
    const turn = open.get(e.agentSlug) ?? { asked: null, used: [] };
    if (e.kind === 'persona') {
      open.set(e.agentSlug, { asked: e.text, used: [] });
      rows.push({ kind: 'persona', id, at: e.at, to: e.agentSlug, text: e.text });
    } else if (e.kind === 'attivita') {
      const used = usedText(e.text);
      open.set(e.agentSlug, {
        ...turn,
        used: turn.used.includes(used) ? turn.used : [...turn.used, used],
      });
    } else if (e.kind === 'agente') {
      const before = rows.at(-1);
      const next =
        before != null &&
        ((before.kind === 'persona' && before.to === e.agentSlug) ||
          (before.kind !== 'persona' && before.slug === e.agentSlug));
      rows.push({
        kind: 'agente',
        id,
        at: e.at,
        slug: e.agentSlug,
        text: e.text,
        asked: next ? null : turn.asked,
        used: turn.used,
      });
      open.set(e.agentSlug, { asked: turn.asked, used: [] });
    } else if (!NOISE.has(e.text))
      rows.push({ kind: 'avviso', id, at: e.at, slug: e.agentSlug, text: e.text });
  }
  return rows;
}

/** Cosa sta facendo adesso un agente al lavoro: l'ultima attività dopo la domanda. */
export function claudeCodeDoing(events: readonly ClaudeCodeEvent[], slug: string): string {
  const last = events.filter((e) => e.agentSlug === slug).at(-1);
  return last?.kind === 'attivita' ? last.text.replace(/^Sta /, 'sta ') : 'sta pensando';
}

const rank = (a: ClaudeCodeAgent) => (a.state === 'aspetta_te' ? 0 : a.state === 'al_lavoro' ? 1 : 2);

/** La squadra intera: in cima chi aspetta la persona e chi lavora, poi Zeno, poi gli altri. */
export function claudeCodeSquad(agents: readonly ClaudeCodeAgent[]): ClaudeCodeAgent[] {
  const place = (a: ClaudeCodeAgent) =>
    a.slug === 'nick-fury' ? -1 : AGENT_CATALOG.findIndex((x) => x.slug === a.slug);
  return [...agents].sort((a, b) => rank(a) - rank(b) || place(a) - place(b));
}

/** Gli agenti di cui c'è qualcosa da vedere, prima chi aspetta la persona, poi chi lavora, poi chi ha già parlato. */
export function claudeCodeInPlay(
  agents: readonly ClaudeCodeAgent[],
  events: readonly ClaudeCodeEvent[],
): ClaudeCodeAgent[] {
  const spoke = new Set(events.filter((e) => e.kind !== 'stato').map((e) => e.agentSlug));
  return agents.filter((a) => rank(a) < 2 || spoke.has(a.slug)).sort((a, b) => rank(a) - rank(b));
}

/** Una riga su chi c'è da guardare: «Teo aspetta te in Claude Code», «Teo e Kai lavorano in Claude Code». */
export function claudeCodeNews(
  agents: readonly ClaudeCodeAgent[],
): { tone: 'aspetta' | 'lavora'; slugs: string[]; text: string } | null {
  const pick = (state: ClaudeCodeAgent['state']) =>
    agents.filter((a) => a.state === state).map((a) => a.slug);
  const waiting = pick('aspetta_te');
  const slugs = waiting.length ? waiting : pick('al_lavoro');
  if (slugs.length === 0) return null;
  const names = slugs.map((s) => heroNameOf(s));
  const who =
    names.length === 1
      ? names[0]
      : names.length === 2
        ? `${names[0]} e ${names[1]}`
        : `${names[0]}, ${names[1]} e altri ${names.length - 2}`;
  const one = names.length === 1;
  const text = waiting.length
    ? `${who} ${one ? 'ti aspetta' : 'ti aspettano'} in Claude Code`
    : `${who} ${one ? 'lavora' : 'lavorano'} in Claude Code`;
  return { tone: waiting.length ? 'aspetta' : 'lavora', slugs, text };
}
