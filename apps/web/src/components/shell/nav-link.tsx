'use client';

import { Spinner } from '@hq/ui';
import Link, { useLinkStatus } from 'next/link';
import type { ComponentProps } from 'react';
import { useDataSource } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { warmRoute } from './warm-routes';

/** Voce di menu: quando il puntatore o il focus ci arriva sopra, legge già i dati della schermata che apre. */
export function NavLink({
  href,
  onPointerEnter,
  onFocus,
  ...props
}: ComponentProps<typeof Link> & { href: string }) {
  const ds = useDataSource();
  const { workspaceId, clientId } = useApp();
  return (
    <Link
      href={href}
      onPointerEnter={(e) => {
        warmRoute(ds, href, workspaceId, clientId);
        onPointerEnter?.(e);
      }}
      onFocus={(e) => {
        warmRoute(ds, href, workspaceId, clientId);
        onFocus?.(e);
      }}
      {...props}
    />
  );
}

/**
 * Dentro un `Link`: se la schermata nuova ci mette più di un attimo, un anello sull'icona dice che il clic è arrivato.
 * Una navigazione veloce non lo mostra.
 */
export function NavPending() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      data-pending={pending ? '' : undefined}
      className="pointer-events-none absolute inset-0 grid place-items-center rounded-[inherit] bg-cave/70 text-text opacity-0 transition-opacity delay-200 duration-150 data-[pending]:opacity-100"
    >
      <Spinner size={16} />
    </span>
  );
}
