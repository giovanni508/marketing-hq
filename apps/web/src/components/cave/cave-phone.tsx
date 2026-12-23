'use client';

import { AgentAvatar, cn, Meter, Sheet, StatusLight } from '@hq/ui';
import { CaretDown, CaretRight } from '@phosphor-icons/react';
import { type ReactNode, useId, useState } from 'react';
import type { Bubble } from '@/components/chat/use-chat';
import type { AgentStation, CaveSnapshot } from '@/data/types';
import { OrderAnswer, OrderBox } from '../chat/order-box';
import { useOrder } from '../chat/use-order';
import { ClaudeNotice } from '../claude-notice';
import { useDock } from '../shell/dock-context';
import { ApprovalsLink, onlyQueued, StationCard, stateLabel, WallStrip } from './hud';
import { buildSlots } from './layout';
import { useStage } from './stage';

type GroupKey = 'lavoro' | 'attesa' | 'pronti' | 'spenti' | 'arrivo';

const GROUPS: { key: GroupKey; label: string; open: boolean }[] = [
  { key: 'lavoro', label: 'Al lavoro', open: true },
  { key: 'attesa', label: 'Aspettano te', open: true },
  { key: 'pronti', label: 'Pronti', open: true },
  { key: 'spenti', label: 'Spenti per il cliente', open: false },
  { key: 'arrivo', label: 'In arrivo', open: false },
];

/**
 * Il gruppo si decide dallo stato "vero" dell'agente (`base`), non da quello mostrato:
 * un fumetto della chat fa parlare l'eroe, ma non lo sposta di gruppo.
 */
function groupOf(s: AgentStation, off: boolean, soon: boolean): GroupKey {
  if (!s.available || soon) return 'arrivo';
  if (off) return 'spenti';
  if (s.state === 'error' || s.pendingApprovals > 0) return 'attesa';
  if (s.state === 'working' || s.queued) return 'lavoro';
  if (s.state === 'waiting') return 'attesa';
  return 'pronti';
}

/** Telefono: prima ciò che serve per agire (cosa aspetta te, l'ordine a Zeno), poi gli agenti divisi per stato. */
export function CavePhone({ snap }: { snap: CaveSnapshot }) {
  const { stations: live, bubbles, selected, select } = useStage();
  const dock = useDock();
  const order = useOrder();
  const base = snap.stations;
  const offForClient = snap.offForClient;
  const soonSlugs = new Set(
    buildSlots(base)
      .filter((x) => x.tier === 'soon')
      .map((x) => x.slug),
  );
  const sel = live.find((s) => s.entry.slug === selected) ?? null;
  const isOff = (s: AgentStation) =>
    !s.available || soonSlugs.has(s.entry.slug) || offForClient.includes(s.entry.slug);
  const buckets = new Map<GroupKey, AgentStation[]>();
  for (const b of base) {
    const k = groupOf(b, offForClient.includes(b.entry.slug), soonSlugs.has(b.entry.slug));
    const l = live.find((x) => x.entry.slug === b.entry.slug) ?? b;
    buckets.set(k, [...(buckets.get(k) ?? []), l]);
  }
  return (
    <div className="flex flex-col gap-4 px-4 sm:px-6">
      <h1 className="sr-only">La Caverna</h1>
      <ClaudeNotice />
      <section
        aria-label="Da fare"
        data-guida="ordine"
        className="panel flex scroll-mt-20 flex-col gap-2.5 p-2.5"
      >
        <ApprovalsLink mine={snap.approvalsForMe} total={snap.approvalsTotal} />
        <OrderBox order={order} />
        <OrderAnswer order={order} />
        <p className="px-1 text-[13px] leading-snug text-text-dim">
          Obiettivo di oggi: <span className="text-text">{snap.dailyGoal}</span>
        </p>
      </section>
      <WallStrip wall={snap.wall} />
      <section aria-label="Agenti" data-guida="agenti" className="flex scroll-mt-20 flex-col gap-2.5">
        {GROUPS.map((g) => {
          const list = buckets.get(g.key) ?? [];
          if (list.length === 0) return null;
          return (
            <Group key={g.key} label={g.label} count={list.length} defaultOpen={g.open}>
              {list.map((s) => (
                <AgentRow
                  key={s.entry.slug}
                  s={s}
                  off={isOff(s)}
                  offClient={offForClient.includes(s.entry.slug)}
                  soon={soonSlugs.has(s.entry.slug)}
                  bubble={bubbles[s.entry.slug]}
                  onOpen={() => select(s.entry.slug)}
                />
              ))}
            </Group>
          );
        })}
      </section>

      <Sheet
        open={sel != null}
        onOpenChange={(v) => {
          if (!v) select(null);
        }}
        title={sel ? `Postazione di ${sel.entry.hero.name}` : 'Postazione'}
        side="bottom"
      >
        {sel ? (
          <StationCard
            flat
            s={sel}
            off={isOff(sel)}
            onWrite={() => {
              select(null);
              dock.mention(`@${sel.entry.hero.name} `);
            }}
          />
        ) : null}
      </Sheet>
    </div>
  );
}

