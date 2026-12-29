'use client';

import { CLASSIFICATION_AUTO_APPLY_THRESHOLD } from '@hq/core/browser';
import { AgentAvatar, Badge, Button, buttonClass, PageTitle, Sheet, TabPanel, Tabs } from '@hq/ui';
import { ArrowSquareOut, ChatCircleDots, GearSix, PencilSimple, Play } from '@phosphor-icons/react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ClientActivityPanel } from '@/components/client-activity';
import { CreatedNotice } from '@/components/client-form';
import { Boundary } from '@/components/common';
import { HistoryPanel } from '@/components/history-import/history-panel';
import { MemoryList } from '@/components/memory-list';
import { useDock } from '@/components/shell/dock-context';
import { PlanColumn } from '@/components/social/plan-column';
import { planNeedsYou, useSocial } from '@/components/social/use-social';
import { useQuery } from '@/data/provider';
import { type ClientDetail, DataError } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { channelOfClient } from '@/lib/chat';
import { CLIENT_STATUS_LABEL } from '@/lib/fmt';
import { useMediaQuery } from '@/lib/hooks';
import { ClientMark, ClientPageSkeleton } from '../_ui';
import { AgentsSection } from './agenti';
import { Impostazioni } from './impostazioni';
import { Panoramica } from './panoramica';
import { Profilo } from './profilo';
import { Social } from './social';

const SECTIONS = ['panoramica', 'profilo', 'social', 'agenti', 'memoria', 'storico', 'impostazioni'];

export default function ClienteDetail() {
  const { slug } = useParams<{ slug: string }>();
  const { workspaceId } = useApp();
  // la sezione aperta è nell'indirizzo: un collegamento apre quella giusta, e «indietro» ci torna
  const asked = useSearchParams().get('scheda');
  const tab = asked && SECTIONS.includes(asked) ? asked : 'panoramica';
  const setTab = (t: string) =>
    window.history.replaceState(null, '', `/clienti/${slug}${t === 'panoramica' ? '' : `?scheda=${t}`}`);
  const q = useQuery(
    workspaceId,
    ['clients', 'agents', 'connectors', 'presence'],
    (d) => d.getClientDetail(workspaceId as string, slug),
    [workspaceId, slug],
  );
  // riprovare non serve: si dice cosa può essere successo e si torna all'elenco
  if (q.error instanceof DataError && q.error.code === 'not_found')
    return (
      <>
        <PageTitle
          title="Cliente non trovato"
          subtitle="L'indirizzo non è giusto, oppure il cliente sta in un altro workspace."
        />
        <Link href="/clienti" className={buttonClass('primary', 'md', 'max-md:min-h-11')}>
          Torna ai clienti
        </Link>
      </>
    );
  return (
    <>
      {q.error || !q.data ? <h1 className="sr-only">Scheda cliente</h1> : null}
      <Boundary q={q} errorTitle="Non riesco ad aprire la scheda cliente" skeleton={<ClientPageSkeleton />}>
        {(d) => (
          <Scheda key={d.client.id} d={d} tab={tab} setTab={setTab} refresh={q.refresh} reload={q.reload} />
        )}
      </Boundary>
    </>
  );
}

