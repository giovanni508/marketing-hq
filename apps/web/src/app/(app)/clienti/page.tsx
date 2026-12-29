'use client';

import { buildSectorTree } from '@hq/core/browser';
import {
  Badge,
  Button,
  buttonClass,
  cn,
  EmptyState,
  PageTitle,
  PersonAvatar,
  Select,
  Skeleton,
} from '@hq/ui';
import { CaretRight, Check, Plus } from '@phosphor-icons/react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ClientActivityChip, ClientStopControl, useClientProcesses } from '@/components/client-activity';
import { Boundary } from '@/components/common';
import { WorkOrb } from '@/components/work-orb';
import { useQuery } from '@/data/provider';
import type { ClientSummary, DraftView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import type { ClientProcess } from '@/lib/client-activity';
import { CLIENT_STATUS_LABEL } from '@/lib/fmt';
import { planLine } from '@/lib/piano-clienti';
import { TONE_COLOR } from '@/lib/social-mese';
import { ClientMark } from './_ui';
import { PlansNotice } from './piani';

/** Sotto questo numero di clienti cercare e filtrare è solo rumore. */
const FILTERS_FROM = 5;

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
  // con le bozze si muove anche il piano di ogni cliente; non a ogni passo di una run: qui si leggono tutti i clienti
  const q = useQuery(
    workspaceId,
    ['clients', 'settings', 'drafts'],
    (d) => d.listClients(workspaceId as string),
    [workspaceId],
  );
  const sectors = useQuery(workspaceId, [], (d) => d.listSectors(workspaceId as string), [workspaceId]);
  const team = useQuery(workspaceId, ['settings'], (d) => d.getTeam(workspaceId as string), [workspaceId]);
  const drafts = useQuery(workspaceId, ['drafts'], (d) => d.listDrafts(workspaceId as string), [workspaceId]);
  const { by: processes, q: runs } = useClientProcesses(workspaceId);
  const [sector, setSector] = useState('');
  const [person, setPerson] = useState('');
  const [text, setText] = useState('');
  const filtering = !!(sector || person || text);

  const pending = useMemo(() => {
    const by = new Map<Id, DraftView[]>();
    for (const v of drafts.data ?? []) {
      if (v.draft.status !== 'pending' || !v.draft.clientId) continue;
      by.set(v.draft.clientId, [...(by.get(v.draft.clientId) ?? []), v]);
    }
    return by;
  }, [drafts.data]);
  const tree = useMemo(() => buildSectorTree(sectors.data ?? []), [sectors.data]);
  const list = useMemo(() => {
    const t = text.trim().toLowerCase();
    // prima chi aspetta te, poi chi ha un agente al lavoro, poi gli altri
    const rank = (c: ClientSummary) =>
      pending.get(c.client.id)?.some((v) => v.canDecide) ? 0 : processes.has(c.client.id) ? 1 : 2;
    return (q.data ?? [])
      .filter(
        (c) =>
          (!sector || c.sectors.some((s) => s.id === sector || s.parentId === sector)) &&
          (!person || c.assignees.some((a) => a.userId === person)) &&
          (!t || c.client.name.toLowerCase().includes(t)),
      )
      .sort((a, b) => rank(a) - rank(b));
  }, [q.data, sector, person, text, pending, processes]);

  // «Niente in corso» si dice solo quando bozze e lavori sono arrivati davvero
  const known = !!drafts.data && !!runs.data;
  const blind = !!drafts.error || !!runs.error;
  const waiting = [...pending.values()].flat().filter((v) => v.canDecide).length;
  const total = q.data?.length ?? 0;
  const summary = q.data?.length ? (
    <>
      {/* al telefono su due righe: così «Nuovo cliente» resta accanto al titolo */}
      <span className="max-md:block">{total === 1 ? '1 cliente.' : `${total} clienti.`}</span>{' '}
      {waiting > 0 ? (
        <span className="font-semibold text-signal">
          {waiting === 1 ? '1 bozza aspetta il tuo ok.' : `${waiting} bozze aspettano il tuo ok.`}
        </span>
      ) : null}
    </>
  ) : undefined;

  return (
    <>
      <PageTitle
        title="Clienti"
        subtitle={summary}
        // a elenco vuoto lo stesso pulsante è già nel riquadro qui sotto
        actions={canCreate && q.data?.length !== 0 ? newClient : undefined}
      />
      {total >= FILTERS_FROM || filtering ? (
        <div
          className={cn(
            'mb-4 grid grid-cols-2 gap-2.5',
            filtering
              ? '@xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto]'
              : '@xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]',
          )}
        >
          <div className="col-span-2 @xl:col-span-1">
            <label htmlFor="cerca" className="sr-only">
              Cerca un cliente
            </label>
            <input
              id="cerca"
              type="search"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Cerca per nome"
              className="h-10 w-full rounded-ctl border border-line bg-cave-deep/60 px-3 text-sm placeholder:text-text-faint max-md:h-11"
            />
          </div>
          <div>
            <label htmlFor="f-settore" className="sr-only">
              Filtra per settore
            </label>
            <Select
              id="f-settore"
              className="max-md:h-11"
              value={sector}
              onChange={(e) => setSector(e.target.value)}
            >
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
            <Select
              id="f-persona"
              className="max-md:h-11"
              value={person}
              onChange={(e) => setPerson(e.target.value)}
            >
              <option value="">Tutte le persone</option>
              {(team.data?.members ?? []).map((m) => (
                <option key={m.member.userId} value={m.member.userId}>
                  {m.member.displayName}
                </option>
              ))}
            </Select>
          </div>
          {filtering ? (
            <Button
              variant="ghost"
              className="col-span-2 max-md:h-11 @xl:col-span-1"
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
      ) : null}

      <Boundary
        q={q}
        errorTitle="Non riesco a caricare i clienti"
        skeleton={
          <div className="flex flex-col gap-3">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        }
      >
        {(all) =>
          all.length === 0 ? (
            <EmptyState
              title="Nessun cliente in questo workspace"
              description={
                canCreate
                  ? 'Crea il primo cliente: basta il nome. Account, cartelle e persone li aggiungi anche dopo.'
                  : 'Chiedi al Capo o a un Manager di creare il primo cliente: poi ti assegneranno.'
              }
              action={canCreate ? newClient : undefined}
            />
          ) : list.length === 0 ? (
            <EmptyState
              title="Nessun cliente corrisponde ai filtri"
              description="Prova un altro nome, settore o persona."
            />
          ) : (
            <>
              {blind ? (
                <div
                  role="alert"
                  className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-ctl border border-bad/40 bg-bad-surface px-3.5 py-2.5 text-sm text-bad-text"
                >
                  <p className="min-w-0 flex-1 basis-60">
                    Non riesco a leggere bozze e lavori in corso: qui sotto potrebbe mancare qualcosa.
                  </p>
                  <Button
                    size="sm"
                    className="max-md:h-11"
                    onClick={() => {
                      drafts.reload();
                      runs.reload();
                    }}
                  >
                    Riprova
                  </Button>
                </div>
              ) : null}
              <PlansNotice list={all} refresh={q.refresh} />
              <ul
                className="flex flex-col gap-3"
                aria-label={list.length === 1 ? '1 cliente' : `${list.length} clienti`}
              >
                {list.map((c) => (
                  <li key={c.client.id}>
                    <ClientRow
                      c={c}
                      drafts={pending.get(c.client.id) ?? []}
                      processes={processes.get(c.client.id)}
                      now={known ? 'noto' : blind ? 'ignoto' : 'in arrivo'}
                    />
                  </li>
                ))}
              </ul>
            </>
          )
        }
      </Boundary>
    </>
  );
}

/** Cosa manca perché gli agenti possano lavorare per questo cliente. */
function missingOf(c: ClientSummary): string[] {
  return [
    c.driveLinked ? null : 'cartella Drive',
    c.accountsOk ? null : 'account GoHighLevel o Meta',
    c.assignees.length ? null : 'una persona che lo segua',
    c.enabledAgents ? null : 'agenti accesi',
  ].filter((x): x is string => x !== null);
}

/** "Giovanni e Socio Demo", "Giovanni, Socio Demo e altri 2". */
function followers(c: ClientSummary): string {
  const names = c.assignees.map((a) => a.displayName);
  if (names.length <= 2) return names.join(' e ');
  return `${names.slice(0, 2).join(', ')} e ${names.length === 3 ? names[2] : `altri ${names.length - 2}`}`;
}

/** Una riga larga: chi è, cosa succede adesso, cosa manca. Tutta la riga apre la scheda. */
function ClientRow({
  c,
  drafts,
  processes,
  now,
}: {
  c: ClientSummary;
  drafts: DraftView[];
  processes: ClientProcess[] | undefined;
  /** Se bozze e lavori in corso sono stati letti, stanno arrivando o non si riescono a leggere. */
  now: 'noto' | 'in arrivo' | 'ignoto';
}) {
  const { workspaceId, setClientId } = useApp();
  const mine = drafts.filter((v) => v.canDecide);
  const shown = mine.length ? mine : drafts;
  const first = shown[0];
  const missing = missingOf(c);
  const busy = !!processes?.length;
  const plan = c.plan ? planLine(c.plan, c.canStartPlan) : null;
  return (
    <div
      className={cn(
        'group relative grid grid-cols-1 gap-x-6 gap-y-3 rounded-card border bg-surface-3/15 p-4 transition-colors hover:bg-surface-3/40 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_16px] @3xl:items-center',
        'has-[h2_a:focus-visible]:outline-2 has-[h2_a:focus-visible]:outline-offset-2 has-[h2_a:focus-visible]:outline-signal',
        mine.length ? 'border-signal/35' : 'border-line hover:border-line-strong',
      )}
    >
      <div className="flex min-w-0 items-center gap-3.5">
        <ClientMark name={c.client.name} className="h-14 w-14 text-lg" />
        <div className="min-w-0">
          <h2 className="line-clamp-3 font-display text-xl leading-tight text-text [overflow-wrap:anywhere]">
            <Link
              href={`/clienti/${c.client.slug}`}
              className="after:absolute after:inset-0 after:rounded-card focus-visible:outline-none"
            >
              {c.client.name}
            </Link>
          </h2>
          <p className="mt-1 text-[13px] text-text-dim">
            {c.sectors.length ? c.sectors.map((s) => s.name).join(', ') : 'Settore da definire'},{' '}
            <span className="num">{c.enabledAgents}</span>{' '}
            {c.enabledAgents === 1 ? 'agente acceso' : 'agenti accesi'}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 empty:hidden">
            {c.client.status === 'active' ? null : <Badge>{CLIENT_STATUS_LABEL[c.client.status]}</Badge>}
            {c.assignees.length ? (
              <span className="flex min-w-0 items-center gap-2 text-[13px] text-text-dim">
                <span aria-hidden className="flex shrink-0 gap-1">
                  {c.assignees.slice(0, 3).map((a) => (
                    <PersonAvatar key={a.id} name={a.displayName} color={a.avatarColor} size={22} />
                  ))}
                </span>
                <span className="min-w-0">
                  <span className="sr-only">{c.assignees.length === 1 ? 'Lo segue ' : 'Lo seguono '}</span>
                  {followers(c)}
                </span>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-col items-start gap-1.5 text-sm">
        {plan ? (
          <p className="flex items-start gap-2 text-[13px] leading-snug text-text-dim">
            <span
              aria-hidden
              className="mt-[5px] h-2 w-2 shrink-0 rounded-full"
              style={{ background: TONE_COLOR[plan.tone] ?? 'var(--color-off)' }}
            />
            <span>
              <span className="font-semibold text-text">{plan.month}:</span> {plan.text}
            </span>
          </p>
        ) : null}
        {first ? (
          <Link
            href={`/approvazioni?bozza=${encodeURIComponent(first.draft.id)}`}
            onClick={() => setClientId(c.client.id)}
            className={cn(
              'relative inline-flex min-h-9 items-center gap-2 rounded-ctl border px-3 py-1 font-semibold transition-colors max-md:min-h-11',
              mine.length
                ? 'border-signal/45 bg-warn-surface text-signal hover:border-signal'
                : 'border-line bg-surface-3/40 text-text-dim hover:text-text',
            )}
          >
            <span className="num font-display text-lg leading-none">{shown.length}</span>
            {mine.length
              ? shown.length === 1
                ? 'bozza aspetta il tuo ok'
                : 'bozze aspettano il tuo ok'
              : shown.length === 1
                ? 'bozza in attesa di approvazione'
                : 'bozze in attesa di approvazione'}
          </Link>
        ) : null}
        {busy ? (
          <div className="flex max-w-full flex-wrap items-center gap-x-4 gap-y-1.5">
            <ClientActivityChip list={processes} />
            <ClientStopControl workspaceId={workspaceId} clientId={c.client.id} list={processes} />
          </div>
        ) : null}
        {c.research === 'da_confermare' ? (
          <Link
            href={`/clienti/${c.client.slug}`}
            className="relative inline-flex min-h-9 items-center rounded-ctl border border-signal/45 bg-warn-surface px-3 py-1 font-semibold text-signal transition-colors hover:border-signal max-md:min-h-11"
          >
            Dati trovati da confermare
          </Link>
        ) : null}
        {c.research === 'in_corso' ? (
          <p className="flex items-center gap-2 text-[13px] text-live">
            <WorkOrb size={20} state="searching" />
            Cerco i suoi dati
          </p>
        ) : null}
        {!first && !busy && !c.research && now === 'noto' ? (
          <p className="text-[13px] text-text-faint">Niente in corso</p>
        ) : null}
        {!first && !busy && !c.research && now === 'in arrivo' ? <Skeleton className="h-5 w-32" /> : null}
        {missing.length ? (
          <p className="text-[13px] text-text-dim">
            <span className="font-semibold text-text">Manca:</span> {missing.join(', ')}
          </p>
        ) : (
          <p className="flex items-center gap-1.5 text-[13px] text-text-faint">
            <Check size={14} weight="bold" className="text-ok" aria-hidden />
            Drive e account collegati
          </p>
        )}
      </div>

      <CaretRight
        size={16}
        aria-hidden
        className="hidden text-text-faint transition-transform duration-200 ease-out-quart group-hover:translate-x-1 motion-reduce:transition-none @3xl:block"
      />
    </div>
  );
}
