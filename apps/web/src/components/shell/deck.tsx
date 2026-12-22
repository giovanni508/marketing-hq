'use client';

import { cn } from '@hq/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStage } from '../cave/stage';
import { sceneOf, sectionOf } from '../cave/stage-geometry';
import { NAV } from '../nav';
import { behind, type Passage, pageOf, parseStack, passageOf, type Sheet, slabOf, visit } from './deck-stack';
import { Passing } from './passing';

const KEY = 'hq.schede';

/** Dove si era arrivati a leggere in ogni pagina: tornando a una scheda la si ritrova com'era. */
const scrolls = new Map<string, number>();

interface Nav {
  path: string;
  stack: Sheet[];
  passage: Passage;
}

function saved(): Sheet[] {
  try {
    return parseStack(window.sessionStorage.getItem(KEY));
  } catch {
    return [];
  }
}

/** Le schede aperte e come è arrivata la schermata che si sta guardando. */
function useNav(pathname: string): Nav {
  const page = pageOf(pathname);
  const [nav, setNav] = useState<Nav>(() => ({
    path: page,
    stack: visit(saved(), pathname),
    passage: 'entra',
  }));
  // si decide mentre si disegna la schermata nuova: contenuto e animazione partono nello stesso fotogramma
  let now = nav;
  if (nav.path !== page) {
    now = {
      path: page,
      stack: visit(nav.stack, pathname),
      passage: passageOf(nav.path, page, nav.stack),
    };
    setNav(now);
  }
  useEffect(() => {
    // l'indirizzo completo (con i parametri) c'è solo a schermata aperta
    const href = `${pathname}${window.location.search}`;
    setNav((n) => {
      const stack = visit(n.stack, href);
      return n.stack[0]?.href === stack[0]?.href ? n : { ...n, stack };
    });
  }, [pathname]);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify(nav.stack));
    } catch {
      /* le schede valgono finché la pagina resta aperta */
    }
  }, [nav.stack]);
  return now;
}

/**
 * Il centro dello schermo. Ogni schermata è una lastra che galleggia davanti alla Caverna; le ultime due visitate
 * spuntano dietro e si riportano avanti con un clic. Nella Caverna non c'è nessuna lastra: si vede la stanza.
 */
export function Deck({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const nav = useNav(pathname);
  const { view } = sceneOf(pathname);
  const { freeArea } = useStage();
  const others = view === 'aperta' ? [] : behind(nav.stack, sectionOf(pathname));
  const slab = slabOf(pathname);

  // il fuoco era su un collegamento della schermata di prima, che non c'è più: riparte dall'inizio di quella nuova
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta il cambio di schermata
  useEffect(() => {
    if (document.activeElement === document.body)
      document.getElementById('contenuto')?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <main
      id="contenuto"
      tabIndex={-1}
      data-view={view}
      className={cn(
        'relative min-w-0 outline-none max-md:min-h-dvh max-md:pb-[calc(var(--nav-h)+1.5rem)] max-md:pt-[calc(var(--chrome-top)+0.75rem)] md:h-full md:min-h-0',
        view !== 'coperta' && 'md:pointer-events-none',
      )}
    >
      {view === 'agente' ? (
        // la parte sinistra resta alla scena: la camera si centra qui, sull'eroe
        <div
          ref={freeArea}
          aria-hidden
          className="absolute inset-y-0 left-0 right-[var(--agente-w)] max-md:hidden"
        />
      ) : null}
      <Passing
        id={slab}
        passage={nav.passage}
        className={cn(
          'md:absolute md:inset-y-0 md:right-0 md:flex md:flex-col',
          view === 'agente' ? 'md:w-[var(--agente-w)]' : 'md:left-0',
        )}
        before={others.length > 0 ? <Behind sheets={others} /> : null}
      >
        <div
          key={slab}
          data-lastra=""
          data-passaggio={nav.passage}
          className={cn(
            'min-w-0 md:relative md:min-h-0 md:flex-1',
            view === 'aperta' ? 'md:pointer-events-none' : 'md:pointer-events-auto md:lastra',
          )}
        >
          <Page
            key={pageOf(pathname)}
            pathname={pageOf(pathname)}
            open={view === 'aperta'}
            passage={nav.passage}
          >
            {children}
          </Page>
        </div>
      </Passing>
    </main>
  );
}

/** Il contenuto di una scheda: scorre dentro alla lastra (sul telefono scorre la pagina) e si ricorda dov'era. */
function Page({
  pathname,
  open,
  passage,
  children,
}: {
  pathname: string;
  open: boolean;
  passage: Passage;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // un indirizzo con #ancora o con un parametro porta a un punto preciso: decide la pagina
    if (!window.location.hash && !window.location.search) el.scrollTop = scrolls.get(pathname) ?? 0;
    const save = () => scrolls.set(pathname, el.scrollTop);
    el.addEventListener('scroll', save, { passive: true });
    return () => el.removeEventListener('scroll', save);
  }, [pathname]);
  // la lastra che arriva si muove tutta intera; se resta la stessa si muove solo quello che c'è scritto sopra
  const step = passage === 'dentro' || passage === 'fuori' ? passage : undefined;
  if (open)
    return (
      <div data-pagina={step} className="md:h-full">
        {children}
      </div>
    );
  return (
    <div
      ref={ref}
      data-scheda=""
      // la barra di scorrimento ha il suo posto da tutte e due le parti: i margini restano uguali
      className="@container md:h-full md:overflow-y-auto md:overscroll-contain md:rounded-[27px] md:[scrollbar-gutter:stable_both-edges] md:[scrollbar-width:thin] md:has-[[data-piena]]:overflow-hidden md:has-[[data-piena]]:[scrollbar-gutter:auto]"
    >
      <div
        data-pagina={step}
        // `data-piena`: la pagina occupa giusto l'altezza della lastra e le sue parti scorrono ognuna per conto suo
        className="mx-auto w-full max-w-[1320px] px-4 sm:px-6 md:px-[18px] md:pb-12 md:pt-7 md:has-[[data-piena]]:h-full md:has-[[data-piena]]:max-w-none md:has-[[data-piena]]:px-7 md:has-[[data-piena]]:pb-6 @5xl:px-6"
      >
        {children}
      </div>
    </div>
  );
}

/** Le schede dietro a quella attiva: ne spunta il bordo in alto, con icona e nome. */
function Behind({ sheets }: { sheets: Sheet[] }) {
  // la più vecchia sta più in fondo: si disegna per prima, più stretta
  const rows = [...sheets].reverse();
  return (
    <nav
      aria-label="Schede aperte"
      className="pointer-events-auto hidden shrink-0 flex-col [@media(min-height:700px)]:md:flex"
    >
      {rows.map((s, i) => {
        const depth = rows.length - i;
        const item = NAV.find((n) => sectionOf(n.href) === s.section);
        if (!item) return null;
        const Icon = item.icon;
        return (
          <Link
            key={s.section}
            href={s.href}
            aria-label={`Torna a ${item.label}`}
            className="scheda-dietro relative flex h-[27px] items-center justify-center gap-2 text-xs font-medium"
            style={{ marginInline: depth * 18, ['--depth' as string]: depth }}
          >
            <Icon size={14} aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
