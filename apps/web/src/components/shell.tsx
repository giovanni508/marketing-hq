'use client';

import { Button, Details, PersonAvatar, Select, Sheet, Spinner } from '@hq/ui';
import { Buildings, CaretDown, DotsThreeOutline } from '@phosphor-icons/react';
import Link, { useLinkStatus } from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useDataSource, useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { ROLE_LABEL } from '@/lib/fmt';
import { useKeyboardFit } from '@/lib/use-keyboard-fit';
import { useUnreadTotal } from './chat/use-chat';
import { ClaudeNotice } from './claude-notice';
import { Logo } from './logo';
import { navFor } from './nav';
import { StatusBar } from './status-bar';

/**
 * Dentro un `Link`: mentre la schermata nuova si prepara compare un anello sopra l'icona, dopo un attimo (la
 * navigazione veloce non lampeggia). Dice "ho sentito il clic" anche quando la pagina ci mette un po'.
 */
function NavPending() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      data-pending={pending ? '' : undefined}
      className="pointer-events-none absolute inset-0 grid place-items-center rounded-ink bg-cave-deep/70 text-signal opacity-0 transition-opacity delay-150 duration-150 data-[pending]:opacity-100"
    >
      <Spinner size={16} />
    </span>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { workspaceId, clientId } = useApp();
  const ds = useDataSource();
  useKeyboardFit();

  // presenza: dove sto guardando
  useEffect(() => {
    if (!workspaceId) return;
    const view = pathname.split('/')[1] || 'caverna';
    ds.setPresence(workspaceId, { clientId, view });
  }, [ds, workspaceId, clientId, pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#contenuto" className="skip-link">
        Vai al contenuto
      </a>
      <StatusBar />
      <div className="flex flex-1">
        <SideNav />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar />
          <main
            id="contenuto"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1500px] flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-5 sm:px-6 md:pb-16 lg:px-8"
          >
            {pathname === '/caverna' ? <ClaudeNotice /> : null}
            {children}
          </main>
        </div>
      </div>
      <MobileNav />
    </div>
  );
}

function usePendingCount() {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['drafts'], (d) => d.listDrafts(workspaceId as string), [workspaceId]);
  return useMemo(
    () => (q.data ?? []).filter((d) => d.draft.status === 'pending' && d.canDecide).length,
    [q.data],
  );
}

