'use client';

import { Button, cn, Details, PersonAvatar } from '@hq/ui';
import { Buildings, CaretDown, Check } from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { ROLE_LABEL } from '@/lib/fmt';
import { useTutorial } from '../tutorial/provider';

/** In quale agenzia si sta lavorando, e le altre a cui si può passare. */
export function AgencyMenu({ phone }: { phone?: boolean }) {
  const { workspace, workspaceId, memberships, selectWorkspace } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <Details
      align="start"
      label={`Cambia workspace (ora ${workspace?.name ?? 'nessuno'})`}
      open={open}
      onOpenChange={setOpen}
      className="w-[280px] p-1.5"
      trigger={
        <button
          type="button"
          className="flex h-10 min-w-0 shrink-0 items-center gap-2 rounded-ctl px-3 text-sm font-semibold transition-colors hover:bg-surface-3/60 max-md:h-11 max-md:w-11 max-md:justify-center max-md:px-0"
        >
          {/* telefono: il nome sta nel menu, lo spazio serve al nome del cliente */}
          {phone ? (
            <Buildings size={21} aria-hidden />
          ) : (
            <>
              <span className="max-w-40 truncate">{workspace?.name}</span>
              <CaretDown size={11} weight="bold" aria-hidden className="text-text-faint" />
            </>
          )}
        </button>
      }
    >
      <h2 className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-text-faint">Le tue agenzie</h2>
      <ul>
        {memberships.map((m) => {
          const on = m.workspace.id === workspaceId;
          return (
            <li key={m.workspace.id}>
              <button
                type="button"
                aria-current={on}
                onClick={() => {
                  setOpen(false);
                  selectWorkspace(m.workspace.id);
                  router.push('/caverna');
                }}
                className="flex min-h-11 w-full items-center gap-2.5 rounded-ctl px-2.5 text-left text-sm transition-colors hover:bg-surface-3/70 aria-[current=true]:bg-surface-3"
              >
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate font-semibold">{m.workspace.name}</span>
                  <span className="block text-xs text-text-dim">{ROLE_LABEL[m.role]}</span>
                </span>
                {on ? <Check size={16} weight="bold" aria-hidden className="text-signal" /> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </Details>
  );
}

/** Il cliente su cui si lavora: vale per la Caverna, la chat e gli ordini a Zeno. */
export function ClientPicker({ className }: { className?: string }) {
  const { workspaceId, clientId, setClientId } = useApp();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  return (
    <div className={cn('relative min-w-0', className)}>
      <label className="sr-only" htmlFor="cliente-attivo">
        Cliente attivo
      </label>
      <select
        id="cliente-attivo"
        value={clientId ?? ''}
        onChange={(e) => setClientId(e.target.value || null)}
        className={cn(
          'h-10 w-full cursor-pointer appearance-none truncate rounded-ctl bg-transparent pl-3 pr-8 text-sm font-medium transition-colors hover:bg-surface-3/60 max-md:h-11',
          clientId ? 'text-text' : 'text-text-dim',
        )}
      >
        <option value="" className="bg-surface-2 text-text">
          Tutti i clienti
        </option>
        {(clients.data ?? []).map((c) => (
          <option key={c.client.id} value={c.client.id} className="bg-surface-2 text-text">
            {c.client.name}
          </option>
        ))}
      </select>
      <CaretDown
        size={11}
        weight="bold"
        aria-hidden
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-faint"
      />
    </div>
  );
}

export function PersonMenu() {
  const { session, role, signOut } = useApp();
  const router = useRouter();
  const tutorial = useTutorial();
  const [open, setOpen] = useState(false);
  return (
    <Details
      align="end"
      label="Menu persona"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full max-md:h-11 max-md:w-11"
        >
          <PersonAvatar name={session?.displayName ?? '?'} color={session?.avatarColor} size={34} online />
        </button>
      }
    >
      <p className="font-semibold">{session?.displayName}</p>
      <p className="text-xs text-text-dim [overflow-wrap:anywhere]">{session?.email}</p>
      {role ? <p className="text-xs text-text-dim">{ROLE_LABEL[role]}</p> : null}
      <div className="mt-3.5 flex flex-col gap-2">
        {tutorial ? (
          <Button
            size="sm"
            className="max-md:h-11"
            onClick={() => {
              setOpen(false);
              tutorial.start();
            }}
          >
            Rivedi il tutorial
          </Button>
        ) : null}
        <Button size="sm" className="max-md:h-11" onClick={() => router.push('/workspace')}>
          Scegli un altro workspace
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="max-md:h-11"
          onClick={async () => {
            await signOut();
            router.replace('/login');
          }}
        >
          Esci
        </Button>
      </div>
    </Details>
  );
}
