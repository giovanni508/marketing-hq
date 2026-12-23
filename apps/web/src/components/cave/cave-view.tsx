'use client';

import { AgentAvatar, Button, Details, ErrorState, Skeleton, Toggle } from '@hq/ui';
import { CaretUp, SlidersHorizontal } from '@phosphor-icons/react';
import { useEffect, useMemo } from 'react';
import { useApp } from '@/lib/app-context';
import { agentOf } from '@/lib/chat';
import { useMediaQuery, useReducedMotion } from '@/lib/hooks';
import { useWorkingAgents } from '../chat/use-chat';
import { ClaudeNotice } from '../claude-notice';
import { useDock } from '../shell/dock-context';
import { NavLink } from '../shell/nav-link';
import { Cave2D } from './cave-2d';
import { CavePhone } from './cave-phone';
import { ApprovalsLink, StationCard, TeamStack, WallNumbers } from './hud';
import { buildSlots } from './layout';
import { usePlayPref } from './play/prefs';
import { ZoomButtons } from './play/zoom-buttons';
import { useStage } from './stage';
import { QUALITY_LABEL, type QualityPref, REASON_TEXT } from './use-cave-mode';

/**
 * La Caverna aperta. La stanza sta già dietro a tutto (`stage.tsx`): qui c'è solo ciò che le si scrive davanti, cioè i
 * numeri di oggi, l'eroe scelto e la barra con le cose da fare. In mezzo non c'è niente: lì si guarda e si clicca.
 */
export function CaveView() {
  const { snap, error, reload } = useStage();
  const phone = useMediaQuery('(max-width: 767px)');
  // un errore con i dati già sullo schermo non li toglie: la scena resta, e al prossimo evento si rilegge
  if (!snap)
    return error ? (
      <div className="pointer-events-auto mx-auto max-w-md md:pt-[18dvh]">
        <ErrorState title="La Caverna non risponde" description={error.message} onRetry={reload} />
      </div>
    ) : (
      <Loading phone={phone} />
    );
  return phone ? <CavePhone snap={snap} /> : <Room />;
}

function Loading({ phone }: { phone: boolean }) {
  return (
    <div role="status" aria-busy="true" aria-label="Caricamento della Caverna" className="md:p-3">
      {phone ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-[72px]" />
          <Skeleton className="h-12" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-[68px]" />
          ))}
        </div>
      ) : (
        <div className="flex gap-9">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[62px] w-[118px]" />
          ))}
        </div>
      )}
    </div>
  );
}

