'use client';

import { Badge, Button, EmptyState, ErrorState, Skeleton } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { keepFocus } from '@/components/keep-focus';
import { PendingInvites } from '@/components/pending-invites';
import { useToast } from '@/components/toast';
import { ROLE_HELP, ROLE_LABEL } from '@/lib/fmt';
import { useAccount } from './use-account';

const BLURB: Record<string, string> = {
  giovanni: 'I tuoi progetti personali, in uno spazio tutto tuo.',
  'sales-process': 'L\u2019agenzia: clienti, team e agenti condivisi.',
};

export default function WorkspacePage() {
  const {
    waiting,
    loadError,
    retry,
    session,
    memberships,
    suspended,
    invites,
    workspaceId,
    selectWorkspace,
    signOut,
  } = useAccount();
  const router = useRouter();
  const toast = useToast();
  const title = useRef<HTMLHeadingElement>(null);
  const [opening, startOpening] = useTransition();
  const [target, setTarget] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!waiting && !loadError && !session) router.replace('/login');
  }, [waiting, loadError, session, router]);

  function enter(id: string) {
    selectWorkspace(id);
    let done = false;
    try {
      done = window.localStorage.getItem(`hq.onboarded.${session?.userId}`) === '1';
    } catch {
      done = true;
    }
    setTarget(id);
    startOpening(() => router.push(done ? '/caverna' : '/onboarding'));
  }

  /** Rilegge account, spazi e inviti: il pulsante premuto sparisce, il fuoco va al titolo che resta. */
  function again() {
    retry();
    title.current?.focus();
  }

  async function leave() {
    const refocus = keepFocus();
    setLeaving(true);
    try {
      await signOut();
      router.replace('/login');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a farti uscire: riprova.', 'error');
      refocus();
    } finally {
      setLeaving(false);
    }
  }

  const known = !waiting && !loadError && session != null;
  // un solo pulsante principale: lo spazio usato l'ultima volta (con un invito in attesa tocca prima a quello)
  const main =
    invites.length > 0
      ? null
      : (memberships.find((m) => m.workspace.id === workspaceId) ?? memberships[0])?.workspace.id;
  const nowhere = known && memberships.length === 0;

  return (
    <AuthShell>
      <h1 ref={title} tabIndex={-1} className="font-display text-3xl leading-tight outline-none sm:text-4xl">
        {session ? `Ciao ${session.displayName}.` : 'Scegli il workspace'}
      </h1>
      {loadError ? null : (
        <p className="mt-2 text-sm text-text-dim">
          {nowhere ? `Sei entrato con ${session.email}.` : 'Dove vuoi lavorare?'}
        </p>
      )}
      {loadError ? (
        <ErrorState
          className="mt-6"
          title="Non riesco a caricare il tuo account"
          description={loadError}
          onRetry={again}
        />
      ) : null}
      {!known && !loadError ? (
        <div role="status" aria-busy="true" aria-label="Caricamento" className="mt-6 flex flex-col gap-3">
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      ) : null}
      {/* gli inviti prima degli spazi: sono l'unica cosa che aspetta una risposta */}
      {known ? <PendingInvites onAnswered={() => title.current?.focus()} /> : null}
      {nowhere && invites.length === 0 && suspended.length === 0 ? (
        <EmptyState
          className="mt-6"
          title="Nessun workspace: chiedi al Capo di invitarti"
          description="Questo indirizzo non è ancora in nessuna agenzia. Il Capo deve invitare proprio questa email: l’invito compare qui e per entrare premi «Accetta». Se hai un altro indirizzo, esci e rientra con quello."
          action={
            <Button variant="primary" size="lg" className="mt-2 w-full" onClick={again}>
              Guarda se c’è un invito
            </Button>
          }
        />
      ) : null}
      {known && memberships.length > 0 ? (
        <ul className="mt-6 flex flex-col divide-y divide-line border-y border-line">
          {memberships.map((m) => (
            <li key={m.workspace.id} className="flex flex-col gap-2 py-4">
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 font-display text-xl leading-snug">{m.workspace.name}</h2>
                <Badge className="mt-1 shrink-0">{ROLE_LABEL[m.role]}</Badge>
              </div>
              {BLURB[m.workspace.slug] ? (
                <p className="text-sm text-text-dim">{BLURB[m.workspace.slug]}</p>
              ) : null}
              <p className="text-sm text-text-dim">{ROLE_HELP[m.role]}</p>
              <p className="flex flex-wrap gap-x-4 text-xs text-text-dim">
                <span>
                  <span className="num font-semibold text-text">{m.memberCount}</span>{' '}
                  {m.memberCount === 1 ? 'persona' : 'persone'}
                </span>
                <span>
                  <span className="num font-semibold text-text">{m.clientCount}</span>{' '}
                  {m.clientCount === 1 ? 'cliente' : 'clienti'}
                </span>
              </p>
              <Button
                variant={m.workspace.id === main ? 'primary' : 'secondary'}
                size="lg"
                busy={opening && target === m.workspace.id}
                // un nome lungo va a capo nel pulsante invece di uscirne
                className="mt-1 h-auto min-h-12 w-full whitespace-normal py-2.5 leading-snug"
                onClick={() => enter(m.workspace.id)}
              >
                <span className="min-w-0 break-words">Entra in {m.workspace.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {known && suspended.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3" aria-label="Agenzie sospese">
          {suspended.map((s) => (
            <li key={s.id} className="panel-flat flex flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <h2 className="min-w-0 font-display text-lg leading-snug">{s.name}</h2>
                <Badge color="var(--color-bad)" className="mt-0.5 shrink-0">
                  Sospesa
                </Badge>
              </div>
              <p className="text-sm text-text-dim">
                Agenzia sospesa{s.reason ? `: ${s.reason}` : ''}. I dati restano al sicuro; per riattivarla
                scrivi a chi gestisce la piattaforma.
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          // il testo in riga con il resto, non rientrato
          className="-ml-3 max-md:h-11"
          busy={leaving}
          onClick={() => void leave()}
        >
          Esci dall&rsquo;account
        </Button>
        {known && session.platformAdmin ? (
          <Button size="sm" className="max-md:h-11" onClick={() => router.push('/agenzie')}>
            Gestisci le agenzie
          </Button>
        ) : null}
      </div>
    </AuthShell>
  );
}
