'use client';

import { AgentAvatar, Balloon, cn, Meter, StatusLight } from '@hq/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Bubble } from '@/components/chat/use-chat';
import type { AgentStation } from '@/data/types';
import { useAssetExists } from '@/lib/hooks';
import { STATE_LABEL } from './hud';
import { buildSlots, project2d, type Slot } from './layout';

interface Props {
  stations: AgentStation[];
  offForClient: string[];
  approvals: number;
  selected: string | null;
  onSelect: (slug: string | null) => void;
  /** `ring`: anello in prospettiva (desktop); `list`: vignette in colonna (telefono). */
  variant: 'ring' | 'list' | 'scene';
  /** Fumetti della chat: l'ultimo messaggio scritto da un eroe, per qualche secondo (per slug dell'agente). */
  bubbles?: Record<string, Bubble>;
  /** Consolle e scheda postazione da sovrapporre (solo anello). */
  children?: ReactNode;
}

/**
 * Fallback 2D della Caverna: telefono, dispositivi lenti, riduzione del movimento, WebGL assente.
 * Usa `public/images/cave_fallback_desktop.png` se esiste (render Eevee del 3D); altrimenti il segnaposto disegnato in SVG.
 */
export function Cave2D({
  stations,
  offForClient,
  approvals,
  selected,
  onSelect,
  variant,
  bubbles,
  children,
}: Props) {
  const slots = buildSlots(stations);
  const img = useAssetExists('/images/cave_fallback_desktop.webp');
  const by = (slug: string) => stations.find((s) => s.entry.slug === slug) as AgentStation;
  const isOff = (s: AgentStation) => !s.available || offForClient.includes(s.entry.slug);
  const pilots = slots.filter((s) => s.tier === 'pilot');
  const system = slots.filter((s) => s.tier === 'system');
  const soon = slots.filter((s) => s.tier === 'soon');

  if (variant === 'scene')
    return (
      <div className="relative h-64 overflow-hidden rounded-ink border-2 border-ink shadow-ink">
        <FallbackImage
          name="cave_fallback_mobile"
          className="object-cover object-center"
          fallback={<CaveBackdrop approvals={approvals} compact />}
        />
      </div>
    );

  if (variant === 'list')
    return (
      <div className="flex flex-col gap-4">
        <div className="relative h-64 overflow-hidden rounded-ink border-2 border-ink shadow-ink">
          <FallbackImage
            name="cave_fallback_mobile"
            className="object-cover object-center"
            fallback={<CaveBackdrop approvals={approvals} compact />}
          />
        </div>
        <section aria-label="Agenti attivi" className="flex flex-col gap-2.5">
          <h2 className="text-xs font-semibold text-text-dim">Agenti attivi</h2>
          {pilots.map((slot) => (
            <PilotRow
              key={slot.slug}
              s={by(slot.slug)}
              off={isOff(by(slot.slug))}
              offClient={offForClient.includes(slot.slug)}
              active={selected === slot.slug}
              onSelect={onSelect}
              bubble={bubbles?.[slot.slug]}
            />
          ))}
        </section>
        <section aria-label="Agenti di sistema" className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-text-dim">Di sistema</h2>
          <div className="grid grid-cols-2 gap-2">
            {system.map((slot) => (
              <Chip
                key={slot.slug}
                s={by(slot.slug)}
                slot={slot}
                off={isOff(by(slot.slug))}
                offClient={offForClient.includes(slot.slug)}
                active={selected === slot.slug}
                onSelect={onSelect}
                bubble={bubbles?.[slot.slug]}
                wide
              />
            ))}
          </div>
        </section>
        <section aria-label="Postazioni in arrivo" className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold text-text-dim">In arrivo</h2>
          <ul className="grid grid-cols-4 gap-2">
            {soon.map((slot) => (
              <li key={slot.slug}>
                <SoonCell s={by(slot.slug)} active={selected === slot.slug} onSelect={onSelect} />
              </li>
            ))}
          </ul>
        </section>
      </div>
    );

  return (
    <div className="relative isolate h-full min-h-[480px] w-full overflow-hidden rounded-ink border-2 border-ink bg-cave-deep shadow-ink">
      {img ? (
        <FallbackImage name="cave_fallback_desktop" className="object-cover" />
      ) : (
        <CaveBackdrop approvals={approvals} />
      )}
      {/* `isolate`: i chip (z-index 10..30) restano sotto la consolle e la scheda passate come children */}
      <ul className="absolute inset-0 isolate" aria-label="Postazioni">
        {slots.map((slot) => {
          const s = by(slot.slug);
          const p = project2d(slot.angle);
          return (
            <li
              key={slot.slug}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: p.left, top: p.top, zIndex: Math.round(p.depth * 10 + 10) }}
            >
              <Chip
                s={s}
                slot={slot}
                off={isOff(s)}
                offClient={offForClient.includes(s.entry.slug)}
                active={selected === slot.slug}
                onSelect={onSelect}
                bubble={bubbles?.[slot.slug]}
              />
            </li>
          );
        })}
      </ul>
      {children}
    </div>
  );
}