function Scheda({
  d,
  tab,
  setTab,
  refresh,
  reload,
}: {
  d: ClientDetail;
  tab: string;
  setTab: (t: string) => void;
  refresh: () => Promise<boolean>;
  reload: () => void;
}) {
  const { workspaceId } = useApp();
  const social = useSocial(d, refresh);
  const tabs = useRef<HTMLDivElement>(null);
  // chi arriva da un pulsante lontano dalle schede deve vedere subito dove è finito: la sezione sale in cima e il
  // fuoco passa alla sua linguetta (sul telefono può essere fuori dalla striscia)
  const jump = (t: string) => {
    setTab(t);
    requestAnimationFrame(() => {
      const on = tabs.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      on?.focus({ preventScroll: true });
      on?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      tabs.current?.scrollIntoView({ block: 'start' });
    });
  };
  // da un collegamento a una sezione si arriva lì: sul telefono l'intestazione del cliente riempie lo schermo
  const [linked] = useState(tab !== 'panoramica');
  useEffect(() => {
    if (!linked || !window.matchMedia('(max-width: 767px)').matches) return;
    tabs.current
      ?.querySelector('[role="tab"][data-state="active"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    tabs.current?.scrollIntoView({ block: 'start' });
  }, [linked]);
  return (
    // il piano editoriale è il centro del lavoro su un cliente: sta a sinistra, sempre aperto (decisione 584). Dove non
    // c'è posto per due colonne viene subito dopo il nome.
    <div className="@container/cliente">
      <div className="grid grid-cols-1 gap-x-5 @[45rem]:grid-cols-[clamp(18.5rem,40cqw,28rem)_minmax(0,1fr)] @[45rem]:grid-rows-[auto_1fr]">
        <div className="@container min-w-0 @[45rem]:col-start-2">
          <Header d={d} onTab={jump} quiet={planNeedsYou(social)} />
          <CreatedNotice d={d} />
          <ClientActivityPanel workspaceId={workspaceId} clientId={d.client.id} />
        </div>
        <PlanColumn
          s={social}
          manage={tab === 'social'}
          onManage={() => jump('social')}
          className="mb-5 self-start @[45rem]:sticky @[45rem]:top-7 @[45rem]:col-start-1 @[45rem]:row-span-2 @[45rem]:row-start-1 @[45rem]:mb-0 @[45rem]:max-h-[calc(100dvh-8.75rem)]"
        />
        <div ref={tabs} className="@container min-w-0 scroll-mt-20 md:scroll-mt-4 @[45rem]:col-start-2">
          <Tabs
            label="Sezioni della scheda"
            value={tab}
            onValueChange={setTab}
            tabs={[
              { value: 'panoramica', label: 'Panoramica' },
              { value: 'profilo', label: 'Profilo' },
              { value: 'social', label: 'Social' },
              { value: 'agenti', label: 'Agenti', count: d.agents.filter((a) => a.enabled).length },
              { value: 'memoria', label: 'Memoria', count: d.memory.length },
              { value: 'storico', label: 'Storico' },
              { value: 'impostazioni', label: 'Impostazioni' },
            ]}
          >
            <TabPanel value="panoramica" className="rounded-card">
              <Panoramica d={d} onTab={jump} refresh={refresh} />
            </TabPanel>
            <TabPanel value="profilo" className="rounded-card">
              <Profilo d={d} />
            </TabPanel>
            <TabPanel value="social" className="rounded-card">
              <h2 className="sr-only">Social di {d.client.name}</h2>
              <Social d={d} s={social} refresh={refresh} />
            </TabPanel>
            <TabPanel value="agenti" className="rounded-card">
              <h2 className="sr-only">Agenti di {d.client.name}</h2>
              <AgentsSection d={d} refresh={refresh} />
            </TabPanel>
            <TabPanel value="memoria" className="rounded-card">
              <h2 className="sr-only">Memoria di {d.client.name}</h2>
              <MemoryList
                entries={d.memory}
                empty="Ancora nessuna voce per questo cliente. Compariranno dopo le prime run."
              />
            </TabPanel>
            <TabPanel value="storico" className="rounded-card">
              <HistoryPanel clientId={d.client.id} clientName={d.client.name} />
            </TabPanel>
            <TabPanel value="impostazioni" className="rounded-card">
              <Impostazioni d={d} onChange={reload} refresh={refresh} />
            </TabPanel>
          </Tabs>
        </div>
      </div>
      {social.sheet}
    </div>
  );
}

/** Chi è il cliente e le tre cose che si fanno da qui. Chi non ci può lavorare lo legge subito, prima di provarci. */
function Header({
  d,
  onTab,
  quiet,
}: {
  d: ClientDetail;
  onTab: (t: string) => void;
  /** Nel piano c'è già il pulsante di ciò che tocca fare: qui non ce n'è un secondo dello stesso colore. */
  quiet: boolean;
}) {
  const { role, setClientId } = useApp();
  const router = useRouter();
  const dock = useDock();
  const phone = useMediaQuery('(max-width: 767px)');
  const [launch, setLaunch] = useState(false);
  const launchButton = useRef<HTMLButtonElement>(null);
  const c = d.client;
  const ready = d.agents.filter((a) => a.enabled && a.entry.phase1 === 'active');

  /** Il foglio non ridà il fuoco da solo: chi lo chiude si ritrova sul pulsante da cui era partito. */
  function toggleLaunch(open: boolean) {
    setLaunch(open);
    if (!open) requestAnimationFrame(() => launchButton.current?.focus({ preventScroll: true }));
  }

  /** La chat segue il cliente scelto in alto: scegliendolo si apre il suo canale. */
  function openChat() {
    setClientId(c.id);
    if (phone) return router.push(`/chat?canale=${channelOfClient(c.id)}`);
    dock.setMode('messaggio');
    dock.setOpen(true);
  }

  return (
    <header className="mb-4 flex flex-col gap-4 @5xl:flex-row @5xl:items-start @5xl:justify-between">
      <div className="flex min-w-0 items-start gap-4">
        <ClientMark name={c.name} className="h-16 w-16 text-xl" />
        <div className="min-w-0">
          <h1 className="font-display text-[1.7rem] leading-[1.08] text-text [overflow-wrap:anywhere] @xl:text-[2.1rem]">
            {c.name}
          </h1>
          {c.description ? (
            <p className="mt-1.5 line-clamp-3 max-w-[60ch] text-sm text-text-dim">{c.description}</p>
          ) : null}
          <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-text-dim">
            <Badge color={c.status === 'active' ? 'var(--color-ok)' : undefined}>
              {CLIENT_STATUS_LABEL[c.status]}
            </Badge>
            {d.sectors.length === 0 ? <span>Settore da definire</span> : null}
            {d.sectors.map((s) => (
              <span key={s.sector.id}>
                {s.sector.name}
                {s.confidence < CLASSIFICATION_AUTO_APPLY_THRESHOLD || !s.confirmed ? ' (da confermare)' : ''}
              </span>
            ))}
            {c.website ? (
              <a
                href={c.website}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-6 items-center gap-1 underline underline-offset-4 hover:text-text max-md:min-h-11"
              >
                Sito del cliente
                <ArrowSquareOut size={13} aria-hidden />
              </a>
            ) : null}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-2">
        <div className="grid grid-cols-2 gap-2 @md:flex">
          {d.canEdit ? (
            <Button
              ref={launchButton}
              variant={quiet ? 'secondary' : 'primary'}
              size="lg"
              className="col-span-2 @max-xl:px-3 @max-xl:text-sm"
              onClick={() => setLaunch(true)}
            >
              <Play size={17} weight="fill" aria-hidden />
              Lancia un agente
            </Button>
          ) : null}
          <Button size="lg" className="@max-xl:px-3 @max-xl:text-sm" onClick={openChat}>
            <ChatCircleDots size={18} aria-hidden />
            Apri la chat
          </Button>
          <Button size="lg" className="@max-xl:px-3 @max-xl:text-sm" onClick={() => onTab('impostazioni')}>
            {d.canEdit ? <PencilSimple size={18} aria-hidden /> : <GearSix size={18} aria-hidden />}
            {d.canEdit ? 'Modifica' : 'Impostazioni'}
          </Button>
        </div>
        {d.canEdit ? null : (
          <p className="max-w-[46ch] text-[13px] text-text-dim">
            {role === 'viewer'
              ? 'Sei in sola lettura: per lanciare agenti o cambiare qualcosa chiedi al Capo.'
              : 'Non segui questo cliente, quindi puoi solo guardare. Per lavorarci chiedi al Capo di assegnartelo.'}
          </p>
        )}
      </div>

      <Sheet
        open={launch}
        onOpenChange={toggleLaunch}
        title="Lancia un agente"
        description={`Scegli chi lavora per ${c.name}. Si apre la sua postazione, dove premi Lancia.`}
      >
        {ready.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-text-dim">
              Per questo cliente non c'è nessun agente acceso.
              {d.canToggle ? null : ' Li accende il Capo o il Manager che lo segue.'}
            </p>
            {d.canToggle ? (
              <Button
                variant="primary"
                className="max-md:h-11"
                onClick={() => {
                  setLaunch(false);
                  onTab('agenti');
                }}
              >
                Accendi gli agenti
              </Button>
            ) : null}
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {ready.map(({ entry: e, warnings }) => (
              <li key={e.slug}>
                <Link
                  href={`/agenti/${e.slug}`}
                  onClick={() => setClientId(c.id)}
                  className="flex items-center gap-3 rounded-card border border-line bg-surface-3/20 p-3 transition-colors hover:border-line-strong hover:bg-surface-3/50"
                >
                  <AgentAvatar name={e.name} color={e.color} size={44} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-text">{e.name}</span>
                    <span className="block text-[13px] leading-snug text-text-dim">{e.role}</span>
                    {warnings.length > 0 ? (
                      <span className="mt-0.5 block text-[13px] leading-snug text-warn">
                        Manca un collegamento
                      </span>
                    ) : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {ready.length > 0 && d.canToggle ? (
          <Button
            variant="ghost"
            className="max-md:min-h-11"
            onClick={() => {
              setLaunch(false);
              onTab('agenti');
            }}
          >
            Accendi o spegni gli agenti
          </Button>
        ) : null}
      </Sheet>
    </header>
  );
}
