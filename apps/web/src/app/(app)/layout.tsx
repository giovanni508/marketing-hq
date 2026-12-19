'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { Shell } from '@/components/shell';
import { useApp } from '@/lib/app-context';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { ready, session, workspaceId } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    if (!session) router.replace('/login');
    else if (!workspaceId) router.replace('/workspace');
  }, [ready, session, workspaceId, router]);
  if (!ready || !session || !workspaceId)
    return <div className="grid min-h-dvh place-items-center text-sm text-text-dim">Apro la Caverna…</div>;
  return <Shell>{children}</Shell>;
}
