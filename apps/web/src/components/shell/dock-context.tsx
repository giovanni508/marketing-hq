'use client';

import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { useMediaQuery } from '@/lib/hooks';

const KEY = 'hq.chat.dock';

export type DockMode = 'messaggio' | 'ordine';
/** Cosa mostra la chat: i canali della squadra, o la conversazione che arriva da Claude Code. */
export type DockPlace = 'squadra' | 'claude-code';

interface Dock {
  /** La chat a destra è aperta (altrimenti resta una striscia). */
  open: boolean;
  setOpen: (v: boolean) => void;
  /** Sotto i 1280 px la chat aperta sta sopra alla scheda, non accanto. */
  wide: boolean;
  /** Si scrive alla squadra o si dà un ordine a Zeno. */
  mode: DockMode;
  setMode: (m: DockMode) => void;
  /** Apre la chat con «@Kai » già scritto. */
  mention: (token: string) => void;
  /** Apre la chat sull'ordine a Zeno. */
  order: () => void;
  place: DockPlace;
  setPlace: (p: DockPlace) => void;
  /** Apre la chat sul canale di Claude Code (sul telefono, la pagina Chat). */
  showClaudeCode: () => void;
  /** Quante volte lo si è chiesto: la pagina Chat, se è già aperta, passa a quel canale. */
  claudeAsked: number;
  seed: { token: string; n: number } | null;
}

const Ctx = createContext<Dock | null>(null);

export function useDock(): Dock {
  const d = useContext(Ctx);
  if (!d) throw new Error('useDock fuori da DockProvider');
  return d;
}

function savedPref(): boolean | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'aperta' ? true : v === 'chiusa' ? false : null;
  } catch {
    return null;
  }
}

/** Stato della chat fissa a destra: aperta di suo sugli schermi larghi, e la scelta della persona si ricorda. */
export function DockProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const wide = useMediaQuery('(min-width: 1280px)');
  const phone = useMediaQuery('(max-width: 767px)');
  const [pref, setPref] = useState<boolean | null>(savedPref);
  // sugli schermi stretti la chat copre la scheda: si apre solo a richiesta e non si ricorda
  const [over, setOver] = useState(false);
  const [mode, setMode] = useState<DockMode>('messaggio');
  const [place, setPlace] = useState<DockPlace>('squadra');
  const [claudeAsked, setClaudeAsked] = useState(0);
  const [seed, setSeed] = useState<Dock['seed']>(null);
  const open = wide ? (pref ?? true) : over;

  const setOpen = useCallback(
    (v: boolean) => {
      if (!wide) return setOver(v);
      setPref(v);
      try {
        window.localStorage.setItem(KEY, v ? 'aperta' : 'chiusa');
      } catch {
        /* vale finché la pagina resta aperta */
      }
    },
    [wide],
  );
  const show = useCallback(
    (m: DockMode) => {
      setMode(m);
      setPlace('squadra');
      if (phone) router.push(m === 'ordine' ? '/caverna' : '/chat');
      else setOpen(true);
    },
    [phone, router, setOpen],
  );
  const mention = useCallback(
    (token: string) => {
      setSeed((s) => ({ token, n: (s?.n ?? 0) + 1 }));
      show('messaggio');
    },
    [show],
  );
  const order = useCallback(() => {
    show('ordine');
    // la casella compare con il pannello: il cursore ci va appena c'è
    setTimeout(() => document.getElementById('ordine')?.focus(), 60);
  }, [show]);

  const showClaudeCode = useCallback(() => {
    setPlace('claude-code');
    setClaudeAsked((n) => n + 1);
    if (phone) router.push('/chat?canale=claude-code');
    else setOpen(true);
  }, [phone, router, setOpen]);

  const value = useMemo<Dock>(
    () => ({
      open,
      setOpen,
      wide,
      mode,
      setMode,
      mention,
      order,
      seed,
      place,
      setPlace,
      showClaudeCode,
      claudeAsked,
    }),
    [open, setOpen, wide, mode, mention, order, seed, place, showClaudeCode, claudeAsked],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
