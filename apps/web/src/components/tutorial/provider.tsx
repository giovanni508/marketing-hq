'use client';

import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useApp } from '@/lib/app-context';
import { useEntrance } from '../ingresso/ingresso';
import { useToast } from '../toast';
import { Guide } from './guide';

const seenKey = (userId: string) => `hq.tutorial.${userId}`;
/** Quanto si guarda la Caverna, appena entrati, prima che Zeno cominci a parlare. */
const LOOK_MS = 900;

/** null fuori dall'app (per esempio nella scelta dell'agenzia): lì il tutorial non c'è. */
const Ctx = createContext<{ start: () => void } | null>(null);
export const useTutorial = () => useContext(Ctx);

/** Il tutorial parte da solo la prima volta che si entra nella Caverna; poi si riapre dal menu persona o da Ctrl K. */
export function TutorialProvider({ children }: { children: ReactNode }) {
  const { session, role } = useApp();
  const { inside } = useEntrance();
  const pathname = usePathname();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const me = session?.userId;
  const home = pathname === '/caverna';

  useEffect(() => {
    if (!inside || !home || !me || !role) return;
    try {
      if (window.localStorage.getItem(seenKey(me))) return;
    } catch {
      // se il browser non ricorda niente partirebbe ogni volta: meglio mai
      return;
    }
    const t = setTimeout(() => setOpen(true), LOOK_MS);
    return () => clearTimeout(t);
  }, [inside, home, me, role]);

  const start = useCallback(() => {
    if (!home) router.push('/caverna');
    setOpen(true);
  }, [home, router]);
  const close = (finished: boolean) => {
    setOpen(false);
    try {
      if (me) window.localStorage.setItem(seenKey(me), '1');
    } catch {
      /* niente */
    }
    if (!finished) toast('Il tutorial lo ritrovi nel menu con la tua iniziale, in alto a destra.');
  };

  const value = useMemo(() => ({ start }), [start]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {open && role ? <Guide role={role} onClose={close} /> : null}
    </Ctx.Provider>
  );
}
