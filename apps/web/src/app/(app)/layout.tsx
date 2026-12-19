'use client';

import { ErrorState } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { Shell } from '@/components/shell';
import { useApp } from '@/lib/app-context';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { ready, session, workspaceId, loadError, retry } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (!ready || loadError) return;
    if (!session) router.replace('/login');
    else if (!workspaceId) router.replace('/workspace');
  }, [ready, loadError, session, workspaceId, router]);
  if (loadError)
    return (
      <div className="grid min-h-dvh place-items-center p-6">
        <ErrorState title="Non riesco a caricare il tuo account" description={loadError} onRetry={retry} />
      </div>
    );
  if (!ready || !session || !workspaceId)
    return <div className="grid min-h-dvh place-items-center text-sm text-text-dim">Apro la Caverna…</div>;
  return <Shell>{children}</Shell>;
}
