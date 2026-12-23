import { isClaudeLimitText, type Run } from '@hq/core/browser';

export interface RunStatusLabel {
  label: string;
  color: string;
}

/** Come si chiama lo stato di un lavoro, con le stesse parole in ogni schermata. Ambra solo se tocca alla persona. */
export const RUN_STATUS: Record<Run['status'], RunStatusLabel> = {
  queued: { label: 'In coda', color: 'var(--color-text-dim)' },
  running: { label: 'Al lavoro', color: 'var(--color-live)' },
  awaiting_approval: { label: 'Aspetta il tuo ok', color: 'var(--color-signal)' },
  succeeded: { label: 'Riuscito', color: 'var(--color-ok)' },
  failed: { label: 'Non riuscito', color: 'var(--color-bad)' },
  cancelled: { label: 'Fermato', color: 'var(--color-text-dim)' },
};

const POSTPONED: RunStatusLabel = { label: 'Rimandato', color: 'var(--color-text-dim)' };

/** Fermato dal limite di Claude (decisione 553): non è andato male, si rifà da solo quando il limite torna. */
export const isPostponed = (run: Pick<Run, 'status' | 'error'>): boolean =>
  run.status === 'failed' && isClaudeLimitText(run.error);

export const runStatusOf = (run: Pick<Run, 'status' | 'error'>): RunStatusLabel =>
  isPostponed(run) ? POSTPONED : RUN_STATUS[run.status];
