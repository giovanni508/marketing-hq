'use client';

import {
  type AgentCatalogEntry,
  type ChatChannelKey,
  type ChatMessage,
  type ChatMessageKind,
  PERSON_REPLY_NO_COMPUTER_AFTER_MS,
  PERSON_REPLY_RECOVER_MINUTES,
} from '@hq/core/browser';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDataSource, useQuery } from '@/data/provider';
import type { DataSource } from '@/data/source';
import type { ChatChannelView, ChatReplyStateView, Id } from '@/data/types';
import { agentOf } from '@/lib/chat';

/** Canali con non letti e menzioni (si ricarica a ogni messaggio e a ogni "letto"). */
export function useChatChannels(workspaceId: Id | null) {
  return useQuery(
    workspaceId,
    ['chat', 'chatRead', 'clients'],
    (d) => d.listChatChannels(workspaceId as string),
    [workspaceId],
  );
}

/** Totale dei non letti (voce "Chat" del menu). Un errore non rompe il menu: conta zero. */
export function useUnreadTotal(workspaceId: Id | null): { unread: number; mentions: number } {
  const q = useChatChannels(workspaceId);
  return useMemo(() => {
    const list = q.data ?? [];
    return {
      unread: list.reduce((n, c) => n + c.unread, 0),
      mentions: list.reduce((n, c) => n + c.mentions, 0),
    };
  }, [q.data]);
}

const byTime = (a: ChatMessage, b: ChatMessage) =>
  new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id.localeCompare(b.id);

export interface Conversation {
  messages: ChatMessage[];
  hasMore: boolean;
  loading: boolean;
  loadingOlder: boolean;
  error: Error | null;
  loadOlder: () => Promise<void>;
  reload: () => void;
  /** Aggiunge subito un messaggio appena inviato (prima che arrivi l'avviso in tempo reale). */
  append: (m: ChatMessage) => void;
}

/**
 * Conversazione di un canale: ultima pagina, messaggi più vecchi a richiesta (`beforeId`), e aggiornamento in tempo
 * reale sull'argomento `chat` senza rimettere la schermata in caricamento.
 */
