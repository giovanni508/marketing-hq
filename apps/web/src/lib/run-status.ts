import type { Run } from '@hq/core/browser';

/** Come si chiama lo stato di un lavoro, con le stesse parole in ogni schermata. Ambra solo se tocca alla persona. */
export const RUN_STATUS: Record<Run['status'], { label: string; color: string }> = {
  queued: { label: 'In coda', color: 'var(--color-text-dim)' },
  running: { label: 'Al lavoro', color: 'var(--color-live)' },
  awaiting_approval: { label: 'Aspetta il tuo ok', color: 'var(--color-signal)' },
  succeeded: { label: 'Riuscito', color: 'var(--color-ok)' },
  failed: { label: 'Non riuscito', color: 'var(--color-bad)' },
  cancelled: { label: 'Fermato', color: 'var(--color-text-dim)' },
};