/** Render Eevee della Caverna (AVIF/WebP/PNG), se presenti in `public/images`. */
function FallbackImage({
  name,
  className,
  fallback,
}: {
  name: string;
  className?: string;
  fallback?: ReactNode;
}) {
  const ok = useAssetExists(`/images/${name}.webp`);
  if (!ok) return <>{fallback ?? null}</>;
  return (
    <picture>
      <source srcSet={`/images/${name}.avif`} type="image/avif" />
      <source srcSet={`/images/${name}.webp`} type="image/webp" />
      <img src={`/images/${name}.png`} alt="" className={cn('absolute inset-0 h-full w-full', className)} />
    </picture>
  );
}

function Chip({
  s,
  slot,
  off,
  offClient,
  active,
  onSelect,
  bubble,
  wide,
}: {
  s: AgentStation;
  slot: Slot;
  off: boolean;
  offClient: boolean;
  active: boolean;
  onSelect: (slug: string | null) => void;
  bubble?: Bubble | undefined;
  wide?: boolean;
}) {
  const e = s.entry;
  const lit = !off;
  const pilot = slot.tier === 'pilot';
  const name = e.name;
  const status = !s.available
    ? 'in arrivo'
    : offClient
      ? 'spento per il cliente'
      : STATE_LABEL[s.state].toLowerCase();
  return (
    <button
      type="button"
      onClick={() => onSelect(active ? null : e.slug)}
      aria-pressed={active}
      aria-label={`${name}, ${e.role}: ${status}`}
      className={cn(
        'group relative flex items-center gap-2 rounded-ink border-2 border-ink text-left transition-[transform,box-shadow,filter] duration-200 ease-out-quart hover:-translate-y-0.5',
        pilot ? 'bg-surface-2 p-1.5 pr-3' : wide ? 'w-full bg-surface-2 p-1.5 pr-2.5' : 'bg-surface-1/90 p-1',
        active ? 'z-30 -translate-y-1' : '',
        !lit && 'opacity-75 saturate-50',
      )}
      style={{
        boxShadow: lit
          ? `3px 3px 0 var(--color-ink), 0 0 ${pilot ? 22 : 12}px -2px ${e.color}${active ? 'cc' : '66'}`
          : '2px 2px 0 var(--color-ink)',
        outline: active ? `2px solid ${e.color}` : undefined,
        outlineOffset: 2,
      }}
    >
      <AgentAvatar name={name} color={e.color} size={pilot ? 44 : wide ? 36 : 30} dim={!lit} />
      <span className={cn('min-w-0 leading-tight', pilot || wide ? '' : 'hidden')}>
        <span
          className={cn('block truncate font-semibold', pilot ? 'text-sm' : 'text-[11px]')}
          style={lit ? { color: e.color } : undefined}
        >
          {name}
        </span>
        <span className="flex items-center gap-1 text-[10.5px] text-text-dim">
          {s.available && !offClient ? (
            <StatusLight
              light={
                s.state === 'error'
                  ? 'red'
                  : s.state === 'waiting'
                    ? 'yellow'
                    : s.state === 'idle'
                      ? 'grey'
                      : 'green'
              }
              size={8}
            />
          ) : null}
          {status}
        </span>
        {bubble && lit && wide ? (
          <span
            className="mt-0.5 line-clamp-2 block text-[11px] font-medium text-text"
            data-testid="chat-bubble-inline"
          >
            «{bubble.text}»
          </span>
        ) : null}
      </span>
      {bubble && lit && !wide ? (
        // il fumetto della chat, sulla vignetta: stessa regola della scena 3D (ultimo messaggio, per qualche secondo)
        <span
          className={cn(
            'pointer-events-none absolute left-1/2 z-30 w-48 -translate-x-1/2',
            // in alto la vignetta sta sul bordo: il fumetto si apre sotto per non uscire dalla scena
            parseFloat(project2d(slot.angle).top) < 40 ? 'top-full mt-4' : 'bottom-full mb-2.5',
          )}
        >
          <ChatBalloon bubble={bubble} name={e.hero.name} color={e.color} />
        </span>
      ) : pilot && s.available && !off && s.message && s.state !== 'idle' ? (
        <span className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2.5 w-44 -translate-x-1/2">
          <Balloon className="line-clamp-2 px-2.5 py-1.5 text-[11px]" accent={e.color}>
            {s.message}
          </Balloon>
        </span>
      ) : null}
      {s.state === 'working' && s.progress != null && lit ? (
        <span className="absolute inset-x-1.5 -bottom-2.5">
          <Meter
            value={s.progress}
            max={1}
            color={e.color}
            label={`Avanzamento di ${name}`}
            className="h-1.5"
          />
        </span>
      ) : null}
      {s.pendingApprovals > 0 ? (
        <span className="num absolute -right-1.5 -top-1.5 grid h-5 min-w-5 place-items-center rounded-full border-2 border-ink bg-signal px-1 text-[10px] font-bold text-signal-ink">
          {s.pendingApprovals}
        </span>
      ) : null}
    </button>
  );
}

