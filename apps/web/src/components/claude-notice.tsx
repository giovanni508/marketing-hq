'use client';

import { buttonClass } from '@hq/ui';
import { LinkSimple, PauseCircle } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { claudeLinkOf, needsClaudeNotice } from '@/lib/collega-claude';
import { useNow } from '@/lib/hooks';
import { ResumeNow } from './riprova-adesso';

const key = (ws: string, user: string) => `hq.claude-notice.${ws}.${user}`;

/**
 * Avviso non invadente nella Caverna: chi può far lavorare gli agenti ma non ha ancora nessun computer collegato, o il
 * suo computer è in pausa perché è finito il limite di Claude (decisione 553; se ne va da solo quando riprende).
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
  const now = useNow();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (!workspaceId || !userId) return;
    try {
      setHidden(window.sessionStorage.getItem(key(workspaceId, userId)) === '1');
    } catch {
      setHidden(false);
    }
  }, [workspaceId, userId]);
  const me = q.data?.people.find((p) => p.userId === userId);
  const link = me ? claudeLinkOf(me, now.getTime()) : null;
  if (link?.kind === 'paused')
    return (
      <section
        aria-label="Agenti in pausa"
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface-2/90 px-4 py-3 shadow-soft"
      >
        <PauseCircle size={20} className="shrink-0 text-warn" aria-hidden />
        <p className="min-w-0 flex-1 basis-56 text-sm">
          <span className="font-semibold">{link.detail}</span>{' '}
          <span className="text-text-dim">Non devi fare niente: i lavori in coda ripartono da soli.</span>
        </p>
        <ResumeNow reload={q.refresh} />
      </section>
    );
  if (hidden || !q.data || !needsClaudeNotice(q.data.people, userId, role)) return null;
  return (
    <section
      aria-label="Collega il tuo Claude"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-line bg-surface-2/90 px-4 py-3 shadow-soft"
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
