'use client';

import type { ActivityEvent } from '@hq/core/browser';
import { AgentAvatar, Badge, Balloon, buttonClass, cn, Details, Meter, PersonAvatar } from '@hq/ui';
import {
  ArrowRight,
  ChatCircleDots,
  Check,
  Folder,
  Gear,
  GraduationCap,
  type Icon,
  Lightning,
  Power,
  UserPlus,
  X,
} from '@phosphor-icons/react';
import Link from 'next/link';
import type { AgentAnimState, AgentStation, OnlineMember, WallMetrics } from '@/data/types';
import { eur, num, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { NavLink } from '../shell/nav-link';
import { WorkOrb } from '../work-orb';
import { PlayLine } from './play/bubble';
import { PlayAvatar } from './play/flat';
import { Gioca } from './play/gioca';
import { usePlay } from './play/play-store';

const STATE_LABEL: Record<AgentAnimState, string> = {
  idle: 'Pronto',
  working: 'Al lavoro',
  talking: 'Sta parlando',
  waiting: 'Attende te',
  celebrate: 'Consegna fatta',
  error: 'Errore',
};

/** Chi ha un lavoro in coda non aspetta la persona: aspetta un computer, o che torni il limite di Claude. */
export const onlyQueued = (s: AgentStation): boolean =>
  s.state === 'waiting' && !!s.queued && s.pendingApprovals === 0;

export const stateLabel = (s: Pick<AgentStation, 'state' | 'queued'>): string =>
  s.queued && s.state === 'waiting' ? 'In coda' : STATE_LABEL[s.state];

const signed = (n: number) => `${n >= 0 ? '+' : ''}${num(n)}`;

/** I numeri di oggi, gli stessi che scorrono sugli schermi in fondo alla Caverna. */
export function wallNumbers(wall: WallMetrics): { label: string; value: string; sub: string }[] {
  return [
    {
      label: 'Spesa ads oggi',
      value: eur(wall.adsSpendTodayEur),
      sub: `${signed(wall.adsSpendDeltaPct)}% su ieri`,
    },
    { label: 'Lead nuovi', value: num(wall.newLeads), sub: `${signed(wall.leadsDelta)} su ieri` },
    {
      label: 'Recensioni nuove',
      value: num(wall.reviews.newCount),
      sub: !wall.reviews.newCount
        ? 'nessuna da leggere'
        : wall.reviews.negative
          ? `${wall.reviews.negative} da seguire`
          : `media ${num(wall.reviews.average, 1)}`,
    },
    { label: 'Costi AI oggi', value: eur(wall.aiCostTodayEur), sub: 'equivalente API' },
  ];
}

/** I numeri scritti sulla scena, senza riquadri: si leggono come il quadro di una sala di controllo. */
export function WallNumbers({ wall, className }: { wall: WallMetrics; className?: string }) {
  return (
    <dl className={cn('flex flex-wrap gap-x-9 gap-y-3', className)} aria-label="Numeri di oggi">
      {wallNumbers(wall).map((t) => (
        <div key={t.label} className="flex flex-col">
          <dt className="text-xs font-medium text-text-dim">{t.label}</dt>
          <dd className="num font-display text-[25px] leading-[1.15] text-text">{t.value}</dd>
          <dd className="text-[11.5px] text-text-dim">{t.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Telefono: gli stessi numeri in una striscia che scorre di lato. */
export function WallStrip({ wall }: { wall: WallMetrics }) {
  return (
    <dl
      aria-label="Numeri di oggi"
      data-allow-scroll-x
      className="-mx-4 flex snap-x snap-proximity gap-2 overflow-x-auto overscroll-x-contain px-4 pb-1 [scrollbar-width:none] sm:-mx-6 sm:px-6"
    >
      {wallNumbers(wall).map((t) => (
        <div key={t.label} className="panel flex w-[8.75rem] shrink-0 snap-start flex-col px-3.5 py-2.5">
          <dt className="text-[11.5px] font-medium text-text-dim">{t.label}</dt>
          <dd className="num font-display text-[21px] leading-tight text-text">{t.value}</dd>
          <dd className="truncate text-[11.5px] text-text-faint">{t.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

/** `onClose` assente = la scheda sta in un foglio che ha già il suo "Chiudi" (telefono). */
export function StationCard({
  s,
  off,
  flat = false,
  onClose,
  onWrite,
}: {
  s: AgentStation;
  off: boolean;
  /** Telefono e vista 2D: la stanza 3D non c'è, quindi mosse e battute del gioco stanno qui dentro. */
  flat?: boolean;
  onClose?: () => void;
  /** Apre la chat con il nome dell'eroe già scritto. */
  onWrite?: () => void;
}) {
  const now = useNow();
  const e = s.entry;
  const play = usePlay(e.slug);
  // la battuta sta dalla parte da cui il riquadro cresce: i pulsanti non si spostano sotto al dito
  const line =
    flat && play?.line ? (
      <PlayLine key={play.id} line={play.line} color={e.color} name={e.hero.name} className="mt-3.5" />
    ) : null;
  const body = (
    <>
      <div className="flex items-start gap-3">
        <PlayAvatar play={flat ? play : null}>
          <AgentAvatar
            name={e.name}
            color={e.color}
            size={52}
            dim={!s.available || off}
            live={s.state === 'working'}
          />
        </PlayAvatar>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="font-display text-lg leading-tight text-text">{e.name}</p>
          <p className="text-[13px] leading-snug text-text-dim">{e.role}</p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Torna alla vista d'insieme"
            title="Vista d'insieme"
            className="-mr-1 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-ctl text-text-faint transition-colors hover:bg-surface-3/60 hover:text-text"
          >
            <X size={17} aria-hidden />
          </button>
        ) : null}
      </div>
      {s.message ? (
        <Balloon className="mt-3.5 text-[13px]" accent={e.color} tail={false}>
          {s.message}
        </Balloon>
      ) : null}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        {!s.available ? (
          <Badge>In arrivo</Badge>
        ) : off ? (
          <Badge>Spento per questo cliente</Badge>
        ) : (
          <Badge color={e.color}>{stateLabel(s)}</Badge>
        )}
        {s.pendingApprovals > 0 ? (
          <Badge color="var(--color-signal)">{s.pendingApprovals} da approvare</Badge>
        ) : null}
      </div>
      {s.state === 'working' && s.progress != null ? (
        <div className="mt-3 flex items-center gap-2.5">
          <WorkOrb color={e.color} />
          <Meter value={s.progress} max={1} color={e.color} label={`Avanzamento di ${e.name}`} />
          <span className="num text-xs text-text-dim">{Math.round(s.progress * 100)}%</span>
        </div>
      ) : null}
      {s.lastDelivery ? (
        <p className="mt-3 text-[13px] leading-snug text-text-dim">
          Ultima consegna: <span className="text-text">{s.lastDelivery.title}</span>,{' '}
          {relTime(s.lastDelivery.at, now)}
        </p>
      ) : null}
      <div className="mt-4 flex gap-2">
        <NavLink
          href={`/agenti/${e.slug}`}
          className={buttonClass('agent', 'md', 'flex-1 max-md:h-11')}
          style={{ background: e.color }}
        >
          Apri la postazione
        </NavLink>
        {onWrite && s.available ? (
          <button
            type="button"
            onClick={onWrite}
            aria-label={`Scrivi a ${e.hero.name}`}
            className={buttonClass('secondary', 'md', 'max-md:h-11')}
          >
            <ChatCircleDots size={18} aria-hidden />
            Scrivi
          </button>
        ) : null}
      </div>
      {onClose ? null : line}
      {s.available && !off ? <Gioca slug={e.slug} hero={e.hero.name} color={e.color} /> : null}
      {onClose ? line : null}
    </>
  );
  if (!onClose) return <div>{body}</div>;
  return (
    <aside
      aria-label={`Postazione di ${e.name}`}
      className="glass animate-rise w-full rounded-lastra p-4 shadow-float"
      style={{ borderColor: `color-mix(in oklab, ${e.color} 45%, transparent)` }}
    >
      {body}
    </aside>
  );
}

const whereOf = (t: OnlineMember): string =>
  !t.online
    ? 'Offline'
    : t.editingDraftTitle
      ? `sta modificando «${t.editingDraftTitle}»`
      : t.clientName
        ? `sta guardando ${t.clientName}`
        : t.view
          ? `in ${t.view}`
          : 'online';

/** Le persone della squadra collegate adesso: le facce in vista, i dettagli al tocco. */
export function TeamStack({ team }: { team: OnlineMember[] }) {
  const online = team.filter((t) => t.online);
  const shown = (online.length > 0 ? online : team).slice(0, 4);
  return (
    <Details
      align="end"
      label={`Persone collegate: ${online.length} su ${team.length}`}
      className="w-[290px] p-3"
      trigger={
        <button
          type="button"
          className="flex h-11 items-center gap-2.5 rounded-full pl-1.5 pr-3 text-xs font-medium text-text-dim transition-colors hover:bg-surface-3/50 hover:text-text"
        >
          <span className="flex -space-x-2">
            {shown.map((t) => (
              <PersonAvatar
                key={t.member.id}
                name={t.member.displayName}
                color={t.member.avatarColor}
                size={30}
                online={t.online}
              />
            ))}
          </span>
          {online.length === 1 ? '1 persona' : `${online.length} persone`}
        </button>
      }
    >
      <h2 className="mb-2.5 text-xs font-semibold text-text-faint">Persone della squadra</h2>
      <ul className="flex max-h-[50dvh] flex-col gap-2.5 overflow-y-auto">
        {team.map((t) => (
          <li key={t.member.id} className="flex items-center gap-2.5">
            <PersonAvatar
              name={t.member.displayName}
              color={t.member.avatarColor}
              size={32}
              online={t.online}
            />
            <span className="min-w-0 flex-1 leading-tight">
              <span className={cn('block truncate text-sm', t.online ? 'text-text' : 'text-text-dim')}>
                {t.member.displayName}
              </span>
              <span className="block truncate text-xs text-text-faint">{whereOf(t)}</span>
            </span>
          </li>
        ))}
      </ul>
    </Details>
  );
}

const FEED_ICON: Record<string, Icon> = {
  run: Lightning,
  draft: Check,
  client_agent: Power,
  drive: Folder,
  lesson: GraduationCap,
  member: UserPlus,
  settings: Gear,
};

/** Cosa è successo oggi in agenzia, in ordine. */
export function Feed({ feed, className }: { feed: ActivityEvent[]; className?: string }) {
  const now = useNow();
  if (feed.length === 0)
    return (
      <p className="py-4 text-sm text-text-dim">
        Ancora niente. Dai un ordine a Zeno o lancia un agente: qui compare cosa succede.
      </p>
    );
  return (
    <ol className={cn('flex flex-col gap-3', className)}>
      {feed.map((a) => {
        const FeedIcon = FEED_ICON[a.type.split('.')[0] ?? ''] ?? ArrowRight;
        return (
          <li key={a.id} className="flex gap-3 text-sm leading-snug">
            <FeedIcon size={16} aria-hidden className="mt-0.5 shrink-0 text-text-faint" />
            <p className="min-w-0">
              <span className="text-text [overflow-wrap:anywhere]">{a.summary}</span>
              <span className="block text-xs text-text-faint">{relTime(a.createdAt, now)}</span>
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** Quante consegne aspettano la persona: l'unica cosa accesa in ambra sulla scena. */
export function ApprovalsLink({
  mine,
  total,
  className,
}: {
  mine: number;
  total: number;
  className?: string;
}) {
  return (
    <Link
      href="/approvazioni"
      aria-label={`Approvazioni in attesa per te: ${mine}. Apri`}
      className={cn(
        'group flex items-center gap-3 rounded-[18px] py-1.5 pl-1.5 pr-4 transition-colors hover:bg-surface-3/60',
        className,
      )}
    >
      <span
        className={cn(
          'num grid h-11 min-w-11 place-items-center rounded-[14px] px-2 font-display text-[22px]',
          mine > 0 ? 'bg-signal text-signal-ink' : 'bg-surface-3/70 text-text-dim',
        )}
      >
        {mine}
      </span>
      <span className="whitespace-nowrap text-sm font-semibold leading-tight text-text">
        {mine === 1 ? 'Aspetta il tuo ok' : mine > 0 ? 'Aspettano il tuo ok' : 'Niente da approvare'}
        {total > mine ? (
          <span className="block text-xs font-normal text-text-dim">{total} in tutta l&rsquo;agenzia</span>
        ) : null}
      </span>
    </Link>
  );
}
