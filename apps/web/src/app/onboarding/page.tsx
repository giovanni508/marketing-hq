'use client';

import { Button, ErrorState } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { useAccount } from '../workspace/use-account';
import { Steps, StepsLoading } from './steps';

export default function OnboardingPage() {
  const { waiting, loadError, retry, session, workspaceId, role } = useAccount();
  const router = useRouter();
  const [opening, startOpening] = useTransition();

  useEffect(() => {
    if (waiting || loadError) return;
    if (!session) router.replace('/login');
    else if (!workspaceId) router.replace('/workspace');
  }, [waiting, loadError, session, workspaceId, router]);

  function finish() {
    try {
      window.localStorage.setItem(`hq.onboarded.${session?.userId}`, '1');
    } catch {
      /* niente */
    }
    startOpening(() => router.replace('/caverna'));
  }

  const known = !waiting && !loadError && session != null && workspaceId != null;
  // chi guarda soltanto non fa lavorare gli agenti: non ha un computer da preparare
  const viewer = known && role === 'viewer';

  return (
    <AuthShell wide>
      <h1 className="font-display text-3xl leading-tight sm:text-4xl">
        {viewer ? 'Sei in sola lettura' : 'Prepara il tuo computer'}
      </h1>
      <p className="mt-2 max-w-[60ch] text-sm text-text-dim">
        {viewer
          ? 'Guardi il lavoro degli agenti: non devi collegare niente.'
          : 'Tre passaggi, una volta sola: gli agenti lavorano con il Claude del tuo computer.'}
      </p>
      {loadError ? (
        <ErrorState
          className="mt-6"
          title="Non riesco a caricare il tuo account"
          description={loadError}
          onRetry={retry}
        />
      ) : !known ? (
        <StepsLoading className="mt-6 border-t border-line pt-5" />
      ) : viewer ? (
        <Button variant="primary" size="lg" className="mt-6 max-sm:w-full" busy={opening} onClick={finish}>
          Entra nella Caverna
        </Button>
      ) : (
        <Steps workspaceId={workspaceId} onFinish={finish} finishing={opening} />
      )}
    </AuthShell>
  );
}
