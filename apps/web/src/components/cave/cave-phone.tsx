'use client';

import { AgentAvatar, cn, Meter, Sheet, StatusLight } from '@hq/ui';
import { CaretDown, CaretRight, Mountains } from '@phosphor-icons/react';
import { type ReactNode, useId, useState } from 'react';
import type { Bubble } from '@/components/chat/use-chat';
import type { AgentStation } from '@/data/types';
import { Cave2D } from './cave-2d';
import { STATE_LABEL, StationCard } from './hud';
import { buildSlots } from './layout';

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
  if (s.state === 'error' || s.state === 'waiting' || s.pendingApprovals > 0) return 'attesa';
  if (s.state === 'working' || s.queued) return 'lavoro';
  return 'pronti';
}

interface Props {
  /** Stazioni com'erano nello snapshot (per il gruppo). */
  base: AgentStation[];
  /** Stazioni con i fumetti della chat (per il testo). */
  live: AgentStation[];
  offForClient: string[];
  approvals: number;
  bubbles: Record<string, Bubble>;
  selected: string | null;
  onSelect: (slug: string | null) => void;
}

/** Telefono: gli agenti come righe compatte, raggruppate per stato; la scena a parte, dietro un pulsante. */
export function CavePhone({ base, live, offForClient, approvals, bubbles, selected, onSelect }: Props) {
  const [scene, setScene] = useState(false);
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
    <div className="flex flex-col gap-3">
      <section aria-label="Agenti" className="flex flex-col gap-2.5">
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
                  onOpen={() => onSelect(s.entry.slug)}
                />
              ))}
            </Group>
          );
        })}
      </section>

      <button
        type="button"
        aria-expanded={scene}
        onClick={() => setScene((v) => !v)}
        className="inline-flex h-12 items-center justify-center gap-2 rounded-ink border-2 border-ink bg-surface-2 px-4 text-sm font-semibold shadow-ink-sm active:translate-y-px"
      >
        <Mountains size={20} aria-hidden />
        {scene ? 'Nascondi la Caverna' : 'Vedi la Caverna'}
      </button>
      {scene ? (
        <Cave2D
          variant="scene"
          bubbles={bubbles}
          stations={live}
          offForClient={offForClient}
          approvals={approvals}
          selected={selected}
          onSelect={onSelect}
        />
      ) : null}

      <Sheet
        open={sel != null}
        onOpenChange={(v) => {
          if (!v) onSelect(null);
        }}
        title={sel ? `Postazione di ${sel.entry.name}` : 'Postazione'}
        side="bottom"
      >
        {sel ? <StationCard s={sel} off={isOff(sel)} onClose={() => onSelect(null)} /> : null}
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
        className="flex h-11 items-center gap-2 rounded-ink px-1 text-left text-sm font-semibold text-text-dim hover:text-text"
      >
        <CaretDown
          size={14}
          aria-hidden
          className={cn('transition-transform motion-reduce:transition-none', !open && '-rotate-90')}
        />
        {label}
        <span className="num rounded-full border border-line px-2 text-xs text-text-faint">{count}</span>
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
            ? 'Lancio in coda: aspetta un computer libero'
            : (s.message ?? STATE_LABEL[s.state]);
  const light =
    s.state === 'error' ? 'red' : s.state === 'waiting' ? 'yellow' : s.state === 'idle' ? 'grey' : 'green';
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`${e.name}, ${e.role}: ${doing}. Apri i dettagli`}
        className={cn(
          'ink-panel flex min-h-16 w-full items-center gap-3 p-2.5 text-left active:translate-y-px',
          off && 'opacity-70',
        )}
      >
        <AgentAvatar name={e.name} color={e.color} size={44} dim={off} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span
              className="truncate font-display text-[15px] leading-tight"
              style={off ? undefined : { color: e.color }}
            >
              {e.name}
            </span>
            {s.available && !soon && !offClient ? <StatusLight light={light} size={8} /> : null}
          </span>
          <span className="block truncate text-xs text-text-dim">{e.role}</span>
          <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-text">{doing}</span>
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
          <span className="num grid h-6 min-w-6 shrink-0 place-items-center rounded-full border-2 border-ink bg-signal px-1.5 text-xs font-bold text-signal-ink">
            {s.pendingApprovals}
            <span className="sr-only"> da approvare</span>
          </span>
        ) : null}
        <CaretRight size={16} aria-hidden className="shrink-0 text-text-faint" />
      </button>
    </li>
  );
}
