'use client';

import { Button, ErrorState, Skeleton } from '@hq/ui';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import { useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { useMediaQuery } from '@/lib/hooks';
import { useToast } from '../toast';
import { Cave2D } from './cave-2d';
import { Console, Feed, StationCard, TeamOnline, WallTiles } from './hud';
import { buildSlots } from './layout';
import { REASON_TEXT, useCaveMode } from './use-cave-mode';

const CaveScene = dynamic(() => import('./cave-scene'), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 grid place-items-center text-sm text-text-dim">Accendo le luci…</div>
  ),
});

export function CaveView() {
  const { workspaceId, clientId } = useApp();
  const toast = useToast();
  const { state: modeState, choose, fallback } = useCaveMode();
  const phone = useMediaQuery('(max-width: 767px)');
  const [selected, setSelected] = useState<string | null>(null);
  const q = useQuery(
    workspaceId,
    ['agents', 'presence', 'activity', 'drafts', 'wall', 'connectors'],
    (d) => d.getCave(workspaceId as string, clientId),
    [workspaceId, clientId],
  );
  const snap = q.data;
  const sel = useMemo(() => snap?.stations.find((s) => s.entry.slug === selected) ?? null, [snap, selected]);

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
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[74px]" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <Skeleton className="h-[560px]" />
          <Skeleton className="h-[560px]" />
        </div>
      </div>
    );

  const mode = phone ? '2d' : modeState.mode;
  const off = snap.offForClient;
  const slots = buildSlots(snap.stations);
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
      <WallTiles wall={snap.wall} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {mode === '3d' ? (
            <div className="relative isolate h-[clamp(520px,calc(100dvh-20.5rem),800px)] overflow-hidden rounded-ink border-2 border-ink bg-cave-deep shadow-ink">
              <CaveScene
                stations={snap.stations}
                offForClient={off}
                approvals={snap.approvalsForMe}
                selected={selected}
                onSelect={setSelected}
                wall={snap.wall}
                onSlow={
                  modeState.forced
                    ? undefined
                    : () => {
                        fallback('lento');
                        toast('Il 3D andava a scatti: sono passato alla vista 2D.', 'info');
                      }
                }
                onLost={() => fallback('webgl')}
              />
              <ul className="sr-only" aria-label="Postazioni">
                {slots.map((s) => {
                  const st = snap.stations.find((x) => x.entry.slug === s.slug);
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
                <div className="pointer-events-auto w-full max-w-3xl">
                  <Console snap={snap} />
                </div>
              </div>
              {card ? (
                <div className="absolute right-3 top-3 z-10 w-[min(24rem,calc(100%-1.5rem))] sm:right-4 sm:top-4">
                  {card}
                </div>
              ) : null}
            </div>
          ) : phone ? (
            <div className="flex flex-col gap-4">
              <Console snap={snap} />
              {card}
              <Cave2D
                variant="list"
                stations={snap.stations}
                offForClient={off}
                approvals={snap.approvalsForMe}
                selected={selected}
                onSelect={setSelected}
              />
            </div>
          ) : (
            <div className="relative h-[clamp(520px,calc(100dvh-20.5rem),800px)]">
              <Cave2D
                variant="ring"
                stations={snap.stations}
                offForClient={off}
                approvals={snap.approvalsForMe}
                selected={selected}
                onSelect={setSelected}
              >
                <div className="absolute inset-x-3 bottom-3 z-10 flex justify-center sm:inset-x-4 sm:bottom-4">
                  <div className="w-full max-w-3xl">
                    <Console snap={snap} />
                  </div>
                </div>
                {card ? (
                  <div className="absolute right-3 top-3 z-10 w-[min(24rem,calc(100%-1.5rem))] sm:right-4 sm:top-4">
                    {card}
                  </div>
                ) : null}
              </Cave2D>
            </div>
          )}
          {!phone ? (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-text-faint">
              <span>
                {reason ?? 'Vista 3D: clicca una postazione per avvicinarti.'} Al centro i tre agenti attivi,
                ai lati quelli di sistema; le postazioni oscurate sono in arrivo o spente per il cliente.
              </span>
              <Button size="sm" variant="ghost" onClick={() => choose(mode === '3d' ? '2d' : '3d')}>
                {mode === '3d' ? 'Passa alla vista 2D' : 'Prova la vista 3D'}
              </Button>
            </div>
          ) : null}
        </div>
        <div className="flex min-h-0 flex-col gap-4 lg:max-h-[calc(clamp(520px,calc(100dvh-20.5rem),800px)+2rem)]">
          <TeamOnline team={snap.team} />
          <div className="flex min-h-0 flex-1">
            <div className="flex min-h-0 w-full flex-col [&>section]:min-h-0 [&>section]:flex-1">
              <Feed feed={snap.feed} />
            </div>
          </div>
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
