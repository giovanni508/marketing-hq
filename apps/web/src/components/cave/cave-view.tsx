'use client';

import { Button, ErrorState, Skeleton, TabPanel, Tabs } from '@hq/ui';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { CaveChatPanel } from '@/components/chat/cave-chat-panel';
import { useChatBubbles, useChatChannels } from '@/components/chat/use-chat';
import { useQuery } from '@/data/provider';
import type { AgentStation } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { useMediaQuery } from '@/lib/hooks';
import { useToast } from '../toast';
import { Cave2D } from './cave-2d';
import { CavePhone } from './cave-phone';
import { Console, Feed, StationCard, TeamOnline, WallTiles } from './hud';
import { buildSlots } from './layout';
import { QUALITY_LABEL, type QualityPref, REASON_TEXT, useCaveMode, useCaveQuality } from './use-cave-mode';

const CaveScene = dynamic(() => import('./cave-scene'), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 grid place-items-center text-sm text-text-dim">Accendo le luci…</div>
  ),
});

export function CaveView() {
  const { workspaceId, clientId, session } = useApp();
  const toast = useToast();
  const { state: modeState, choose, fallback } = useCaveMode();
  const q3d = useCaveQuality();
  const phone = useMediaQuery('(max-width: 767px)');
  const [selected, setSelected] = useState<string | null>(null);
  const [side, setSide] = useState<'chat' | 'attivita'>('chat');
  const bubbles = useChatBubbles(workspaceId);
  const channels = useChatChannels(workspaceId);
  const unread = (channels.data ?? []).reduce((n, c) => n + c.unread, 0);
  const q = useQuery(
    workspaceId,
    ['agents', 'presence', 'activity', 'drafts', 'wall', 'connectors'],
    (d) => d.getCave(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const snap = q.data;
  // mentre il fumetto è visibile l'eroe parla (clip `talking`); lavoro in corso, errori e festeggiamenti restano
  const stations = useMemo<AgentStation[] | undefined>(
    () =>
      snap?.stations.map((s) =>
        bubbles[s.entry.slug] &&
        s.available &&
        (s.state === 'idle' || s.state === 'waiting' || s.state === 'working')
          ? { ...s, state: 'talking' as const }
          : s,
      ),
    [snap, bubbles],
  );
  const sel = useMemo(() => stations?.find((s) => s.entry.slug === selected) ?? null, [stations, selected]);

  if (q.error)
    return <ErrorState title="La Caverna non risponde" description={q.error.message} onRetry={q.reload} />;
  if (!snap || !modeState)
    return (
      <div
        className="flex flex-col gap-4"
        role="status"
        aria-busy="true"
        aria-label="Caricamento della Caverna"
      >
        <div className="grid grid-cols-2 gap-2.5 min-[820px]:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[74px]" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 min-[1360px]:grid-cols-[minmax(0,1fr)_340px]">
          <Skeleton className="h-[560px]" />
          <Skeleton className="h-[560px]" />
        </div>
      </div>
    );

  const mode = phone ? '2d' : modeState.mode;
  const off = snap.offForClient;
  const slots = buildSlots(snap.stations);
  const live = stations ?? snap.stations;
  const card = sel ? (
    <StationCard
      s={sel}
      off={!sel.available || off.includes(sel.entry.slug)}
      onClose={() => setSelected(null)}
    />
  ) : null;
  const reason = phone ? REASON_TEXT.telefono : modeState.reason ? REASON_TEXT[modeState.reason] : null;

  return (
    <div className="flex flex-col gap-4">
      {/* telefono: prima ciò che serve per agire (approvazioni e ordini a Zeno), poi i numeri in striscia */}
      {phone ? <Console snap={snap} /> : null}
      <WallTiles wall={snap.wall} />
      {/* sotto i 1360 px la colonna del team va sotto la scena: tra ~1000 e ~1200 px la scena ha tutta la larghezza */}
      <div className="grid grid-cols-1 gap-4 min-[1360px]:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {mode === '3d' ? (
            <div className="@container relative isolate h-[clamp(500px,calc(100dvh-20.5rem),800px)] overflow-hidden rounded-ink border-2 border-ink bg-cave-deep shadow-ink">
              <CaveScene
                stations={live}
                bubbles={bubbles}
                offForClient={off}
                approvals={snap.approvalsForMe}
                selected={selected}
                onSelect={setSelected}
                wall={snap.wall}
                quality={q3d.quality}
                onDecline={q3d.pref === 'auto' ? q3d.decline : undefined}
                onSlow={
                  modeState.forced || q3d.pref !== 'auto'
                    ? undefined
                    : () => {
                        fallback('lento');
                        toast('Il 3D andava a scatti: sono passato alla vista 2D.', 'info');
                      }
                }
                onLost={() => fallback('perso')}
                onError={() => fallback('scena')}
              />
              <ul className="sr-only" aria-label="Postazioni">
                {slots.map((s) => {
                  const st = live.find((x) => x.entry.slug === s.slug);
                  return (
                    <li key={s.slug}>
                      <button type="button" onClick={() => setSelected(s.slug)}>
                        Seleziona la postazione di {st?.entry.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-center gap-2 sm:inset-x-4 sm:bottom-4">
                <div className="pointer-events-auto w-full max-w-4xl">
                  <Console snap={snap} />
                </div>
              </div>
              {card ? (
                <div className="absolute right-3 top-3 z-10 w-[clamp(15.5rem,46cqw,24rem)] sm:right-4 sm:top-4">
                  {card}
                </div>
              ) : null}
            </div>
          ) : phone ? (
            <CavePhone
              base={snap.stations}
              live={live}
              offForClient={off}
              approvals={snap.approvalsForMe}
              bubbles={bubbles}
              selected={selected}
              onSelect={setSelected}
            />
          ) : (
            <div className="@container relative h-[clamp(500px,calc(100dvh-20.5rem),800px)]">
              <Cave2D
                variant="ring"
                bubbles={bubbles}
                stations={live}
                offForClient={off}
                approvals={snap.approvalsForMe}
                selected={selected}
                onSelect={setSelected}
              >
                <div className="absolute inset-x-3 bottom-3 z-10 flex justify-center sm:inset-x-4 sm:bottom-4">
                  <div className="w-full max-w-4xl">
                    <Console snap={snap} />
                  </div>
                </div>
                {card ? (
                  <div className="absolute right-3 top-3 z-10 w-[clamp(15.5rem,46cqw,24rem)] sm:right-4 sm:top-4">
                    {card}
                  </div>
                ) : null}
              </Cave2D>
            </div>
          )}
          {!phone ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-text-faint">
              <span>
                {reason ? `${reason}.` : 'Vista 3D: clicca una postazione per avvicinarti.'} Le postazioni
                oscurate sono spente per il cliente scelto.
              </span>
              <div className="flex items-center gap-2">
                {mode === '3d' ? (
                  <label className="flex items-center gap-1.5">
                    <span>Qualità 3D</span>
                    <select
                      value={q3d.pref}
                      onChange={(e) => q3d.choose(e.target.value as QualityPref)}
                      className="h-8 rounded-ink border-2 border-ink bg-cave-deep px-2 text-xs text-text"
                    >
                      {(['auto', 'alta', 'media', 'bassa'] as const).map((k) => (
                        <option key={k} value={k}>
                          {k === 'auto'
                            ? `${QUALITY_LABEL.auto} (${QUALITY_LABEL[q3d.quality]})`
                            : QUALITY_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => choose(mode === '3d' ? '2d' : '3d')}>
                  {mode === '3d' ? 'Passa alla vista 2D' : 'Prova la vista 3D'}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="grid min-h-0 grid-cols-1 gap-4 sm:grid-cols-2 min-[1360px]:flex min-[1360px]:max-h-[calc(clamp(500px,calc(100dvh-20.5rem),800px)+2rem)] min-[1360px]:flex-col">
          <TeamOnline team={snap.team} />
          <section
            aria-label="Chat e attività"
            className="ink-panel flex max-h-96 min-h-0 flex-1 flex-col p-3.5 min-[1360px]:max-h-none [&>div]:flex [&>div]:min-h-0 [&>div]:flex-1 [&>div]:flex-col [&_[role=tablist]]:mb-3"
          >
            <Tabs
              label="Chat della squadra o attività"
              value={side}
              onValueChange={(v) => setSide(v as 'chat' | 'attivita')}
              tabs={[
                { value: 'chat', label: 'Chat', ...(unread > 0 ? { count: unread } : {}) },
                { value: 'attivita', label: 'Attività' },
              ]}
            >
              <TabPanel value="chat" className="flex min-h-0 flex-1 flex-col">
                <CaveChatPanel
                  workspaceId={workspaceId as string}
                  clientId={clientId}
                  me={session?.userId ?? null}
                />
              </TabPanel>
              <TabPanel value="attivita" className="flex min-h-0 flex-1 flex-col">
                <Feed feed={snap.feed} bare />
              </TabPanel>
            </Tabs>
          </section>
        </div>
      </div>
      {clientId && off.length > 0 ? (
        <p className="text-xs text-text-faint" role="status">
          Con il cliente selezionato, {off.length} agenti sono spenti: le loro postazioni sono oscurate.
        </p>
      ) : null}
    </div>
  );
}
