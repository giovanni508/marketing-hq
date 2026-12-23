'use client';

import { cn } from '@hq/ui';
import {
  Barbell,
  CaretDown,
  Feather,
  HandPalm,
  HandWaving,
  Heart,
  type Icon,
  Lasso,
  MusicNotes,
  PersonSimpleTaiChi,
  PersonSimpleThrow,
  Robot,
  SpeakerHigh,
  SpeakerSlash,
  Spiral,
  Waveform,
} from '@phosphor-icons/react';
import { useId, useState } from 'react';
import { inkOf } from '@/lib/ink';
import { EMOTES } from './game';
import type { MoveId } from './moves';
import type { Prank } from './play-store';
import { usePlayPref } from './prefs';
import { useGame } from './use-game';

const PRANK_TILES: { id: Prank; label: string; icon: Icon; name: (hero: string) => string }[] = [
  { id: 'frusta', label: 'Frusta', icon: Lasso, name: (h) => `Frusta ${h}, per gioco` },
  { id: 'cinque', label: 'Cinque', icon: HandPalm, name: (h) => `Batti il cinque a ${h}` },
  { id: 'solletico', label: 'Solletico', icon: Feather, name: (h) => `Fai il solletico a ${h}` },
  { id: 'complimento', label: 'Complimento', icon: Heart, name: (h) => `Fai un complimento a ${h}` },
];
const EMOTE_ICON: Partial<Record<MoveId, Icon>> = {
  saluto: HandWaving,
  inchino: PersonSimpleTaiChi,
  capriola: PersonSimpleThrow,
  giravolta: Spiral,
  dondolo: Waveform,
  saltelli: MusicNotes,
  robot: Robot,
  flessioni: Barbell,
};

/**
 * «Gioca»: scherzi e mosse per l'agente scelto. Solo per divertirsi: non parte nessun lavoro, non si scrive niente in
 * chat e non cambia niente per gli altri. Sta sotto alle azioni vere e resta piccola; le mosse si aprono a richiesta.
 */
export function Gioca({ slug, hero, color }: { slug: string; hero: string; color: string }) {
  const { prank, emote } = useGame(slug);
  const [sounds, setSounds] = usePlayPref('suoni');
  const [open, setOpen] = useState(false);
  const id = useId();
  const SoundIcon = sounds ? SpeakerHigh : SpeakerSlash;
  const quiet =
    'text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text rounded-ctl max-md:h-11 h-8';
  return (
    <section aria-label={`Gioca con ${hero}`} className="mt-3.5 border-t border-line pt-2.5">
      <div className="flex items-center gap-1">
        <h3 className="flex-1 text-xs font-medium text-text-dim">Gioca</h3>
        <button
          type="button"
          aria-pressed={sounds}
          aria-label="Suoni del gioco"
          title={sounds ? 'Suoni accesi' : 'Suoni spenti'}
          onClick={() => setSounds(!sounds)}
          className={cn(quiet, 'grid w-8 place-items-center max-md:w-11')}
        >
          <SoundIcon size={16} aria-hidden />
        </button>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          className={cn(quiet, '-mr-1.5 flex items-center gap-1.5 px-2.5 text-xs font-semibold')}
        >
          Mosse
          <CaretDown
            size={12}
            weight="bold"
            aria-hidden
            className={cn('transition-transform motion-reduce:transition-none', open && 'rotate-180')}
          />
        </button>
      </div>
      <div className="mt-1.5 grid grid-cols-[1fr_1fr_1fr_1.22fr] gap-1.5">
        {PRANK_TILES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-label={t.name(hero)}
            onClick={() => prank(t.id)}
            className="flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-ctl border border-line bg-surface-3/40 text-[11px] font-medium text-text-dim transition-[scale,background-color,color,border-color] duration-150 hover:border-line-strong hover:bg-surface-3/80 hover:text-text active:scale-[0.94]"
          >
            <t.icon size={20} aria-hidden style={{ color: inkOf(color) }} />
            {t.label}
          </button>
        ))}
      </div>
      {open ? (
        <ul id={id} className="mt-1.5 grid grid-cols-2 gap-1.5">
          {EMOTES.map((m) => {
            const EmoteIcon = EMOTE_ICON[m.id] ?? MusicNotes;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => emote(m.id)}
                  className="flex h-9 w-full items-center gap-2 rounded-ctl px-2.5 text-left text-[13px] text-text transition-[scale,background-color] duration-150 hover:bg-surface-3/70 active:scale-[0.97] max-md:h-11"
                >
                  <EmoteIcon size={17} aria-hidden className="shrink-0" style={{ color: inkOf(color) }} />
                  {m.label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
