'use client';

import { AgentAvatar, Button, cn, FreeDialog } from '@hq/ui';
import { CaretRight, CheckCircle, Circle, X } from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { agentOf } from '@/lib/chat';
import { useMediaQuery, useReducedMotion } from '@/lib/hooks';
import { startPlay } from '../cave/play/play-store';
import { useDock } from '../shell/dock-context';
import { useServices } from '../shell/services';
import {
  type Box,
  type FirstId,
  type FirstMove,
  firstMoves,
  type GuideRole,
  guideSteps,
  litBox,
  type Mark,
  placeCard,
  type Size,
} from './steps';
import './tutorial.css';

const ZENO = 'nick-fury';
const PAGE: Record<Exclude<FirstId, 'ordine'>, string> = {
  claude: '/collega-claude',
  cliente: '/clienti/nuovo',
  approva: '/approvazioni',
  officina: '/officina',
  clienti: '/clienti',
};

/** Il tutorial aperto: Zeno porta in giro per lo schermo, un passo alla volta. */
export function Guide({ role, onClose }: { role: GuideRole; onClose: (finished: boolean) => void }) {
  const phone = useMediaQuery('(max-width: 767px)');
  const reduced = useReducedMotion();
  const router = useRouter();
  const dock = useDock();
  const zeno = agentOf(ZENO);
  const steps = guideSteps({ role, phone });
  const [at, setAt] = useState(0);
  const step = steps[Math.min(at, steps.length - 1)] as (typeof steps)[number];
  const last = at >= steps.length - 1;
  const moves = useFirstMoves(role);
  const ready = last && moves.every((m) => m.done === true);

  const screen = useScreen();
  const lit = useLit(step.mark, screen, phone);
  const [card, setCard] = useState<Size | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  // la scheda cambia altezza con il testo: si rimisura prima di disegnarla
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta il cambio di passo
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () =>
      setCard((c) =>
        c?.w === el.offsetWidth && c.h === el.offsetHeight ? c : { w: el.offsetWidth, h: el.offsetHeight },
      );
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [step.id]);
  const spot = card ? placeCard(lit, card, screen) : null;
  // il primo posto lo prende subito; da lì in poi ci scivola
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (spot && !settled) {
      const t = setTimeout(() => setSettled(true), 60);
      return () => clearTimeout(t);
    }
  }, [spot, settled]);

  // chi parla si fa riconoscere: nella stanza Zeno saluta
  useEffect(() => {
    if (!reduced) startPlay({ slug: ZENO, move: 'saluto', prank: null, line: null });
  }, [reduced]);
  // cambiando passo il pulsante può essere un altro: il fuoco resta su quello che va avanti
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta il cambio di passo
  useEffect(() => {
    next.current?.focus({ preventScroll: true });
  }, [at]);

  const go = (n: number) => setAt(Math.min(Math.max(n, 0), steps.length - 1));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
    else return;
    e.preventDefault();
  };
  const take = (id: FirstId) => {
    onClose(true);
    if (id === 'ordine') dock.order();
    else router.push(PAGE[id]);
  };

  return (
    <FreeDialog
      open
      onClose={() => onClose(last)}
      title={`Tutorial, passo ${at + 1} di ${steps.length}`}
      ref={box}
      focusOn={next}
      onKeyDown={onKey}
      className="tutorial-scheda left-0 top-0 w-[min(384px,calc(100vw-24px))]"
      data-posata={settled ? '' : undefined}
      style={{
        translate: spot ? `${spot.x}px ${spot.y}px` : undefined,
        visibility: spot ? undefined : 'hidden',
      }}
      behind={
        <div
          className="faro"
          data-spento={lit ? undefined : ''}
          style={
            lit
              ? { left: lit.x, top: lit.y, width: lit.w, height: lit.h }
              : { left: screen.w / 2, top: screen.h / 2, width: 0, height: 0 }
          }
        />
      }
    >
      <div className="flex max-h-[calc(100dvh-24px)] flex-col gap-4 overflow-y-auto rounded-lastra border border-line-strong bg-surface-1 p-5 shadow-float">
        <div className="flex items-center gap-3">
          <AgentAvatar name={zeno?.name ?? 'Zeno'} color={zeno?.color ?? 'var(--color-info)'} size={44} />
          <p className="min-w-0 flex-1 leading-tight">
            <span className="block text-sm font-semibold">Zeno</span>
            <span className="block text-xs text-text-dim">Ti fa vedere come si lavora</span>
          </p>
          <button
            type="button"
            onClick={() => onClose(last)}
            aria-label="Chiudi il tutorial"
            className="-mr-1.5 grid h-10 w-10 shrink-0 place-items-center self-start rounded-ctl text-text-faint transition-colors hover:bg-surface-3/60 hover:text-text max-md:h-11 max-md:w-11"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div aria-live="polite">
          <h2 className="font-display text-xl leading-tight">
            {ready ? 'Qui è già tutto pronto' : step.title}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-text-dim">{step.text}</p>
        </div>
        {last ? <Moves list={moves} onTake={take} /> : null}
        <div className="flex items-center gap-2">
          <p className="num mr-auto text-xs text-text-faint">
            {at + 1} di {steps.length}
          </p>
          <Button
            variant="ghost"
            className="max-md:h-11"
            onClick={() => (at === 0 ? onClose(false) : go(at - 1))}
          >
            {at === 0 ? 'Salta' : 'Indietro'}
          </Button>
          <Button
            ref={next}
            variant="primary"
            className="max-md:h-11"
            onClick={() => (last ? onClose(true) : go(at + 1))}
          >
            {at === 0 ? 'Fammi vedere' : last ? 'Ho capito' : 'Avanti'}
          </Button>
        </div>
      </div>
    </FreeDialog>
  );
}

