'use client';

import { AgentAvatar, Balloon, cn, Meter, StatusLight } from '@hq/ui';
import type { Bubble } from '@/components/chat/use-chat';
import type { AgentStation } from '@/data/types';
import { STATE_LABEL } from './hud';
import { buildSlots, project2d, type Slot } from './layout';
import { PlayLine } from './play/bubble';
import { PlayAvatar } from './play/flat';
import { usePlay } from './play/play-store';

interface Props {
  stations: AgentStation[];
  offForClient: string[];
  selected: string | null;
  onSelect: (slug: string | null) => void;
  /** Fumetti della chat: l'ultimo messaggio scritto da un eroe, per qualche secondo (per slug dell'agente). */
  bubbles?: Record<string, Bubble>;
}

/**
 * La Caverna senza 3D: dispositivi lenti, movimento ridotto, WebGL assente. Dietro resta il fermo immagine della stanza
 * (`stage.tsx`); qui gli eroi stanno in cerchio nello spazio libero.
 */
export function Cave2D({ stations, offForClient, selected, onSelect, bubbles }: Props) {
  const slots = buildSlots(stations);
  return (
    <ul className="absolute inset-0 isolate" aria-label="Eroi della squadra">
      {slots.map((slot) => {
        const s = stations.find((x) => x.entry.slug === slot.slug);
        if (!s) return null;
        const p = project2d(slot.angle);
        return (
          <li
            key={slot.slug}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: p.left, top: p.top, zIndex: Math.round(p.depth * 10 + 10) }}
          >
            <Hero
              s={s}
              slot={slot}
              off={!s.available || offForClient.includes(s.entry.slug)}
              offClient={offForClient.includes(s.entry.slug)}
              active={selected === slot.slug}
              onSelect={onSelect}
              bubble={bubbles?.[slot.slug]}
            />
          </li>
        );
      })}
    </ul>
  );
}

function Hero({
  s,
  slot,
  off,
  offClient,
  active,
  onSelect,
  bubble,
}: {
  s: AgentStation;
  slot: Slot;
  off: boolean;
  offClient: boolean;
  active: boolean;
  onSelect: (slug: string | null) => void;
  bubble?: Bubble | undefined;
}) {
  const e = s.entry;
  const status = !s.available
    ? 'in arrivo'
    : offClient
      ? 'spento per il cliente'
      : STATE_LABEL[s.state].toLowerCase();
  const says = bubble && !off ? bubble : null;
  const play = usePlay(e.slug);
  // in alto l'eroe sta vicino al bordo: il fumetto si apre sotto per non uscire dalla scena
  const below = Number.parseFloat(project2d(slot.angle).top) < 40;
  return (
    <button
      type="button"
      onClick={() => onSelect(active ? null : e.slug)}
      aria-pressed={active}
      aria-label={`${e.name}, ${e.role}: ${status}`}
      className={cn(
        'pointer-events-auto group relative flex w-[92px] flex-col items-center gap-1.5 rounded-card p-1.5 text-center transition-[translate,background-color,opacity] duration-200 ease-out-quart hover:-translate-y-0.5 hover:bg-surface-2/70',
        active && 'bg-surface-2/85',
        off && 'opacity-55',
      )}
    >
      <span className="relative">
        <PlayAvatar play={off ? null : play}>
          <AgentAvatar
            name={e.name}
            color={e.color}
            size={54}
            dim={off}
            live={s.state === 'working' && !off}
          />
        </PlayAvatar>
        {s.pendingApprovals > 0 ? (
          <span className="num absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-signal px-1 text-[11px] font-bold text-signal-ink">
            {s.pendingApprovals}
          </span>
        ) : null}
      </span>
      <span className="flex max-w-full items-center gap-1.5 text-[12.5px] font-semibold leading-none text-text [text-shadow:0_1px_8px_var(--color-cave)]">
        {!off && s.state !== 'idle' ? (
          <StatusLight
            light={s.state === 'error' ? 'red' : s.state === 'waiting' ? 'yellow' : 'green'}
            size={7}
          />
        ) : null}
        <span className="truncate">{e.hero.name}</span>
      </span>
      {s.state === 'working' && s.progress != null && !off ? (
        <Meter
          value={s.progress}
          max={1}
          color={e.color}
          label={`Avanzamento di ${e.name}`}
          className="h-1 w-14"
        />
      ) : null}
      {says ? (
        <span
          className={cn(
            'pointer-events-none absolute left-1/2 z-30 w-52 -translate-x-1/2',
            below ? 'top-full mt-1.5' : 'bottom-full mb-1.5',
          )}
        >
          <Balloon
            className="px-3 py-2 text-left text-xs leading-snug motion-safe:animate-rise"
            accent={says.kind === 'alert' ? 'var(--color-bad)' : e.color}
            tail={false}
          >
            <span data-testid="cave-bubble" role="status">
              <span className="block font-semibold text-text-dim">{e.hero.name}</span>
              <span className="line-clamp-3 block break-words [overflow-wrap:anywhere]">{says.text}</span>
            </span>
          </Balloon>
        </span>
      ) : play?.line && !off ? (
        <span
          className={cn(
            'pointer-events-none absolute left-1/2 z-30 w-52 -translate-x-1/2 text-left',
            below ? 'top-full mt-1.5' : 'bottom-full mb-1.5',
          )}
        >
          <PlayLine key={play.id} line={play.line} color={e.color} name={e.hero.name} />
        </span>
      ) : null}
    </button>
  );
}
