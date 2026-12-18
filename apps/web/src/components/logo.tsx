/** Logotipo di HQ Lab: originale, tre linee cinetiche che convergono in un punto (la consolle). */
export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
        <rect
          x="1.500"
          y="1.500"
          width="27"
          height="27"
          rx="3"
          fill="#f1b855"
          stroke="#04060a"
          strokeWidth="3"
        />
        <path
          d="M5 7 15 15M5 15 15 15M5 23 15 15"
          stroke="#04060a"
          strokeWidth="2.200"
          strokeLinecap="round"
        />
        <circle cx="19.500" cy="15" r="4.200" fill="#04060a" />
        <circle cx="19.500" cy="15" r="1.500" fill="#f1b855" />
      </svg>
      {compact ? null : (
        <span className="font-display text-lg leading-none tracking-tight text-text">HQ Lab</span>
      )}
    </span>
  );
}