function PilotRow({
  s,
  off,
  offClient,
  active,
  onSelect,
  bubble,
}: {
  s: AgentStation;
  off: boolean;
  offClient: boolean;
  active: boolean;
  onSelect: (slug: string | null) => void;
  bubble?: Bubble | undefined;
}) {
  const e = s.entry;
  return (
    <div
      className={cn('ink-panel flex flex-col gap-2.5 p-3', off && 'opacity-70')}
      style={{ boxShadow: `3px 3px 0 var(--color-ink), 0 0 0 ${active ? 2 : 0}px ${e.color}` }}
    >
      <div className="flex items-center gap-3">
        <AgentAvatar name={e.name} color={e.color} size={46} dim={off} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-base leading-tight" style={{ color: e.color }}>
            {e.name}
          </p>
          <p className="text-xs text-text-dim">
            {e.role} · {offClient ? 'spento per il cliente' : STATE_LABEL[s.state]}
          </p>
        </div>
        {s.pendingApprovals > 0 ? (
          <span className="num grid h-6 min-w-6 place-items-center rounded-full border-2 border-ink bg-signal px-1.5 text-xs font-bold text-signal-ink">
            {s.pendingApprovals}
          </span>
        ) : null}
      </div>
      {bubble && !off ? (
        <ChatBalloon bubble={bubble} name={e.hero.name} color={e.color} />
      ) : s.message && !off ? (
        <Balloon className="text-xs" accent={e.color}>
          {s.message}
        </Balloon>
      ) : null}
      {s.state === 'working' && s.progress != null && !off ? (
        <Meter value={s.progress} max={1} color={e.color} label={`Avanzamento di ${e.name}`} />
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onSelect(active ? null : e.slug)}
          aria-pressed={active}
          className="h-10 flex-1 rounded-ink border-2 border-ink bg-surface-3 text-sm font-semibold"
        >
          {active ? 'Chiudi' : 'Dettagli'}
        </button>
        <Link
          href={`/agenti/${e.slug}`}
          className="grid h-10 flex-1 place-items-center rounded-ink border-2 border-ink text-sm font-semibold text-cave"
          style={{ background: e.color }}
        >
          Postazione
        </Link>
      </div>
    </div>
  );
}

/** Fumetto della chat sulla vignetta: nome dell'eroe, ultimo messaggio; allarme con l'ombra rossa. */
function ChatBalloon({ bubble, name, color }: { bubble: Bubble; name: string; color: string }) {
  return (
    <Balloon
      className="px-2.5 py-1.5 text-[11.5px] leading-snug motion-safe:animate-rise"
      accent={bubble.kind === 'alert' ? '#f2706f' : color}
    >
      <span data-testid="cave-bubble" role="status">
        <span className="block text-[10px] font-bold text-paper-dim">{name}</span>
        <span className="line-clamp-3 block break-words [overflow-wrap:anywhere]">{bubble.text}</span>
      </span>
    </Balloon>
  );
}

function SoonCell({
  s,
  active,
  onSelect,
}: {
  s: AgentStation;
  active: boolean;
  onSelect: (slug: string | null) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(active ? null : s.entry.slug)}
      aria-pressed={active}
      aria-label={`${s.entry.name}, ${s.entry.role}: in arrivo`}
      className="flex w-full flex-col items-center gap-1 rounded-ink border-2 border-ink bg-surface-1 p-1.5 opacity-80 aria-pressed:border-text-faint"
    >
      <AgentAvatar name={s.entry.name} color={s.entry.color} size={34} dim />
      <span className="line-clamp-2 text-center text-[10px] leading-tight text-text-dim">
        {shortName(s.entry.name)}
      </span>
    </button>
  );
}

