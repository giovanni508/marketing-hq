'use client';

import { Button, EmptyState, Panel, Skeleton } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { useApp } from '@/lib/app-context';
import { ROLE_HELP, ROLE_LABEL } from '@/lib/fmt';

const BLURB: Record<string, string> = {
  giovanni: 'I tuoi progetti personali, in uno spazio tutto tuo.',
  'sales-process': 'L\u2019agenzia: clienti, team e agenti condivisi.',
};

export default function WorkspacePage() {
  const { ready, session, memberships, selectWorkspace, signOut } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (ready && !session) router.replace('/login');
  }, [ready, session, router]);

  function enter(id: string) {
    selectWorkspace(id);
    let done = false;
    try {
      done = window.localStorage.getItem(`hq.onboarded.${session?.userId}`) === '1';
    } catch {
      done = true;
    }
    router.push(done ? '/caverna' : '/onboarding');
  }

  return (
    <AuthShell wide>
      <h1 className="font-display text-3xl sm:text-4xl">
        {session ? `Ciao ${session.displayName}.` : 'Scegli il workspace'}
      </h1>
      <p className="mt-2 text-sm text-text-dim">
        Ogni workspace è uno spazio separato, con clienti, agenti e team suoi. Puoi passare dall&rsquo;uno
        all&rsquo;altro in qualsiasi momento.
      </p>
      <ul className="mt-7 grid gap-4 sm:grid-cols-2">
        {!ready || !session ? (
          <>
            <Skeleton className="h-44" />
            <Skeleton className="h-44" />
          </>
        ) : memberships.length === 0 ? (
          <li className="sm:col-span-2">
            <EmptyState
              title="Nessun workspace"
              description="La tua email non è ancora in nessun workspace. Chiedi al Capo di invitarti."
            />
          </li>
        ) : (
          memberships.map((m) => (
            <li key={m.workspace.id}>
              <Panel tone className="flex h-full flex-col gap-3 p-5">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-display text-2xl">{m.workspace.name}</h2>
                  <span className="rounded-ink border border-signal px-1.5 py-0.5 text-[11px] font-semibold text-signal">
                    {ROLE_LABEL[m.role]}
                  </span>
                </div>
                <p className="text-sm text-text-dim">{BLURB[m.workspace.slug] ?? ''}</p>
                <p className="text-xs text-text-faint">{ROLE_HELP[m.role]}</p>
                <dl className="mt-auto flex gap-6 pt-2 text-sm">
                  <div>
                    <dt className="text-xs text-text-faint">Persone</dt>
                    <dd className="num text-lg">{m.memberCount}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-text-faint">Clienti</dt>
                    <dd className="num text-lg">{m.clientCount}</dd>
                  </div>
                </dl>
                <Button variant="primary" onClick={() => enter(m.workspace.id)}>
                  Entra in {m.workspace.name}
                </Button>
              </Panel>
            </li>
          ))
        )}
      </ul>
      <div className="mt-6">
        <Button
          variant="ghost"
          size="sm"
          onClick={async () => {
            await signOut();
            router.replace('/login');
          }}
        >
          Esci dall&rsquo;account
        </Button>
      </div>
    </AuthShell>
  );
}
