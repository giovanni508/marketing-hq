'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useApp } from '@/lib/app-context';

export default function Home() {
  const { ready, session, workspaceId } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    router.replace(!session ? '/login' : !workspaceId ? '/workspace' : '/caverna');
  }, [ready, session, workspaceId, router]);
  return <main className="grid min-h-dvh place-items-center text-sm text-text-dim">Apro la Caverna…</main>;
}
