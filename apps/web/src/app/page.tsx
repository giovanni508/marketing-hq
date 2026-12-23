'use client';

import { ErrorState } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Porte } from '@/components/ingresso/porte';
import { useApp } from '@/lib/app-context';

export default function Home() {
  const { ready, session, workspaceId, loadError, retry } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (!ready || loadError) return;
    router.replace(!session ? '/login' : !workspaceId ? '/workspace' : '/caverna');
  }, [ready, loadError, session, workspaceId, router]);
  if (loadError)
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        <ErrorState title="Non riesco a caricare il tuo account" description={loadError} onRetry={retry} />
      </main>
    );
  // le stesse porte chiuse della schermata che si apre subito dopo: non si vede nessun salto
  return (
    <main className="min-h-dvh">
      <Porte />
    </main>
  );
}
