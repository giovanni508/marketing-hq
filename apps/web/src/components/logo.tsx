/** Logotipo di HQ Lab: tre linee che convergono in un punto (la consolle). `compact`: solo il segno. */
export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
        <rect width="32" height="32" rx="10" fill="var(--color-signal)" />
        <path
          d="M6 8.500 17 16M6 16h11M6 23.500 17 16"
          stroke="var(--color-signal-ink)"
          strokeWidth="2.300"
          strokeLinecap="round"
        />
        <circle cx="21" cy="16" r="4.600" fill="var(--color-signal-ink)" />
        <circle cx="21" cy="16" r="1.700" fill="var(--color-signal)" />
      </svg>
      {compact ? (
        <span className="sr-only">HQ Lab</span>
      ) : (
        <span className="font-display text-lg leading-none text-text">HQ Lab</span>
      )}
    </span>
  );
}