function Group({
  label,
  count,
  defaultOpen,
  children,
}: {
  label: string;
  count: number;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 items-center gap-2 rounded-ctl px-1 text-left text-sm font-semibold text-text-dim hover:text-text"
      >
        <CaretDown
          size={14}
          aria-hidden
          className={cn('transition-transform motion-reduce:transition-none', !open && '-rotate-90')}
        />
        {label}
        <span className="num text-xs font-medium text-text-faint">{count}</span>
      </button>
      {open ? (
        <ul id={id} className="flex flex-col gap-2">
          {children}
        </ul>
      ) : null}
    </div>
  );
}

function AgentRow({
  s,
  off,
  offClient,
  soon,
  bubble,
  onOpen,
}: {
  soon: boolean;
  s: AgentStation;
  off: boolean;
  offClient: boolean;
  bubble: Bubble | undefined;
  onOpen: () => void;
}) {
  const e = s.entry;
  const doing =
    !s.available || soon
      ? 'Arriverà nelle prossime fasi'
      : offClient
        ? 'Spento per questo cliente'
        : bubble
          ? `«${bubble.text}»`
          : s.queued
            ? (s.message ?? 'Lancio in coda: aspetta un computer libero')
            : (s.message ?? stateLabel(s));
  const light =
    s.state === 'error'
      ? 'red'
      : s.state === 'idle' || onlyQueued(s)
        ? 'grey'
        : s.state === 'waiting'
          ? 'yellow'
          : 'green';
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${e.name}, ${e.role}: ${doing}. Apri i dettagli`}
        className={cn(
          'panel flex min-h-16 w-full items-center gap-3 p-2.5 text-left transition-[scale] active:scale-[0.985]',
          off && 'opacity-70',
        )}
      >
        <AgentAvatar name={e.name} color={e.color} size={44} dim={off} live={s.state === 'working' && !off} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-display text-[15px] leading-tight text-text">{e.name}</span>
            {s.available && !soon && !offClient ? <StatusLight light={light} size={8} /> : null}
          </span>
          <span className="block truncate text-xs text-text-dim">{e.role}</span>
          <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-text">{doing}</span>
          {s.state === 'working' && s.progress != null && !off ? (
            <Meter
              value={s.progress}
              max={1}
              color={e.color}
              label={`Avanzamento di ${e.name}`}
              className="mt-1.5 h-1.5"
            />
          ) : null}
        </span>
        {s.pendingApprovals > 0 ? (
          <span className="num grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-signal px-1.5 text-xs font-bold text-signal-ink">
            {s.pendingApprovals}
            <span className="sr-only"> da approvare</span>
          </span>
        ) : null}
        <CaretRight size={16} aria-hidden className="shrink-0 text-text-faint" />
      </button>
    </li>
  );
}