function Moves({ list, onTake }: { list: FirstMove[]; onTake: (id: FirstId) => void }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {list.map((m) => (
        <li key={m.id}>
          <button
            type="button"
            onClick={() => onTake(m.id)}
            className="flex min-h-11 w-full items-center gap-3 rounded-ctl border border-line px-3 text-left text-sm transition-colors hover:border-line-strong hover:bg-surface-3/50"
          >
            {m.done ? (
              <CheckCircle size={20} weight="fill" aria-hidden className="shrink-0 text-live" />
            ) : (
              <Circle
                size={20}
                aria-hidden
                className={cn('shrink-0', m.done === false ? 'text-signal' : 'text-text-faint')}
              />
            )}
            <span className={cn('min-w-0 flex-1', m.done ? 'text-text-dim' : 'font-semibold')}>
              {m.label}
            </span>
            {m.done ? (
              <span className="shrink-0 text-xs text-text-dim">Fatto</span>
            ) : (
              <CaretRight size={14} weight="bold" aria-hidden className="shrink-0 text-text-faint" />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Cosa c'è già e cosa manca, dai dati veri dell'agenzia. */
function useFirstMoves(role: GuideRole): FirstMove[] {
  const { workspaceId } = useApp();
  // chi guarda soltanto non ha niente da spuntare: non si chiede niente
  const ws = role === 'viewer' ? null : workspaceId;
  const { claude, loading } = useServices();
  const clients = useQuery(ws, ['clients'], (d) => (ws ? d.listClients(ws) : Promise.resolve([])), [ws]);
  const runs = useQuery(ws, ['runs'], (d) => (ws ? d.listRuns(ws) : Promise.resolve([])), [ws]);
  const drafts = useQuery(ws, ['drafts'], (d) => (ws ? d.listDrafts(ws) : Promise.resolve([])), [ws]);
  return firstMoves({
    role,
    claude: loading ? null : claude.light === 'green' || claude.light === 'yellow',
    clients: clients.data?.length ?? null,
    runs: runs.data?.length ?? null,
    decided: drafts.data?.filter((d) => d.draft.status !== 'pending').length ?? null,
  });
}

function useScreen(): Size {
  const [size, setSize] = useState<Size>(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

const visible = (mark: Mark): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>(`[data-guida="${mark}"]`)].find((e) => e.offsetWidth > 0) ??
  null;

/** Quanto si aspetta un elemento che non c'è ancora prima di parlarne senza illuminarlo. */
const FIND_MS = 1200;

/** Il riquadro dell'elemento di cui si parla. Lo segue se si sposta, e lo porta in vista se è più in basso. */
function useLit(mark: Mark | undefined, screen: Size, phone: boolean): Box | null {
  const [lit, setLit] = useState<Box | null>(null);
  useLayoutEffect(() => {
    if (!mark) {
      setLit(null);
      return;
    }
    const from = performance.now();
    let shown = false;
    const look = () => {
      const el = visible(mark);
      if (!el) {
        if (performance.now() - from > FIND_MS) setLit(null);
        return;
      }
      if (!shown) {
        shown = true;
        const r = el.getBoundingClientRect();
        if (r.top < 0 || r.top > screen.h * 0.5) el.scrollIntoView({ block: 'start' });
      }
      const r = el.getBoundingClientRect();
      const b = litBox({ x: r.x, y: r.y, w: r.width, h: r.height }, screen, phone);
      setLit((o) => (o && o.x === b.x && o.y === b.y && o.w === b.w && o.h === b.h ? o : b));
    };
    look();
    const t = setInterval(look, 150);
    return () => clearInterval(t);
  }, [mark, screen, phone]);
  return lit;
}
