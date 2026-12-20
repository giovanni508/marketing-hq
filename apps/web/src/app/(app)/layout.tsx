'use client';

import { ErrorState } from '@hq/ui';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { Shell } from '@/components/shell';
import { useApp } from '@/lib/app-context';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { ready, session, workspaceId, loadError, retry } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  // il gestore della piattaforma che non è membro di nessuna agenzia raggiunge comunque la pagina Agenzie (decisione 290)
  const platformOnly = Boolean(session?.platformAdmin) && !workspaceId && pathname.startsWith('/agenzie');
  useEffect(() => {
    if (!ready || loadError) return;
    if (!session) router.replace('/login');
    else if (!workspaceId && !platformOnly) router.replace('/workspace');
  }, [ready, loadError, session, workspaceId, platformOnly, router]);
  if (loadError)
    return (
      <div className="grid min-h-dvh place-items-center p-6">
        <ErrorState title="Non riesco a caricare il tuo account" description={loadError} onRetry={retry} />
      </div>
    );
  if (platformOnly) return <main className="mx-auto w-full max-w-5xl p-4 sm:p-6">{children}</main>;
  if (!ready || !session || !workspaceId)
    return <div className="grid min-h-dvh place-items-center text-sm text-text-dim">Apro la Caverna…</div>;
  return <Shell>{children}</Shell>;
}
