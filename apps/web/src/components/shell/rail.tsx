'use client';

import { cn, Details } from '@hq/ui';
import { SquaresFour } from '@phosphor-icons/react';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useApp } from '@/lib/app-context';
import { Logo } from '../logo';
import { NAV_GROUP_LABEL, type NavGroup, type NavItem, navFor } from '../nav';
import { usePendingCount } from './counts';
import { NavLink, NavPending } from './nav-link';

const isOn = (pathname: string, n: NavItem) => pathname === n.href || pathname.startsWith(`${n.href}/`);
const OTHERS: NavGroup[] = ['lavoro', 'collegamenti', 'persone'];

/** Barra a sinistra (computer): le cinque schermate di ogni giorno, e "Altro" con tutto il resto. */
export function Rail() {
  const pathname = usePathname();
  const pending = usePendingCount();
  const app = useApp();
  const items = navFor(app.session, app.role);
  const daily = items.filter((n) => n.group === 'ogni-giorno');
  const others = items.filter((n) => n.group !== 'ogni-giorno');
  const [open, setOpen] = useState(false);
  const other = others.find((n) => isOn(pathname, n));
  return (
    <nav
      aria-label="Principale"
      className="glass pointer-events-auto relative z-20 hidden h-full flex-col items-center rounded-lastra py-3 md:row-span-2 md:flex"
    >
      <NavLink href="/caverna" className="mb-4 rounded-[12px]" aria-label="HQ Lab, vai alla Caverna">
        <Logo compact />
      </NavLink>
      <ul className="flex w-full flex-col gap-1 px-1.5">
        {daily.map((n) => {
          const on = isOn(pathname, n);
          const Icon = n.icon;
          return (
            <li key={n.href}>
              <NavLink
                href={n.href}
                data-guida={n.href.slice(1)}
                aria-current={on ? 'page' : undefined}
                className={railItem}
              >
                <NavPending />
                <span className="relative">
                  <Icon size={23} weight={on ? 'fill' : 'regular'} aria-hidden />
                  {n.href === '/approvazioni' && pending > 0 ? (
                    <span className="num absolute -right-3 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-signal px-1 text-[10px] font-bold text-signal-ink">
                      {pending}
                      <span className="sr-only"> in attesa</span>
                    </span>
                  ) : null}
                </span>
                {n.label}
              </NavLink>
            </li>
          );
        })}
      </ul>
      <div className="mt-1 w-full px-1.5">
        <Details
          side="right"
          align="start"
          label={other ? `Altre schermate (ora ${other.label})` : 'Altre schermate'}
          open={open}
          onOpenChange={setOpen}
          className="w-[340px] p-2"
          trigger={
            <button type="button" data-on={other ? '' : undefined} className={cn(railItem, 'w-full')}>
              <SquaresFour size={23} weight={other ? 'fill' : 'regular'} aria-hidden />
              {other && other.label.length <= 12 ? other.label : 'Altro'}
            </button>
          }
        >
          <OtherPages items={others} pathname={pathname} onGo={() => setOpen(false)} />
        </Details>
      </div>
    </nav>
  );
}

const railItem =
  'relative flex h-[58px] flex-col items-center justify-center gap-1 rounded-[16px] text-[10.5px] font-medium leading-none tracking-[-0.01em] text-text-dim transition-colors duration-200 hover:bg-surface-3/50 hover:text-text aria-[current=page]:bg-surface-3 aria-[current=page]:text-text data-[on]:bg-surface-3 data-[on]:text-text';

/** Tutte le altre schermate, divise per argomento, con mezza riga che dice cosa ci si trova. */
export function OtherPages({
  items,
  pathname,
  onGo,
}: {
  items: NavItem[];
  pathname: string;
  onGo: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {OTHERS.map((g) => {
        const list = items.filter((n) => n.group === g);
        if (list.length === 0) return null;
        return (
          <section key={g} aria-label={NAV_GROUP_LABEL[g]}>
            <h2 className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-text-faint">{NAV_GROUP_LABEL[g]}</h2>
            <ul>
              {list.map((n) => {
                const Icon = n.icon;
                return (
                  <li key={n.href}>
                    <NavLink
                      href={n.href}
                      onClick={onGo}
                      aria-current={isOn(pathname, n) ? 'page' : undefined}
                      className="flex min-h-11 items-center gap-3 rounded-ctl px-2.5 py-1.5 transition-colors hover:bg-surface-3/70 aria-[current=page]:bg-surface-3"
                    >
                      <Icon size={20} aria-hidden className="shrink-0 text-text-dim" />
                      <span className="min-w-0 leading-tight">
                        <span className="block text-sm font-semibold text-text">{n.label}</span>
                        <span className="block text-xs text-text-dim">{n.hint}</span>
                      </span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
