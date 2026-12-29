import { cn } from '@hq/ui';

/**
 * Il marchio di HQ Lab: una H scavata nella roccia, sotto si apre la Caverna e dentro la luce è accesa. I disegni
 * originali sono in docs/marchio/svg (qui la versione di notte, per i fondi scuri): una prova controlla che coincidano.
 */
export const SIMBOLO =
  'M64 24H99V85A12 12 0 0 0 111 97H145A12 12 0 0 0 157 85V24H192A40 40 0 0 1 232 64V192A40 40 0 0 1 192 232H177.5V180A49.5 49.5 0 0 0 78.5 180V232H64A40 40 0 0 1 24 192V64A40 40 0 0 1 64 24Z';
export const SCRITTA =
  'M294 62H315V110.5A4 4 0 0 0 319 114.5H361A4 4 0 0 0 365 110.5V62H386A12 12 0 0 1 398 74V182A12 12 0 0 1 386 194H365V145.5A4 4 0 0 0 361 141.5H319A4 4 0 0 0 315 145.5V194H294A12 12 0 0 1 282 182V74A12 12 0 0 1 294 62ZM448 62H502A36 36 0 0 1 538 98V158A36 36 0 0 1 502 194H448A36 36 0 0 1 412 158V98A36 36 0 0 1 448 62ZM475 89A30 30 0 0 0 445 119V162A5 5 0 0 0 450 167H500A5 5 0 0 0 505 162V119A30 30 0 0 0 475 89ZM482 155H512V215A5 5 0 0 1 507 220H487A5 5 0 0 1 482 215V155ZM590 62H611V167H666V194H590A12 12 0 0 1 578 182V74A12 12 0 0 1 590 62ZM708 96H766A12 12 0 0 1 778 108V194H708A34 34 0 0 1 674 160V130A34 34 0 0 1 708 96ZM726.5 120A19.5 19.5 0 0 0 707 139.5V166A4 4 0 0 0 711 170H742A4 4 0 0 0 746 166V139.5A19.5 19.5 0 0 0 726.5 120ZM804 52H824V96H862A34 34 0 0 1 896 130V160A34 34 0 0 1 862 194H792V64A12 12 0 0 1 804 52ZM843.5 120A19.5 19.5 0 0 0 824 139.5V166A4 4 0 0 0 828 170H859A4 4 0 0 0 863 166V139.5A19.5 19.5 0 0 0 843.5 120Z';

/** `compact`: solo il simbolo. `accendi`: la luce si accende una volta, all'arrivo (pagine d'ingresso). */
export function Logo({ compact, accendi }: { compact?: boolean; accendi?: boolean }) {
  return (
    <svg
      role="img"
      aria-label="HQ Lab"
      viewBox={compact ? '24 24 208 208' : '24 24 872 208'}
      className={cn('shrink-0 self-start', compact ? 'size-8' : 'h-10 w-auto')}
    >
      <path fill="var(--color-text)" d={SIMBOLO} />
      <circle
        cx="128"
        cy="196"
        r="27"
        fill="var(--color-signal)"
        className={accendi ? 'marchio-luce' : undefined}
      />
      {compact ? null : <path fill="var(--color-text)" d={SCRITTA} />}
    </svg>
  );
}
