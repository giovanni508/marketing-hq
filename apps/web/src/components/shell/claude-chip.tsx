'use client';

import { cn, StatusLight } from '@hq/ui';
import Link from 'next/link';
import type { MyClaudeChip } from '@/lib/account-claude';

/**
 * L'account Claude con cui lavorano gli agenti sul MIO computer, sempre visibile (richiesta di Giovanni: «è molto
 * importante per avere chiarezza»). Porta a Collega Claude, dove si cambia.
 */
export function ClaudeChip({ claude, className }: { claude: MyClaudeChip; className?: string }) {
  return (
    <Link
      href="/collega-claude"
      title={
        claude.line
          ? `Account Claude di questo computer: ${claude.line}. Clic per cambiarlo`
          : 'Apri Collega Claude'
      }
      data-testid="barra-account-claude"
      data-guida="claude"
      className={cn(
        'flex h-10 min-w-0 items-center gap-2 rounded-ctl px-3 text-xs font-medium text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text',
        className,
      )}
    >
      <StatusLight light={claude.light} size={8} />
      <span className="min-w-0 truncate">
        {claude.email ? (
          <>
            Claude: <span className="font-semibold text-text">{claude.email}</span>
          </>
        ) : (
          claude.text
        )}
      </span>
    </Link>
  );
}