/** "Clark Kent" → "Clark K."; un nome solo resta com'è ("Giovanni", non "Giovanni ."). */
function shortName(name: string): string {
  const [first, second] = name.split(' ');
  return second ? `${first} ${second[0]}.` : (first ?? name);
}

/** Segnaposto del fondale: parete schermi, anello di luce, consolle centrale. Sostituito dal render Eevee se presente. */
export function CaveBackdrop({ approvals, compact }: { approvals: number; compact?: boolean }) {
  const screens = ['#f15555', '#5fd38d', '#5577f1', '#c855f1', '#f1b855'];
  return (
    <svg
      viewBox="0 0 1000 620"
      preserveAspectRatio={compact ? 'xMidYMid slice' : 'xMidYMid slice'}
      className="absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="cb-floor" cx="50%" cy="58%" r="62%">
          <stop offset="0" stopColor="#17212c" />
          <stop offset="0.6" stopColor="#0d141c" />
          <stop offset="1" stopColor="#070a0e" />
        </radialGradient>
        <linearGradient id="cb-wall" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#101822" />
          <stop offset="1" stopColor="#0b0f14" />
        </linearGradient>
        <pattern id="cb-dots" width="6" height="6" patternUnits="userSpaceOnUse">
          <circle cx="3" cy="3" r="0.8" fill="#fff" opacity="0.08" />
        </pattern>
        <radialGradient id="cb-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#f1b855" stopOpacity="0.45" />
          <stop offset="1" stopColor="#f1b855" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1000" height="620" fill="url(#cb-wall)" />
      <rect width="1000" height="620" fill="url(#cb-dots)" />
      {/* parete schermi */}
      <g stroke="#04060a" strokeWidth="4">
        {screens.map((c, i) => (
          <g key={c}>
            <rect x={150 + i * 148} y={34} width={128} height={74} rx="3" fill="#080c11" />
            <rect x={158 + i * 148} y={42} width={112} height={58} fill={c} opacity="0.16" stroke="none" />
            <path
              d={`M${166 + i * 148} 88 l16 -14 l14 8 l20 -22 l18 14 l16 -10`}
              stroke={c}
              strokeWidth="3"
              fill="none"
              strokeLinejoin="round"
            />
          </g>
        ))}
      </g>
      {/* pavimento */}
      <ellipse cx="500" cy="352" rx="470" ry="262" fill="url(#cb-floor)" stroke="#04060a" strokeWidth="4" />
      <ellipse
        cx="500"
        cy="352"
        rx="420"
        ry="232"
        fill="none"
        stroke="#2b3b4e"
        strokeWidth="2"
        strokeDasharray="3 10"
      />
      <ellipse
        cx="500"
        cy="352"
        rx="320"
        ry="170"
        fill="none"
        stroke="#f1b855"
        strokeOpacity="0.22"
        strokeWidth="2"
      />
      <ellipse cx="500" cy="352" rx="180" ry="86" fill="url(#cb-glow)" />
      {/* consolle del capo */}
      <g stroke="#04060a" strokeWidth="4" strokeLinejoin="round">
        <path d="M430 352 l36 -28 h68 l36 28 l-36 28 h-68z" fill="#202d3c" />
        <path
          d="M444 352 l26 -19 h60 l26 19 l-26 19 h-60z"
          fill="#f1b855"
          opacity={approvals > 0 ? 0.95 : 0.55}
        />
      </g>
      <text
        x="500"
        y="358"
        textAnchor="middle"
        fontSize="20"
        fontWeight="700"
        fill="#1b1204"
        fontFamily="var(--font-mono)"
      >
        {approvals}
      </text>
    </svg>
  );
}
