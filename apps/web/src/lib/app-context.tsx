'use client';

import type { MemberRole, Workspace } from '@hq/core/browser';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDataSource } from '@/data/provider';
import { cacheOf } from '@/data/query-cache';
import type {
  Id,
  PendingInvite,
  Session,
  SignInResult,
  SuspendedAgency,
  WorkspaceMembership,
} from '@/data/types';
import { unsubscribeThisDevice } from '@/lib/push';

interface AppState {
  ready: boolean;
  /** Messaggio se sessione o iscrizioni non si caricano (non è un logout). */
  loadError: string | null;
  retry: () => void;
  session: Session | null;
  memberships: WorkspaceMembership[];
  /** Agenzie mie sospese dal gestore della piattaforma, con il motivo (non sono in `memberships`). */
  suspended: SuspendedAgency[];
  /** Inviti in attesa per la mia email: non si entra in un'agenzia finché non si accetta (decisione 311). */
  invites: PendingInvite[];
  acceptInvite: (inviteId: Id) => Promise<void>;
  declineInvite: (inviteId: Id) => Promise<void>;
  /** Come si entra: `demo` (persone finte) o `supabase` (Google e link via email). */
  authMode: 'demo' | 'supabase';
  workspaceId: Id | null;
  workspace: Workspace | null;
  role: MemberRole | null;
  /** Cliente selezionato in Caverna (filtra e oscura gli agenti spenti). */
  clientId: Id | null;
  setClientId: (id: Id | null) => void;
  selectWorkspace: (id: Id) => void;
  signIn: (input: { method: 'magic-link' | 'google'; email?: string }) => Promise<SignInResult>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);
export const useApp = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp fuori da AppProvider');
  return v;
};

const WS_KEY = 'hq.ws';
const clientKey = (ws: Id) => `hq.client.${ws}`;
const read = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v == null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, v);
  } catch {
    /* niente */
  }
};

export function AppProvider({ children }: { children: ReactNode }) {
  const ds = useDataSource();
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [memberships, setMemberships] = useState<WorkspaceMembership[]>([]);
  const [suspended, setSuspended] = useState<SuspendedAgency[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [workspaceId, setWorkspaceId] = useState<Id | null>(null);
  const [clientId, setClientIdState] = useState<Id | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reader = useRef<Id | null>(null);

  const load = useCallback(
    async (s: Session | null) => {
      // cambia la persona (o esce): niente di ciò che ha letto quella di prima resta in memoria
      if (reader.current !== (s?.userId ?? null)) cacheOf(ds).clear();
      reader.current = s?.userId ?? null;
      setSession(s);
      if (!s) {
        setMemberships([]);
        setSuspended([]);
        setInvites([]);
        setWorkspaceId(null);
        return;
      }
      const [ms, sus, inv] = await Promise.all([
        ds.listMemberships(),
        ds.listSuspendedAgencies().catch(() => [] as SuspendedAgency[]),
        ds.listMyInvites().catch(() => [] as PendingInvite[]),
      ]);
      setMemberships(ms);
      setSuspended(sus);
      setInvites(inv);
      const saved = read(WS_KEY);
      const ws =
        ms.find((m) => m.workspace.id === saved)?.workspace.id ??
        (ms.length === 1 ? (ms[0]?.workspace.id ?? null) : null);
      setWorkspaceId(ws);
      setClientIdState(ws ? read(clientKey(ws)) : null);
    },
    [ds],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` rilancia il caricamento dopo "Riprova"
  useEffect(() => {
    let off = false;
    setLoadError(null);
    ds.getSession()
      .then((s) => load(s))
      .catch((e) => {
        if (!off) setLoadError(e instanceof Error ? e.message : 'Non riesco a caricare i dati dell’account.');
      })
      .finally(() => {
        if (!off) setReady(true);
      });
    return () => {
      off = true;
    };
  }, [ds, load, attempt]);

  const value = useMemo<AppState>(() => {
    const m = memberships.find((x) => x.workspace.id === workspaceId);
    return {
      ready,
      loadError,
      retry: () => setAttempt((n) => n + 1),
      session,
      memberships,
      suspended,
      invites,
      acceptInvite: async (inviteId) => {
        await ds.acceptInvite(inviteId);
        // la nuova agenzia compare tra le mie: ricarico elenco e inviti (non si entra da sola nel workspace)
        await load(session);
      },
      declineInvite: async (inviteId) => {
        await ds.declineInvite(inviteId);
        await load(session);
      },
      authMode: ds.authMode,
      workspaceId,
      workspace: m?.workspace ?? null,
      role: m?.role ?? null,
      clientId,
      setClientId: (id) => {
        setClientIdState(id);
        if (workspaceId) write(clientKey(workspaceId), id);
      },
      selectWorkspace: (id) => {
        setWorkspaceId(id);
        write(WS_KEY, id);
        setClientIdState(read(clientKey(id)));
      },
      signIn: async (input) => {
        const r = await ds.signIn(input);
        if (r.kind === 'session') await load(r.session);
        return r;
      },
      signOut: async () => {
        // il telefono smette di ricevere avvisi di questa persona (prima di perdere la sessione)
        await unsubscribeThisDevice();
        await ds.signOut();
        write(WS_KEY, null);
        await load(null);
      },
    };
  }, [ready, loadError, session, memberships, suspended, invites, workspaceId, clientId, ds, load]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
