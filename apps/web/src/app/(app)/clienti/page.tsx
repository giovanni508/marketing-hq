'use client';

import { buildSectorTree } from '@hq/core/browser';
import { Badge, Button, buttonClass, EmptyState, PageTitle, PersonAvatar, Select, StatusLight } from '@hq/ui';
import { CaretRight, Plus } from '@phosphor-icons/react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ClientActivityChip, ClientStopControl, useClientProcesses } from '@/components/client-activity';
import { Boundary, SkeletonRows } from '@/components/common';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';

export default function ClientiPage() {
  const { workspaceId, role } = useApp();
  // il Manager che crea è assegnato da sé (decisione 221); Operatore e Viewer non creano clienti
  const canCreate = role === 'capo' || role === 'manager';
  const newClient = (
    <Link href="/clienti/nuovo" className={buttonClass('primary', 'md', 'max-md:min-h-11')}>
      <Plus size={16} weight="bold" aria-hidden />
      Nuovo cliente
    </Link>
  );
  const q = useQuery(workspaceId, ['clients', 'settings'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const sectors = useQuery(workspaceId, [], (d) => d.listSectors(workspaceId as string), [workspaceId]);
  const team = useQuery(workspaceId, ['settings'], (d) => d.getTeam(workspaceId as string), [workspaceId]);
  const processes = useClientProcesses(workspaceId);
  const [sector, setSector] = useState('');
  const [person, setPerson] = useState('');
  const [text, setText] = useState('');

  const tree = useMemo(() => buildSectorTree(sectors.data ?? []), [sectors.data]);
  const list = useMemo(() => {
    const t = text.trim().toLowerCase();
    return (q.data ?? []).filter(
      (c) =>
        (!sector || c.sectors.some((s) => s.id === sector || s.parentId === sector)) &&
        (!person || c.assignees.some((a) => a.userId === person)) &&
        (!t || c.client.name.toLowerCase().includes(t)),
    );
  }, [q.data, sector, person, text]);

  return (
    <>
      <PageTitle
        title="Clienti"
        subtitle="Ogni cliente ha la sua cartella Drive, i suoi account agganciati e gli agenti accesi."
        color="#86bbea"
        actions={canCreate ? newClient : undefined}
      />
      <div className="mb-4 grid gap-2.5 sm:grid-cols-[minmax(0,1.2fr)_1fr_1fr_auto]">
        <div>
          <label htmlFor="cerca" className="sr-only">
            Cerca un cliente
          </label>
          <input
            id="cerca"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Cerca per nome"
            className="h-10 w-full rounded-ink border-2 border-ink bg-cave-deep px-3 text-sm shadow-[inset_0_0_0_1px_var(--color-line)] placeholder:text-text-faint"
          />
        </div>
        <div>
          <label htmlFor="f-settore" className="sr-only">
            Filtra per settore
          </label>
          <Select id="f-settore" value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="">Tutti i settori</option>
            {tree.map((root) => (
              <optgroup key={root.id} label={root.name}>
                <option value={root.id}>Tutto: {root.name}</option>
                {root.children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="f-persona" className="sr-only">
            Filtra per assegnatario
          </label>
          <Select id="f-persona" value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Tutte le persone</option>
            {(team.data?.members ?? []).map((m) => (
              <option key={m.member.userId} value={m.member.userId}>
                {m.member.displayName}
              </option>
            ))}
          </Select>
        </div>
        {sector || person || text ? (
          <Button
            variant="ghost"
            onClick={() => {
              setSector('');
              setPerson('');
              setText('');
            }}
          >
            Azzera i filtri
          </Button>
        ) : null}
      </div>

      <Boundary q={q} skeleton={<SkeletonRows n={5} h="h-20" />} errorTitle="Non riesco a caricare i clienti">
        {(all) =>
          all.length === 0 ? (
            <EmptyState
              title="Nessun cliente in questo workspace"
              description={
                canCreate
                  ? 'Crea il primo cliente: bastano il nome e, se vuoi, il settore. Il resto lo aggiungi dopo.'
                  : 'Chiedi al Capo o a un Manager di creare il primo cliente: poi ti assegneranno.'
              }
              action={canCreate ? newClient : undefined}
            />
          ) : list.length === 0 ? (
            <EmptyState
              title="Nessun cliente corrisponde ai filtri"
              description="Prova un altro settore o un'altra persona."
            />
          ) : (
            <ul className="flex flex-col gap-2.5" aria-label={`${list.length} clienti`}>
              {list.map((c) => (
                <li key={c.client.id}>
                  <Link
                    href={`/clienti/${c.client.slug}`}
                    className="ink-panel group grid items-center gap-x-4 gap-y-2 p-3.5 transition-transform duration-150 ease-out-quart hover:-translate-y-0.5 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto_auto_auto] sm:p-4"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-display text-lg leading-tight">{c.client.name}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-text-dim">
                        {c.client.status === 'onboarding' ? (
                          <Badge color="#f1b855">In onboarding</Badge>
                        ) : null}
                        {c.sectors.length ? (
                          c.sectors.map((s) => <Badge key={s.id}>{s.name}</Badge>)
                        ) : (
                          <span>Settore da definire</span>
                        )}
                      </p>
                      <ClientActivityChip list={processes.get(c.client.id)} />
                    </div>
                    <div className="flex items-center gap-1.5">
                      {c.assignees.length ? (
                        <>
                          <span className="flex -space-x-2">
                            {c.assignees.map((a) => (
                              <PersonAvatar
                                key={a.id}
                                name={a.displayName}
                                color={a.avatarColor}
                                size={26}
                                className="ring-2 ring-surface-1 rounded-full"
                              />
                            ))}
                          </span>
                          <span className="truncate text-xs text-text-dim">
                            {c.assignees.map((a) => a.displayName.split(' ')[0]).join(', ')}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-text-faint">Nessuno assegnato</span>
                      )}
                    </div>
                    <p className="text-xs text-text-dim sm:text-right">
                      <span className="num text-sm font-semibold text-text">{c.enabledAgents}</span> agenti
                      accesi
                    </p>
                    <p className="flex items-center gap-3 text-xs text-text-dim">
                      <span className="flex items-center gap-1.5">
                        <StatusLight light={c.driveLinked ? 'green' : 'grey'} size={9} />
                        Drive
                      </span>
                      <span className="flex items-center gap-1.5">
                        <StatusLight light={c.accountsOk ? 'green' : 'yellow'} size={9} />
                        Account
                      </span>
                    </p>
                    <CaretRight
                      size={16}
                      className="hidden text-text-faint transition-transform group-hover:translate-x-1 sm:block"
                      aria-hidden
                    />
                  </Link>
                  <ClientStopControl
                    workspaceId={workspaceId}
                    clientId={c.client.id}
                    list={processes.get(c.client.id)}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </Boundary>
    </>
  );
}