function Room() {
  const stage = useStage();
  const { stations, bubbles, selected, select, mode, freeArea } = stage;
  const snap = stage.snap;
  const dock = useDock();
  const { clientId } = useApp();
  const slots = useMemo(() => buildSlots(stations), [stations]);
  const sel = stations.find((s) => s.entry.slug === selected) ?? null;
  const open = sel !== null;
  useEffect(() => {
    if (!open) return;
    // Esc chiude la scheda; un menu o una finestra aperti si sono già presi il tasto, e nei campi di testo non si tocca
    const esc = (e: KeyboardEvent) => {
      const at = e.target instanceof HTMLElement ? e.target : null;
      if (e.key !== 'Escape' || e.defaultPrevented || at?.closest('input, textarea, [contenteditable]'))
        return;
      select(null);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open, select]);
  if (!snap) return null;
  const off = snap.offForClient;
  return (
    <div className="relative flex h-full flex-col">
      <h1 className="sr-only">La Caverna</h1>
      <div className="cave-velo-alto pointer-events-none fixed inset-x-0 top-0 -z-[1] h-56" />
      <div className="flex items-start justify-between gap-6 px-3 pt-2.5">
        <WallNumbers wall={snap.wall} />
        <div className="pointer-events-auto flex shrink-0 flex-col items-end">
          <TeamStack team={snap.team} />
        </div>
      </div>
      <div className="pointer-events-auto mx-3 mt-3 max-w-xl empty:hidden">
        <ClaudeNotice />
      </div>

      {/* il vuoto in mezzo è lo spazio della scena: la camera si centra qui */}
      <div ref={freeArea} data-guida="stanza" className="relative my-2 min-h-0 flex-1">
        {mode === '2d' ? (
          <Cave2D
            stations={stations}
            offForClient={off}
            selected={selected}
            onSelect={select}
            bubbles={bubbles}
          />
        ) : null}
        {mode === '3d' ? <ZoomButtons selected={sel !== null} onOverview={() => select(null)} /> : null}
        {sel ? (
          <div className="pointer-events-auto absolute right-2 top-1 z-10 w-[326px]">
            <StationCard
              key={sel.entry.slug}
              s={sel}
              flat={mode === '2d'}
              off={!sel.available || off.includes(sel.entry.slug)}
              onClose={() => select(null)}
              onWrite={() => dock.mention(`@${sel.entry.hero.name} `)}
            />
          </div>
        ) : null}
      </div>
      <ul className="sr-only" aria-label="Postazioni">
        {slots.map((slot) => {
          const s = stations.find((x) => x.entry.slug === slot.slug);
          return (
            <li key={slot.slug}>
              <button type="button" className="pointer-events-auto" onClick={() => select(slot.slug)}>
                Seleziona la postazione di {s?.entry.name}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="pointer-events-auto mx-auto flex max-w-full items-center gap-1.5 rounded-[24px] p-1.5 glass shadow-float">
        <ApprovalsLink mine={snap.approvalsForMe} total={snap.approvalsTotal} />
        <span aria-hidden className="h-8 w-px shrink-0 bg-line-strong" />
        <p className="min-w-0 max-w-[46ch] px-3 text-sm leading-snug" title={snap.dailyGoal}>
          <span className="block text-xs text-text-dim">Obiettivo di oggi</span>
          <span className="line-clamp-1 text-text">{snap.dailyGoal}</span>
        </p>
        <Working />
        <ViewMenu />
      </div>
      {clientId && off.length > 0 ? (
        <p className="sr-only" role="status">
          Con il cliente selezionato {off.length} agenti sono spenti: le loro postazioni sono oscurate.
        </p>
      ) : null}
    </div>
  );
}

/** Chi sta lavorando adesso: porta all'Officina, dove si vede cosa sta costruendo. */
function Working() {
  const { workspaceId } = useApp();
  const working = useWorkingAgents(workspaceId);
  if (working.length === 0) return null;
  return (
    <>
      <span aria-hidden className="h-8 w-px shrink-0 bg-line-strong" />
      <NavLink
        href="/officina"
        className="flex h-11 shrink-0 items-center gap-2.5 rounded-[18px] px-3 text-sm font-semibold text-live transition-colors hover:bg-live/10"
      >
        <span className="flex -space-x-2">
          {working.slice(0, 3).map((a) => (
            <AgentAvatar key={a.slug} name={a.name} color={a.color} size={28} live />
          ))}
        </span>
        <span className="whitespace-nowrap">
          {working.length === 1
            ? `${agentOf(working[0]?.slug ?? '')?.hero.name ?? 'Uno'} al lavoro`
            : `${working.length} al lavoro`}
        </span>
      </NavLink>
    </>
  );
}

/** 3D o 2D, e quanto deve essere ricca la scena. Dice anche perché si è passati alla vista ferma. */
function ViewMenu() {
  const { mode, reason, chooseMode, quality, qualityPref, chooseQuality } = useStage();
  const [strolls, setStrolls] = usePlayPref('passeggiate');
  const [sounds, setSounds] = usePlayPref('suoni');
  const [doors, setDoors] = usePlayPref('porte');
  const reduced = useReducedMotion();
  if (!mode) return null;
  const why = reason
    ? `${REASON_TEXT[reason]}.`
    : 'Vista 3D: clicca un eroe, trascina per girare, usa la rotella per avvicinarti.';
  return (
    <Details
      align="end"
      side="top"
      label={`${why} Cambia vista`}
      className="w-[290px]"
      trigger={
        <button
          type="button"
          className="flex h-11 shrink-0 items-center gap-2 rounded-[18px] px-3 text-xs font-medium text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text"
        >
          <SlidersHorizontal size={17} aria-hidden />
          {mode === '3d' ? '3D' : '2D'}
          <CaretUp size={10} weight="bold" aria-hidden className="text-text-faint" />
        </button>
      }
    >
      <p className="text-sm text-text">{why}</p>
      <p className="mt-1.5 text-xs text-text-dim">
        Le postazioni oscurate sono gli agenti spenti per il cliente scelto.
      </p>
      {mode === '3d' ? (
        <label className="mt-3.5 flex items-center justify-between gap-3 text-sm">
          <span>Qualità della scena</span>
          <select
            value={qualityPref}
            onChange={(e) => chooseQuality(e.target.value as QualityPref)}
            className="h-9 rounded-[11px] border border-line bg-cave-deep/60 px-2.5 text-xs text-text"
          >
            {(['auto', 'alta', 'media', 'bassa'] as const).map((k) => (
              <option key={k} value={k}>
                {k === 'auto' ? `${QUALITY_LABEL.auto} (${QUALITY_LABEL[quality]})` : QUALITY_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {mode === '3d' ? (
        <div className="mt-3 flex items-start justify-between gap-3 text-sm">
          <span>
            Passeggiate
            <span className="block text-xs text-text-dim">
              {reduced
                ? 'Con il movimento ridotto tutti restano al loro posto.'
                : 'Chi non ha niente da fare ogni tanto fa due passi.'}
            </span>
          </span>
          <Toggle
            label="Passeggiate"
            checked={strolls && !reduced}
            disabled={reduced}
            color="var(--color-violet)"
            onCheckedChange={setStrolls}
          />
        </div>
      ) : null}
      <div className="mt-3 flex items-center justify-between gap-3 text-sm">
        <span>Suoni del gioco</span>
        <Toggle
          label="Suoni del gioco"
          checked={sounds}
          color="var(--color-violet)"
          onCheckedChange={setSounds}
        />
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 text-sm">
        <span>Porte all’ingresso</span>
        <Toggle
          label="Porte all’ingresso"
          checked={doors && !reduced}
          disabled={reduced}
          color="var(--color-violet)"
          onCheckedChange={setDoors}
        />
      </div>
      <Button size="sm" className="mt-3.5 w-full" onClick={() => chooseMode(mode === '3d' ? '2d' : '3d')}>
        {mode === '3d' ? 'Passa alla vista 2D' : 'Prova la vista 3D'}
      </Button>
    </Details>
  );
}
