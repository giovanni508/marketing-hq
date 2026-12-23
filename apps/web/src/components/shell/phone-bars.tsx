'use client';

import { Sheet } from '@hq/ui';
import { DotsThreeOutline, MagnifyingGlass } from '@phosphor-icons/react';
import { usePathname } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { useApp } from '@/lib/app-context';
import { useUnreadTotal } from '../chat/use-chat';
import { ClaudeCodeSheetRow } from '../claude-code/entry';
import { HistorySheet, HistorySheetRow } from '../cronologia';
import { navFor } from '../nav';
import { AgencyMenu, ClientPicker, PersonMenu } from './bar-parts';
import { useCommand } from './command';
import { usePendingCount } from './counts';
import { NavLink, NavPending } from './nav-link';
import { OtherPages } from './rail';
import { ServicesMenu, useServices } from './services';

/** Telefono: una barra sola in alto. Il cliente scelto prende tutto lo spazio che c'è. */
export function PhoneTop() {
  const services = useServices();
  return (
    <header className="glass fixed inset-x-0 top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-0.5 border-x-0 border-t-0 px-1.5 pt-[env(safe-area-inset-top)]">
      <AgencyMenu phone />
      <ClientPicker className="flex-1" />
      <ServicesMenu services={services} phone />
      <PersonMenu />
    </header>
  );
}

const cell =
  'relative flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-ctl text-[10.5px] font-medium leading-none tracking-[-0.01em] text-text-faint aria-[current=page]:text-text';

function Count({ n, children, urgent }: { n: number; urgent?: boolean; children?: ReactNode }) {
  if (n === 0) return null;
  return (
    <span
      className={`num absolute left-1/2 top-1 ml-1 grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold ${urgent ? 'bg-bad text-cave' : 'bg-signal text-signal-ink'}`}
    >
      {n > 99 ? '99+' : n}
      <span className="sr-only"> {children}</span>
    </span>
  );
}

/** Telefono: le cinque schermate di ogni giorno in basso, e il foglio con tutte le altre. */
export function PhoneNav() {
  const pathname = usePathname();
  const pending = usePendingCount();
  const app = useApp();
  const chat = useUnreadTotal(app.workspaceId);
  const { openSearch } = useCommand();
  const [more, setMore] = useState(false);
  const [history, setHistory] = useState(false);
  const items = navFor(app.session, app.role);
  const primary = items.filter((n) => n.primary);
  const rest = items.filter((n) => !n.primary);
  const elsewhere = rest.some((n) => pathname.startsWith(n.href));
  return (
    <>
      <nav
        aria-label="Principale"
        data-mobile-nav
        className="glass fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-x-0 border-b-0 px-1 pb-[env(safe-area-inset-bottom)]"
      >
        {primary.map((n) => {
          const on = pathname.startsWith(n.href);
          const Icon = n.icon;
          return (
            <NavLink
              key={n.href}
              href={n.href}
              data-guida={n.href.slice(1)}
              aria-current={on ? 'page' : undefined}
              className={cell}
            >
              <NavPending />
              <Icon size={23} weight={on ? 'fill' : 'regular'} aria-hidden />
              <span className="max-w-full truncate">{n.short ?? n.label}</span>
              {n.href === '/approvazioni' ? <Count n={pending}>in attesa</Count> : null}
              {n.href === '/chat' ? (
                <Count n={chat.unread} urgent={chat.mentions > 0}>
                  non letti
                </Count>
              ) : null}
            </NavLink>
          );
        })}
        <button
          type="button"
          onClick={() => setMore(true)}
          aria-current={elsewhere ? 'page' : undefined}
          className={cell}
        >
          <DotsThreeOutline size={23} weight={elsewhere ? 'fill' : 'regular'} aria-hidden />
          Altro
        </button>
      </nav>
      <Sheet open={more} onOpenChange={setMore} title="Altre schermate" side="bottom">
        <button
          type="button"
          onClick={() => {
            setMore(false);
            openSearch();
          }}
          className="flex h-12 shrink-0 items-center gap-3 rounded-ctl border border-line bg-cave-deep/60 px-3.5 text-left text-text-faint"
        >
          <MagnifyingGlass size={18} aria-hidden className="shrink-0" />
          <span className="min-w-0 truncate">Cerca clienti, agenti, schermate</span>
        </button>
        <ClaudeCodeSheetRow onGo={() => setMore(false)} />
        <HistorySheetRow
          onOpen={() => {
            setMore(false);
            setHistory(true);
          }}
        />
        <OtherPages items={rest} pathname={pathname} onGo={() => setMore(false)} />
      </Sheet>
      <HistorySheet open={history} onOpenChange={setHistory} />
    </>
  );
}
