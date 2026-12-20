'use client';

import { buttonClass } from '@hq/ui';
import { LinkSimple } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { needsClaudeNotice } from '@/lib/collega-claude';

const key = (ws: string, user: string) => `hq.claude-notice.${ws}.${user}`;

/**
 * Avviso non invadente nella Caverna: chi può far lavorare gli agenti ma non ha ancora nessun computer collegato.
 * "Più tardi" lo nasconde per questa sessione del browser; sparisce da solo appena il computer compare.
 */
export function ClaudeNotice() {
  const { workspaceId, session, role } = useApp();
  const userId = session?.userId ?? '';
  const q = useQuery(
    workspaceId,
    ['connectors', 'presence'],
    (d) => d.getConnectionsMatrix(workspaceId as string, null),
    [workspaceId],
  );
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (!workspaceId || !userId) return;
    try {
      setHidden(window.sessionStorage.getItem(key(workspaceId, userId)) === '1');
    } catch {
      setHidden(false);
    }
  }, [workspaceId, userId]);
  if (hidden || !q.data || !needsClaudeNotice(q.data.people, userId, role)) return null;
  return (
    <section
      aria-label="Collega il tuo Claude"
      className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-ink border-2 border-ink bg-surface-2 px-3.5 py-2.5 shadow-ink-sm"
    >
      <LinkSimple size={20} className="shrink-0 text-signal" aria-hidden />
      <p className="min-w-0 flex-1 basis-56 text-sm">
        <span className="font-semibold">Collega il tuo Claude per far lavorare gli agenti.</span>{' '}
        <span className="text-text-dim">Ci vogliono pochi minuti, una volta sola.</span>
      </p>
      <div className="flex items-center gap-2">
        <Link href="/collega-claude" className={buttonClass('primary', 'sm', 'max-md:h-11')}>
          Collega Claude
        </Link>
        <button
          type="button"
          onClick={() => {
            setHidden(true);
            try {
              if (workspaceId) window.sessionStorage.setItem(key(workspaceId, userId), '1');
            } catch {
              /* niente: si nasconde comunque finché la pagina resta aperta */
            }
          }}
          className={buttonClass('ghost', 'sm', 'max-md:h-11')}
        >
          Più tardi
        </button>
      </div>
    </section>
  );
}