function SideNav() {
  const pathname = usePathname();
  const pending = usePendingCount();
  const app = useApp();
  const chat = useUnreadTotal(app.workspaceId);
  const items = navFor(app.session, app.role);
  return (
    <nav
      aria-label="Principale"
      className="sticky top-0 hidden h-dvh w-[68px] shrink-0 flex-col items-center gap-1 border-r-2 border-ink bg-cave-deep py-4 md:flex lg:w-52 lg:items-stretch lg:px-3"
    >
      <Link
        href="/caverna"
        className="mb-4 flex justify-center lg:justify-start lg:px-2"
        aria-label="HQ Lab, vai alla Caverna"
      >
        <Logo />
      </Link>
      {items.map((n) => {
        const on = pathname === n.href || pathname.startsWith(`${n.href}/`);
        const Icon = n.icon;
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={on ? 'page' : undefined}
            title={n.label}
            className="group relative flex h-10 items-center justify-center gap-3 rounded-ink border-2 border-transparent px-2.5 text-sm font-medium text-text-dim transition-colors hover:bg-surface-2 hover:text-text aria-[current=page]:border-ink aria-[current=page]:bg-surface-3 aria-[current=page]:text-text lg:justify-start"
          >
            <NavPending />
            <Icon size={20} weight={on ? 'fill' : 'regular'} aria-hidden />
            <span className="hidden lg:inline">{n.label}</span>
            {n.href === '/approvazioni' && pending > 0 ? (
              <span className="num absolute right-1 top-0.5 grid h-4 min-w-4 place-items-center rounded-full border-2 border-ink bg-signal px-1 text-[10px] font-bold text-signal-ink lg:static lg:ml-auto">
                {pending}
                <span className="sr-only"> in attesa</span>
              </span>
            ) : null}
            {n.href === '/chat' && chat.unread > 0 ? (
              <span
                className={`num absolute right-1 top-0.5 grid h-4 min-w-4 place-items-center rounded-full border-2 border-ink px-1 text-[10px] font-bold lg:static lg:ml-auto ${chat.mentions > 0 ? 'bg-bad text-cave' : 'bg-signal text-signal-ink'}`}
              >
                {chat.unread}
                <span className="sr-only">
                  {' '}
                  non letti{chat.mentions > 0 ? `, ${chat.mentions} con una menzione per te` : ''}
                </span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

function MobileNav() {
  const pathname = usePathname();
  const pending = usePendingCount();
  const app = useApp();
  const chat = useUnreadTotal(app.workspaceId);
  const [more, setMore] = useState(false);
  const items = navFor(app.session, app.role);
  const primary = items.filter((n) => n.primary);
  const rest = items.filter((n) => !n.primary);
  return (
    <>
      <nav
        aria-label="Principale"
        data-mobile-nav
        className="glass fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t-2 border-ink pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {primary.map((n) => {
          const on = pathname.startsWith(n.href);
          const Icon = n.icon;
          return (
            <Link
              key={n.href}
              href={n.href}
              aria-current={on ? 'page' : undefined}
              className="relative flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-text-dim aria-[current=page]:text-signal"
            >
              <NavPending />
              <Icon size={22} weight={on ? 'fill' : 'regular'} aria-hidden />
              {n.label}
              {n.href === '/approvazioni' && pending > 0 ? (
                <span className="num absolute right-[18%] top-1.5 grid h-4 min-w-4 place-items-center rounded-full border-2 border-ink bg-signal px-1 text-[10px] font-bold text-signal-ink">
                  {pending}
                </span>
              ) : null}
              {n.href === '/chat' && chat.unread > 0 ? (
                <span
                  className={`num absolute right-[18%] top-1.5 grid h-4 min-w-4 place-items-center rounded-full border-2 border-ink px-1 text-[10px] font-bold ${chat.mentions > 0 ? 'bg-bad text-cave' : 'bg-signal text-signal-ink'}`}
                >
                  {chat.unread}
                  <span className="sr-only"> non letti</span>
                </span>
              ) : null}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMore(true)}
          className="flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-text-dim"
        >
          <DotsThreeOutline size={22} aria-hidden />
          Altro
        </button>
      </nav>
      <Sheet open={more} onOpenChange={setMore} title="Altre schermate" side="bottom">
        <ul className="grid grid-cols-2 gap-2">
          {rest.map((n) => {
            const Icon = n.icon;
            return (
              <li key={n.href}>
                <Link
                  href={n.href}
                  onClick={() => setMore(false)}
                  className="flex h-12 items-center gap-2.5 rounded-ink border-2 border-ink bg-surface-2 px-3 text-sm font-medium"
                >
                  <Icon size={20} aria-hidden />
                  {n.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

function TopBar() {
  const {
    workspace,
    role,
    session,
    memberships,
    clientId,
    setClientId,
    workspaceId,
    signOut,
    selectWorkspace,
  } = useApp();
  const router = useRouter();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <header className="sticky top-[calc(2.75rem+env(safe-area-inset-top))] z-20 flex h-14 items-center gap-2 border-b-2 border-ink bg-cave/90 px-4 backdrop-blur-sm sm:gap-3 sm:px-6 md:top-0 lg:px-8">
      <Details
        align="start"
        label={`Cambia workspace (ora ${workspace?.name ?? 'nessuno'})`}
        trigger={
          <button
            type="button"
            className="flex h-9 items-center gap-2 rounded-ink border-2 border-ink bg-surface-2 px-3 text-sm font-semibold hover:bg-surface-3 max-sm:h-11 max-sm:px-2.5"
          >
            {/* telefono: il nome sta nel menu; lo spazio serve al nome del cliente, che si leggeva tagliato */}
            <Buildings size={18} aria-hidden className="sm:hidden" />
            <span className="max-w-32 truncate max-sm:hidden">{workspace?.name}</span>
            <CaretDown size={12} aria-hidden />
          </button>
        }
      >
        <p className="mb-2 text-xs text-text-faint">Workspace</p>
        <ul className="flex flex-col gap-1.5">
          {memberships.map((m) => (
            <li key={m.workspace.id}>
              <button
                type="button"
                aria-current={m.workspace.id === workspaceId}
                onClick={() => {
                  selectWorkspace(m.workspace.id);
                  router.push('/caverna');
                }}
                className="flex w-full items-center justify-between gap-2 rounded-ink border-2 border-ink bg-surface-2 px-3 py-2 text-left text-sm hover:bg-surface-3 aria-[current=true]:border-signal"
              >
                <span className="font-medium">{m.workspace.name}</span>
                <span className="text-xs text-text-dim">{ROLE_LABEL[m.role]}</span>
              </button>
            </li>
          ))}
        </ul>
      </Details>
      <div className="min-w-0 flex-1 sm:max-w-64">
        <label className="sr-only" htmlFor="cliente-attivo">
          Cliente attivo
        </label>
        <Select
          id="cliente-attivo"
          className="h-9 text-xs max-sm:h-11"
          value={clientId ?? ''}
          onChange={(e) => setClientId(e.target.value || null)}
        >
          <option value="">Tutti i clienti</option>
          {(clients.data ?? []).map((c) => (
            <option key={c.client.id} value={c.client.id}>
              {c.client.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="ml-auto flex items-center gap-2">
        <Details
          align="end"
          label="Menu persona"
          trigger={
            <button
              type="button"
              className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full"
            >
              <PersonAvatar
                name={session?.displayName ?? '?'}
                color={session?.avatarColor}
                size={34}
                online
              />
            </button>
          }
        >
          <p className="font-semibold">{session?.displayName}</p>
          <p className="text-xs text-text-dim">
            {session?.email} · {role ? ROLE_LABEL[role] : ''}
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <Button size="sm" onClick={() => router.push('/workspace')}>
              Scegli un altro workspace
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await signOut();
                router.replace('/login');
              }}
            >
              Esci
            </Button>
          </div>
        </Details>
      </div>
    </header>
  );
}
