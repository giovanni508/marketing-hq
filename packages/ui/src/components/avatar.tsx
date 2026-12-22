import type { CSSProperties } from 'react';
import { cn } from '../cn.ts';
import portraitList from '../portraits.json' with { type: 'json' };

/**
 * Agenti con ritratto definitivo (render dei personaggi eroi) in `public/images/agents/<slug>.{avif,webp,png}`.
 * L'elenco lo scrive `pnpm --filter @hq/web sync-assets` (packages/ui/src/portraits.json): quando arriva il ritratto
 * di un nuovo personaggio basta rieseguire la sincronizzazione. Gli altri hanno il busto SVG.
 */
const PORTRAITS = new Set<string>(portraitList);
const slugOf = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/**
 * Avatar di un agente: ritratto 3D se esiste, altrimenti busto chibi in SVG nel colore dell'agente. Il taglio è tondo
 * e un po' stretto: del ritratto resta l'anello nel colore dell'agente e sparisce il fondo pastello.
 * I ritratti (render 1024x1024 ridimensionati) stanno in `public/images/agents/<slug>`.
 */
export function AgentAvatar({
  name,
  color,
  size = 40,
  dim,
  live,
  className,
}: {
  name: string;
  color: string;
  size?: number;
  dim?: boolean;
  /** Sta lavorando adesso: anello acqua che respira. */
  live?: boolean;
  className?: string;
}) {
  const slug = slugOf(name);
  const portrait = PORTRAITS.has(slug) ? `/images/agents/${slug}` : null;
  const initials = name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2);
  return (
    <span
      role="img"
      aria-label={`Avatar di ${name}`}
      className={cn('relative inline-flex shrink-0 rounded-full', className)}
      style={
        {
          width: size,
          height: size,
          background: `color-mix(in oklab, ${color} 28%, var(--color-cave))`,
          filter: dim ? 'grayscale(1) brightness(0.6)' : undefined,
        } as CSSProperties
      }
    >
      {live ? (
        <span
          aria-hidden
          className="absolute -inset-[3px] rounded-full border-2 border-live motion-safe:animate-breathe"
        />
      ) : null}
      {portrait ? (
        <picture className="block h-full w-full overflow-hidden rounded-full">
          <source srcSet={`${portrait}.avif`} type="image/avif" />
          <source srcSet={`${portrait}.webp`} type="image/webp" />
          <img
            src={`${portrait}.png`}
            alt=""
            width={size}
            height={size}
            loading="lazy"
            decoding="async"
            className="h-full w-full scale-[1.13] object-cover"
          />
        </picture>
      ) : null}
      <svg
        viewBox="0 0 40 40"
        width={size}
        height={size}
        aria-hidden="true"
        className={portrait ? 'hidden' : 'rounded-full'}
      >
        <defs>
          <pattern id={`t-${color.slice(1)}`} width="3" height="3" patternUnits="userSpaceOnUse">
            <circle cx="1.5" cy="1.5" r="0.6" fill="#000" opacity="0.35" />
          </pattern>
        </defs>
        <path
          d="M4 40c1-9 7-13 16-13s15 4 16 13z"
          fill={color}
          stroke="#04060a"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="20" cy="17" r="10" fill="#f3e3d0" stroke="#04060a" strokeWidth="2" />
        <path
          d="M9.5 16c0-8 6-11 11-11s10.500 3 10.500 11c-3-3.500-6-5-10.500-5S12.500 12.500 9.500 16z"
          fill={color}
          stroke="#04060a"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="16" cy="18" r="1.600" fill="#04060a" />
        <circle cx="24" cy="18" r="1.600" fill="#04060a" />
        <path
          d="M17 22.500c1.500 1.200 4.500 1.200 6 0"
          stroke="#04060a"
          strokeWidth="1.500"
          fill="none"
          strokeLinecap="round"
        />
        <rect width="40" height="40" fill={`url(#t-${color.slice(1)})`} />
      </svg>
      <span className="sr-only">{initials}</span>
    </span>
  );
}

export function PersonAvatar({
  name,
  color = '#9dbcff',
  size = 32,
  online,
  className,
}: {
  name: string;
  color?: string | null;
  size?: number;
  online?: boolean;
  className?: string;
}) {
  const c = color ?? '#9dbcff';
  return (
    <span className={cn('relative inline-flex shrink-0', className)} style={{ width: size, height: size }}>
      <span
        role="img"
        aria-label={name}
        className="inline-flex h-full w-full items-center justify-center rounded-full font-display text-cave"
        style={{ background: c, fontSize: size * 0.42 }}
      >
        {name.trim()[0]?.toUpperCase()}
      </span>
      {online != null ? (
        <span
          aria-hidden
          className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-surface-1"
          style={{ background: online ? 'var(--color-ok)' : 'var(--color-off)' }}
        />
      ) : null}
    </span>
  );
}