export function useConversation(workspaceId: Id | null, channel: ChatChannelKey | null): Conversation {
  const ds = useDataSource();
  const [state, setState] = useState<{
    key: string;
    messages: ChatMessage[];
    hasMore: boolean;
    loading: boolean;
    error: Error | null;
  }>({ key: '', messages: [], hasMore: false, loading: true, error: null });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const seq = useRef(0);
  const key = workspaceId && channel ? `${workspaceId}|${channel}` : '';

  const fetchLatest = useCallback(
    async (silent: boolean) => {
      if (!workspaceId || !channel) return;
      const n = ++seq.current;
      if (!silent) setState((s) => ({ ...s, key, loading: true, error: null }));
      try {
        const page = await ds.listChatMessages(workspaceId, channel);
        if (n !== seq.current) return;
        setState((s) => {
          const prev = s.key === key ? s.messages : [];
          const ids = new Set(page.messages.map((m) => m.id));
          // se la pagina nuova non tocca quella vecchia c'è un buco: si riparte dalla pagina nuova
          const overlaps = prev.length === 0 || prev.some((m) => ids.has(m.id));
          const merged = overlaps
            ? [...prev.filter((m) => !ids.has(m.id)), ...page.messages].sort(byTime)
            : page.messages;
          return {
            key,
            messages: merged,
            hasMore: overlaps && prev.length > 0 ? s.hasMore : page.hasMore,
            loading: false,
            error: null,
          };
        });
      } catch (e) {
        if (n === seq.current)
          setState((s) => ({
            ...s,
            key,
            loading: false,
            error: e instanceof Error ? e : new Error(String(e)),
          }));
      }
    },
    [ds, workspaceId, channel, key],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` identifica workspace e canale
  useEffect(() => {
    if (!workspaceId || !channel) return;
    setState({ key, messages: [], hasMore: false, loading: true, error: null });
    void fetchLatest(true);
    const off = ds.subscribe(workspaceId, 'chat', () => void fetchLatest(true));
    return () => {
      seq.current++;
      off();
    };
  }, [ds, key, fetchLatest]);

  const messages = state.key === key ? state.messages : [];

  const loadOlder = useCallback(async () => {
    if (!workspaceId || !channel || loadingOlder) return;
    const first = messages[0];
    if (!first) return;
    setLoadingOlder(true);
    try {
      const page = await ds.listChatMessages(workspaceId, channel, { beforeId: first.id });
      setState((s) => {
        if (s.key !== key) return s;
        const have = new Set(s.messages.map((m) => m.id));
        return {
          ...s,
          messages: [...page.messages.filter((m) => !have.has(m.id)), ...s.messages].sort(byTime),
          hasMore: page.hasMore,
        };
      });
    } catch (e) {
      setState((s) => ({ ...s, error: e instanceof Error ? e : new Error(String(e)) }));
    } finally {
      setLoadingOlder(false);
    }
  }, [ds, workspaceId, channel, key, messages, loadingOlder]);

  const append = useCallback(
    (m: ChatMessage) =>
      setState((s) =>
        s.key !== key || s.messages.some((x) => x.id === m.id)
          ? s
          : { ...s, messages: [...s.messages, m].sort(byTime) },
      ),
    [key],
  );

  return {
    messages,
    hasMore: state.key === key ? state.hasMore : false,
    loading: state.key !== key || state.loading,
    loadingOlder,
    error: state.key === key ? state.error : null,
    loadOlder,
    reload: () => void fetchLatest(false),
    append,
  };
}

/** Agenti al lavoro (run in corso) per un canale: chi lavora su quel cliente, oppure sul workspace per `#squadra`. */
export function useTypingAgents(workspaceId: Id | null, clientId: Id | null): AgentCatalogEntry[] {
  const q = useQuery(workspaceId, ['runs'], (d) => d.listRuns(workspaceId as string), [workspaceId]);
  return useMemo(() => {
    const seen = new Set<string>();
    const out: AgentCatalogEntry[] = [];
    for (const v of q.data ?? []) {
      if (v.run.status !== 'running' || (v.run.clientId ?? null) !== clientId) continue;
      if (seen.has(v.run.agentSlug)) continue;
      seen.add(v.run.agentSlug);
      out.push(v.agent);
    }
    return out;
  }, [q.data, clientId]);
}

/** Chi sta lavorando adesso in tutta l'agenzia, per qualunque cliente: ognuno una volta sola. */
export function useWorkingAgents(workspaceId: Id | null): AgentCatalogEntry[] {
  const q = useQuery(workspaceId, ['runs'], (d) => d.listRuns(workspaceId as string), [workspaceId]);
  return useMemo(() => {
    const out = new Map<string, AgentCatalogEntry>();
    for (const v of q.data ?? []) if (v.run.status === 'running') out.set(v.run.agentSlug, v.agent);
    return [...out.values()];
  }, [q.data]);
}

/** Messaggi di una persona che aspettano ancora una risposta (finestra di controllo dell'app: 5 minuti). */
const REPLY_WATCH_MS = 5 * 60_000;

export interface PersonReplyActivity {
  /** Agenti che stanno preparando una risposta a un messaggio di una persona. */
  typing: AgentCatalogEntry[];
  /** Messaggi di `me` senza risposta né computer che l'abbia presa in carico, oltre i ~20 secondi. */
  noComputer: ReadonlySet<Id>;
  /**
   * Miei messaggi appena inviati (meno di 20 s) che nessun computer ha ancora preso in carico: lo stato tra "inviato"
   * e "sta scrivendo". Senza questo, i primi secondi sembrano un blocco.
   */
  waiting: ReadonlySet<Id>;
}

/**
 * Funzione pura (provata): dallo stato delle prenotazioni e dai messaggi del canale, chi sta scrivendo e dove
 * mostrare la nota "nessun computer acceso". La nota compare solo sui MIEI messaggi, dopo 20 s senza prenotazione né
 * risposta, e solo finché un computer potrebbe ancora recuperarli (30 minuti).
 */
export function personReplyActivity(input: {
  messages: readonly ChatMessage[];
  state: ChatReplyStateView | null;
  me: Id | null;
  nowMs: number;
}): PersonReplyActivity {
  const { messages, state, me, nowMs } = input;
  const answered = new Set(messages.filter((m) => m.replyTo).map((m) => m.replyTo as Id));
  const claimed = new Set(state?.claimed ?? []);
  const waiting = new Set<Id>();
  for (const m of messages) {
    if (m.author.type !== 'person' || m.author.userId !== me || m.kind !== 'human') continue;
    const age = nowMs - new Date(m.createdAt).getTime();
    if (age < 0 || age >= PERSON_REPLY_NO_COMPUTER_AFTER_MS) continue;
    if (!claimed.has(m.id) && !answered.has(m.id)) waiting.add(m.id);
  }
  if (!state) return { typing: [], noComputer: new Set(), waiting };
  // una risposta già in chat non è più "in preparazione" (il DB potrebbe averla appena pubblicata)
  const published = new Set(
    messages.filter((m) => m.dedupeKey?.startsWith('reply:')).map((m) => m.dedupeKey as string),
  );
  const typing = state.typing
    .filter((t) => !published.has(`reply:${t.messageId.toLowerCase()}:${t.agentSlug}`))
    .map((t) => agentOf(t.agentSlug))
    .filter((a, i, all): a is AgentCatalogEntry => a !== undefined && all.indexOf(a) === i);
  const noComputer = new Set<Id>();
  for (const m of messages) {
    if (m.author.type !== 'person' || m.author.userId !== me || m.kind !== 'human') continue;
    const age = nowMs - new Date(m.createdAt).getTime();
    if (age < PERSON_REPLY_NO_COMPUTER_AFTER_MS || age > PERSON_REPLY_RECOVER_MINUTES * 60_000) continue;
    if (claimed.has(m.id) || answered.has(m.id)) continue;
    noComputer.add(m.id);
  }
  return { typing, noComputer, waiting };
}

/**
 * Risposte degli agenti alle persone nel canale: legge lo stato delle prenotazioni (a ogni avviso di chat e ogni 3 s
 * finché c'è un messaggio recente senza risposta) e lo confronta con i messaggi.
 */
export function usePersonReplyActivity(
  workspaceId: Id | null,
  channel: ChatChannelKey | null,
  messages: readonly ChatMessage[],
  me: Id | null,
): PersonReplyActivity {
  const ds = useDataSource();
  const [state, setState] = useState<{ key: string; value: ChatReplyStateView } | null>(null);
  const [, setTick] = useState(0);
  const key = workspaceId && channel ? `${workspaceId}|${channel}` : '';
  const seq = useRef(0);

  const fetchState = useCallback(async () => {
    if (!workspaceId || !channel) return;
    const n = ++seq.current;
    try {
      const value = await ds.getChatReplyState(workspaceId, channel);
      if (n === seq.current) setState({ key, value });
    } catch {
      /* l'indicatore è un di più: se lo stato non risponde non si mostra nulla */
    }
  }, [ds, workspaceId, channel, key]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` identifica workspace e canale
  useEffect(() => {
    if (!workspaceId || !channel) return;
    void fetchState();
    const off = ds.subscribe(workspaceId, 'chat', () => void fetchState());
    return () => {
      seq.current++;
      off();
    };
  }, [ds, key, fetchState]);

  const nowMs = ds.now().getTime();
  const watching = messages.some(
    (m) =>
      m.author.type === 'person' &&
      nowMs - new Date(m.createdAt).getTime() < REPLY_WATCH_MS &&
      !messages.some((r) => r.replyTo === m.id),
  );
  const busy = watching || (state?.key === key && state.value.typing.length > 0);
  // nei primi secondi dopo l'invio si guarda più spesso: "sta scrivendo" deve comparire appena c'è una prenotazione
  const fresh = messages.some(
    (m) =>
      m.author.type === 'person' &&
      nowMs - new Date(m.createdAt).getTime() < PERSON_REPLY_NO_COMPUTER_AFTER_MS &&
      !messages.some((r) => r.replyTo === m.id),
  );
  const everyMs = fresh ? 1200 : 3000;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => {
      setTick((x) => x + 1);
      void fetchState();
    }, everyMs);
    return () => clearInterval(t);
  }, [busy, everyMs, fetchState]);

  // il giro da 3 s rinnova la schermata anche senza nuovi dati: la nota compare dopo 20 s
  return personReplyActivity({
    messages,
    state: state?.key === key ? state.value : null,
    me,
    nowMs: ds.now().getTime(),
  });
}

/** Un fumetto sopra la testa di un eroe: l'ultimo messaggio che ha scritto, per qualche secondo. */
export interface Bubble {
  id: string;
  text: string;
  kind: ChatMessageKind;
  agentSlug: string;
  at: number;
}

const BUBBLE_MS = 9000;

/**
 * Segue i canali e, quando un agente scrive un messaggio nuovo (mai uno già presente al caricamento), lo passa a
 * `onChange` per qualche secondo. Una sola voce per agente. Restituisce lo stop: toglie l'ascolto, cancella i timer,
 * ignora le letture ancora in volo e svuota i fumetti (così né il fumetto né la clip `talking` restano appesi
 * quando si cambia workspace o si lascia la Caverna).
 */
export function trackChatBubbles(
  ds: Pick<DataSource, 'listChatChannels' | 'listChatMessages' | 'subscribe'>,
  workspaceId: Id,
  onChange: (bubbles: Record<string, Bubble>) => void,
  ttlMs = BUBBLE_MS,
): () => void {
  let off = false;
  let primed = false;
  let running = false;
  let again = false;
  let current: Record<string, Bubble> = {};
  const seen = new Map<string, number>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const set = (next: Record<string, Bubble>) => {
    current = next;
    onChange(next);
  };
  const show = (b: Bubble) => {
    if (off) return;
    set({ ...current, [b.agentSlug]: b });
    const t = setTimeout(() => {
      timers.delete(t);
      if (off || current[b.agentSlug]?.id !== b.id) return;
      const { [b.agentSlug]: _gone, ...rest } = current;
      set(rest);
    }, ttlMs);
    timers.add(t);
  };
  const check = async () => {
    if (off) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const channels: ChatChannelView[] = await ds.listChatChannels(workspaceId);
      for (const c of channels) {
        if (off) return;
        if (!c.lastMessageAt) continue;
        const last = new Date(c.lastMessageAt).getTime();
        const prev = seen.get(c.channel.key);
        seen.set(c.channel.key, last);
        if (!primed || (prev !== undefined && last <= prev)) continue;
        const page = await ds.listChatMessages(workspaceId, c.channel.key, { limit: 6 });
        const fresh = page.messages.filter(
          (m) => m.author.type === 'agent' && new Date(m.createdAt).getTime() > (prev ?? 0),
        );
        const m = fresh[fresh.length - 1];
        if (m && m.author.type === 'agent')
          show({ id: m.id, text: m.text, kind: m.kind, agentSlug: m.author.agentSlug, at: Date.now() });
      }
      primed = true;
    } catch {
      /* i fumetti sono un di più: se la chat non risponde non si mostra nulla */
    } finally {
      running = false;
      if (again && !off) {
        again = false;
        void check();
      }
    }
  };
  void check();
  const unsub = ds.subscribe(workspaceId, 'chat', () => void check());
  return () => {
    if (off) return;
    off = true;
    unsub();
    for (const t of timers) clearTimeout(t);
    timers.clear();
    if (Object.keys(current).length > 0) set({});
  };
}

/** Fumetti della Caverna (vedi `trackChatBubbles`), ripuliti quando cambia il workspace o si smonta. */
export function useChatBubbles(workspaceId: Id | null, ttlMs = BUBBLE_MS): Record<string, Bubble> {
  const ds = useDataSource();
  const [bubbles, setBubbles] = useState<Record<string, Bubble>>({});
  useEffect(() => {
    if (!workspaceId) return;
    return trackChatBubbles(ds, workspaceId, setBubbles, ttlMs);
  }, [ds, workspaceId, ttlMs]);
  return bubbles;
}

export { agentOf };
