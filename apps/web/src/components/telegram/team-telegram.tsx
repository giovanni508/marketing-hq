'use client';

import { Button, EmptyState, Panel, PanelHeader, PersonAvatar, StatusLight } from '@hq/ui';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { TelegramCodeView, TelegramLinkView, TelegramMemberLinkView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateTime, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { CodeCard } from './code-card';
import { forgetCode, rememberCode } from './code-store';
import { ConfirmButton } from './confirm-button';

const STEPS = [
  'Genera il codice qui sotto: vale 15 minuti e una volta sola.',
  'Apri il link, oppure scrivi il comando al bot di HQ Lab in privato.',
  'Torna qui: compare «Collegato». Da quel momento gli ordini partono a tuo nome.',
];

/** Sezione "Telegram" della pagina Team: il mio collegamento e, per il Capo, quello di tutti. */
export function TeamTelegram({ isCapo }: { isCapo: boolean }) {
  const { workspaceId } = useApp();
  const q = useQuery(
    workspaceId,
    ['telegram'],
    async (d) => {
      const ws = workspaceId as string;
      const [mine, all] = await Promise.all([d.getMyTelegramLink(ws), d.listTelegramLinks(ws)]);
      return { mine, all };
    },
    [workspaceId],
  );
  return (
    <Boundary q={q} errorTitle="Non riesco a caricare Telegram" skeleton={<SkeletonRows n={1} h="h-40" />}>
      {({ mine, all }) => (
        <div className="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-2">
          <MyLink link={mine} refresh={q.refresh} />
          {isCapo ? <AllLinks links={all} refresh={q.refresh} /> : null}
        </div>
      )}
    </Boundary>
  );
}

function MyLink({ link, refresh }: { link: TelegramLinkView; refresh: () => Promise<boolean> }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId, session } = useApp();
  const [code, setCode] = useState<TelegramCodeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // il codice è servito: la persona (o il telefono nuovo) adesso è collegata
  useEffect(() => {
    if (link.linkedAt) setCode(null);
  }, [link.linkedAt]);

  async function generate() {
    if (!workspaceId) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await ds.createTelegramUserCode(workspaceId);
      setCode(c);
      rememberCode({ kind: 'user', command: c.command, expiresAt: c.expiresAt });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Non riesco a generare il codice.');
    } finally {
      setBusy(false);
    }
  }
  async function unlink() {
    if (!workspaceId) return;
    try {
      await ds.unlinkMyTelegram(workspaceId);
      setCode(null);
      forgetCode();
      toast('Telegram scollegato.', 'ok');
      await refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a scollegare.', 'error');
    }
  }

  return (
    <Panel>
      <PanelHeader
        title="Il mio Telegram"
        aside={
          <span className="flex items-center gap-1.5">
            <StatusLight light={link.linked ? 'green' : 'grey'} size={9} />
            {link.linked ? 'Collegato' : 'Non collegato'}
          </span>
        }
      />
      <div className="flex flex-col gap-4 p-4">
        <p className="max-w-[62ch] text-sm text-text-dim">
          Collegando Telegram puoi mandare ordini a Zeno dal telefono, con un vocale nel gruppo di un cliente.
          Gli ordini partono a tuo nome e con i tuoi permessi.
        </p>
        {link.linked ? (
          <div className="rounded-ctl border border-line bg-surface-2 p-3">
            <p className="text-sm">
              Collegato come{' '}
              <strong className="font-semibold">
                {link.telegramUsername
                  ? `@${link.telegramUsername}`
                  : (link.telegramFirstName ?? 'il tuo account')}
              </strong>
              {link.linkedAt ? <span className="text-text-dim"> dal {dateTime(link.linkedAt)}</span> : null}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ConfirmButton label="Scollega" question="Scollego il tuo Telegram?" onConfirm={unlink} />
              {link.canLink && !code ? (
                <Button size="sm" onClick={generate} disabled={busy}>
                  {busy ? <WorkOrb /> : null}
                  Cambia telefono
                </Button>
              ) : null}
            </div>
          </div>
        ) : !link.canLink ? (
          <p
            role="status"
            className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm text-text-dim"
          >
            Con il ruolo Viewer non puoi collegare Telegram: serve un ruolo che opera sui clienti.
          </p>
        ) : link.botUsername == null ? (
          <EmptyState
            title="Il bot non è ancora configurato"
            description="Appena il bot di HQ Lab è attivo, qui compare il link per collegarti."
          />
        ) : (
          <>
            <ol className="flex flex-col gap-2 text-sm">
              {STEPS.map((s, i) => (
                <li key={s} className="flex items-start gap-3">
                  <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-xs font-bold">
                    {i + 1}
                  </span>
                  <span className="pt-0.5">{s}</span>
                </li>
              ))}
            </ol>
            {!code ? (
              <div>
                <Button variant="primary" onClick={generate} disabled={busy}>
                  {busy ? <WorkOrb /> : <PaperPlaneTilt size={16} aria-hidden />}
                  {busy ? 'Genero…' : 'Genera il codice'}
                </Button>
              </div>
            ) : null}
          </>
        )}
        {err ? (
          <p role="alert" className="text-sm text-bad">
            {err}
          </p>
        ) : null}
        {code && link.canLink ? (
          <CodeCard code={code} where="in privato al bot" onExpired={generate} />
        ) : null}
        {/* fuori dalla simulazione la pagina Telefono non c'è (come la sua voce nel menu) */}
        {session?.simulated ? (
          <p className="text-xs text-text-faint">
            Vuoi provare senza Telegram vero?{' '}
            <Link
              href="/telefono"
              className="underline underline-offset-4 hover:text-text max-md:inline-flex max-md:min-h-11 max-md:items-center"
            >
              Apri il telefono simulato
            </Link>
            .
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

function AllLinks({ links, refresh }: { links: TelegramMemberLinkView[]; refresh: () => Promise<boolean> }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const now = useNow();
  async function unlink(m: TelegramMemberLinkView) {
    if (!workspaceId) return;
    try {
      await ds.unlinkTelegramMember(workspaceId, m.userId);
      toast(`Telegram di ${m.displayName} scollegato.`, 'ok');
      await refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a scollegare.', 'error');
    }
  }
  return (
    <Panel>
      <PanelHeader title="Telegram del team" aside={<span className="num">{links.length}</span>} />
      {links.length === 0 ? (
        <div className="p-4">
          <EmptyState
            title="Nessuno ha ancora collegato Telegram"
            description="Ognuno genera il proprio codice dalla sezione «Il mio Telegram»."
          />
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-line px-4">
          {links.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
              <PersonAvatar name={m.displayName} size={32} />
              <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-sm font-semibold">{m.displayName}</p>
                <p className="truncate text-xs text-text-dim">
                  {m.telegramUsername ? `@${m.telegramUsername}` : 'Account senza nome utente'}
                  {m.lastSeenAt ? `, visto ${relTime(m.lastSeenAt, now)}` : ''}
                </p>
              </div>
              {m.canUnlink ? (
                <ConfirmButton
                  label="Scollega"
                  ariaLabel={`Scollega Telegram di ${m.displayName}`}
                  question={`Scollego ${m.displayName.split(' ')[0]}?`}
                  onConfirm={() => unlink(m)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-4 py-3 text-xs text-text-faint">
        Telefono perso? Scollega la persona: i suoi pulsanti nei gruppi smettono subito di funzionare.
      </p>
    </Panel>
  );
}
