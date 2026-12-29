'use client';

import type { SocialMonth, SocialMonthItem } from '@hq/core/browser';
import { socialChannelNames, socialFormatName } from '@hq/core/browser';
import { Button, cn, Skeleton } from '@hq/ui';
import {
  CaretLeft,
  CaretRight,
  CircleDashed,
  FacebookLogo,
  FilmStrip,
  type Icon,
  Images,
  InstagramLogo,
  Image as Picture,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { Disclosure } from '@/app/(app)/clienti/_ui';
import {
  dayLabel,
  dayName,
  dayTone,
  firstTodo,
  type PlanDay,
  type PlanEntry,
  periodRange,
  shiftPeriod,
  splitByTime,
  waitingElsewhere,
  weeksOf,
} from '@/lib/piano-cliente';
import { emptyPlan } from '@/lib/piano-clienti';
import { localParts, monthLine, monthName, stateText, TONE_COLOR, turnOnLabel } from '@/lib/social-mese';
import { TodoRow } from './month-view';
import type { ClientSocial } from './use-social';

export const FORMAT_ICON: Record<SocialMonthItem['format'], Icon> = {
  post: Picture,
  carousel: Images,
  reel: FilmStrip,
  story: CircleDashed,
};
const CHANNEL_ICON = { facebook: FacebookLogo, instagram: InstagramLogo } as const;
/** Sul telefono, dove sotto c'è il resto della scheda, si comincia da poche uscite. */
const FIRST = 4;
export const WEEKDAYS = [
  ['lunedì', 'lun'],
  ['martedì', 'mar'],
  ['mercoledì', 'mer'],
  ['giovedì', 'gio'],
  ['venerdì', 'ven'],
  ['sabato', 'sab'],
  ['domenica', 'dom'],
] as const;

export const tint = (color: string | undefined, pct: number) =>
  `color-mix(in oklab, ${color ?? 'var(--color-off)'} ${pct}%, transparent)`;

function Day({ d, on, onPick }: { d: PlanDay; on: boolean; onPick: () => void }) {
  const number = (
    <span
      className={cn(
        'num grid h-5 min-w-5 place-items-center rounded-full px-1 text-xs leading-none',
        d.today && 'bg-text font-semibold text-cave-deep',
      )}
    >
      {d.n}
    </span>
  );
  if (d.entries.length === 0)
    return (
      <span
        className={cn(
          'flex h-11 flex-col items-center pt-1.5',
          d.today ? '' : d.past ? 'text-text-faint' : 'text-text-dim',
        )}
      >
        {number}
        {d.today ? <span className="sr-only">oggi</span> : null}
      </span>
    );
  const color = TONE_COLOR[dayTone(d.entries)];
  const more = d.entries.length - 2;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`${d.today ? 'Oggi, ' : ''}${dayLabel(d)}`}
      onClick={onPick}
      className="flex h-11 w-full flex-col items-center justify-between rounded-chip border pb-1 pt-1 text-text transition-[background-color,border-color] hover:border-line-strong"
      style={{
        background: tint(color, on ? 34 : 15),
        borderColor: on ? (color ?? 'var(--color-text-dim)') : tint(color, 38),
      }}
    >
      {number}
      <span className="flex items-center gap-0.5" style={{ color: color ?? 'var(--color-text-dim)' }}>
        {d.entries.slice(0, more === 1 ? 3 : 2).map((e) => {
          const Glyph = FORMAT_ICON[e.item.format];
          return (
            <Glyph
              key={e.key}
              size={13}
              // il cerchio tratteggiato di una storia, pieno, diventa una macchia
              weight={e.item.format === 'story' ? 'bold' : 'fill'}
              aria-hidden
            />
          );
        })}
        {more > 1 ? <span className="num text-[10px] leading-none">+{more}</span> : null}
      </span>
    </button>
  );
}

/** Il mese in una tabella: ogni giorno con un'uscita si tocca, e sotto resta solo quel giorno. */
export function PlanCalendar({
  period,
  weeks,
  picked,
  onPick,
}: {
  period: string;
  weeks: (PlanDay | null)[][];
  picked: string | null;
  onPick: (day: string | null) => void;
}) {
  return (
    <table className="w-full table-fixed border-separate border-spacing-[3px]">
      <caption className="sr-only">Calendario di {monthName(period)}</caption>
      <thead>
        <tr>
          {WEEKDAYS.map(([name, short]) => (
            <th key={name} scope="col" abbr={name} className="pb-0.5 text-[11px] font-medium text-text-dim">
              {short}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((w) => (
          <tr key={w.find((d) => d)?.day}>
            {w.map((d, i) => (
              <td key={d?.day ?? `vuoto-${WEEKDAYS[i]?.[1]}`} className="p-0">
                {d ? (
                  <Day d={d} on={picked === d.day} onPick={() => onPick(picked === d.day ? null : d.day)} />
                ) : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const weekday = new Intl.DateTimeFormat('it-IT', { weekday: 'short', timeZone: 'UTC' });

/** Un'uscita in anteprima: quando, cosa, dove e a che punto è. Toccandola si apre il post intero. */
export function PlanCard({
  e,
  onOpen,
  who,
  className,
}: {
  e: PlanEntry;
  onOpen: () => void;
  /** Di chi è, dove si vedono più clienti insieme. */
  who?: string;
  className?: string;
}) {
  const { item } = e;
  const s = stateText(item.state);
  const Glyph = FORMAT_ICON[item.format];
  const words = item.format === 'story' ? item.visualBrief : item.caption || item.visualBrief;
  return (
    <li className={className}>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-3/40"
      >
        <span className="w-10 shrink-0 text-center">
          <span className="block text-xs leading-tight text-text-dim">
            {weekday.format(new Date(`${e.day}T00:00:00Z`))}
          </span>
          <span className="num block font-display text-xl leading-tight">{Number(e.day.slice(8))}</span>
          <span className="num block text-xs leading-tight text-text-dim">{e.time}</span>
        </span>
        <span className="min-w-0 flex-1">
          {who ? <span className="mb-0.5 block truncate text-xs text-text-dim">{who}</span> : null}
          <span className="line-clamp-2 text-sm font-semibold leading-snug text-text">{item.theme}</span>
          {words ? (
            <span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-text-dim">{words}</span>
          ) : null}
          <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-dim">
            <span className="inline-flex items-center gap-1.5">
              <Glyph size={14} aria-hidden />
              {socialFormatName(item.format)}
              <span className="inline-flex items-center gap-0.5">
                <span className="sr-only">su {socialChannelNames(item.channels)}</span>
                {item.channels.map((c) => {
                  const Logo = CHANNEL_ICON[c];
                  return <Logo key={c} size={14} aria-hidden />;
                })}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-text">
              <span
                aria-hidden
                className="h-2 w-2 rounded-full"
                style={{ background: TONE_COLOR[s.tone] ?? 'var(--color-off)' }}
              />
              {s.label}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

function Outings({ entries, today, s }: { entries: PlanEntry[]; today: string; s: ClientSocial }) {
  const [all, setAll] = useState(false);
  const { next, past } = splitByTime(entries, today);
  const card = (e: PlanEntry, className?: string) => (
    <PlanCard
      key={e.key}
      e={e}
      onOpen={() => s.openItem(e.month, e.item)}
      {...(className ? { className } : {})}
    />
  );
  // un mese tutto passato si legge com'è andato, dal primo giorno
  const main = next.length > 0 ? next : [...past].reverse();
  const hidden = main.length - FIRST;
  return (
    <>
      <ul className="flex flex-col divide-y divide-line border-t border-line">
        {main.map((e, i) => card(e, !all && i >= FIRST ? '@max-[45rem]:hidden' : undefined))}
      </ul>
      {hidden > 0 && !all ? (
        <div className="border-t border-line p-3 @[45rem]:hidden">
          <Button className="h-11 w-full" onClick={() => setAll(true)}>
            {hidden === 1 ? 'Vedi un’altra uscita' : `Vedi altre ${hidden} uscite`}
          </Button>
        </div>
      ) : null}
      {next.length > 0 && past.length > 0 ? (
        <Disclosure
          summary={past.length === 1 ? 'Una già passata' : `${past.length} già passate`}
          className="border-t border-line [&>summary]:px-4"
        >
          <ul className="flex flex-col divide-y divide-line">{past.map((e) => card(e))}</ul>
        </Disclosure>
      ) : null}
    </>
  );
}

/** Un mese senza uscite: si dice perché, e se si può si comincia da qui. */
export function EmptyMonth({
  s,
  month,
  manage,
  onTab,
}: {
  s: Omit<ClientSocial, 'q'>;
  month: SocialMonth | null;
  manage: boolean;
  onTab: (tab: string) => void;
}) {
  if (month || !s.can) return null;
  const { can } = s;
  const name = monthName(s.period);
  const first = can.months.length === 0;
  const free = s.free.months.includes(s.period);
  // il mese che conta adesso: parte da solo, o si dice cosa lo ferma (decisione 585)
  const plan =
    can.next?.period === s.period
      ? emptyPlan(can.next, {
          computerOn: can.computerOn,
          canPrepare: can.canPrepare,
          canEditClient: can.canTurnOn,
        })
      : null;
  const main = plan ? plan.main : true;
  const write = plan ? plan.act === 'write' : can.canPrepare && free;
  return (
    <div className="flex flex-col items-start gap-3 border-t border-line p-4">
      {first ? (
        <p className="text-sm leading-relaxed text-text-dim">
          Qui vedrai ogni post con giorno, ora, testo e a che punto è.
          {plan ? null : ' Il piano lo scrive Sole: tu lo leggi, lo approvi e lo mostri al cliente.'}
        </p>
      ) : null}
      {plan ? (
        <p className="text-sm leading-relaxed text-text">{plan.text}</p>
      ) : first ? null : (
        <p className="text-sm text-text-dim">
          {free ? `Per ${name} non c’è ancora un piano.` : `Per ${name} non ci sono uscite.`}
        </p>
      )}
      {first && !plan && !can.canPrepare ? (
        <p className="text-sm text-text-dim">Lo fa partire chi segue questo cliente.</p>
      ) : null}
      {plan?.act === 'data' ? (
        <div className="flex w-full flex-wrap gap-2">
          <Button
            variant={manage ? 'secondary' : 'primary'}
            className="max-md:h-11 max-md:w-full"
            onClick={() => onTab('impostazioni')}
          >
            Completa i dati
          </Button>
          <Button className="max-md:h-11 max-md:w-full" onClick={() => onTab('panoramica')}>
            Falli cercare a HQ
          </Button>
        </div>
      ) : null}
      {write && !manage ? (
        <Button
          variant={main ? 'primary' : 'secondary'}
          className="max-md:h-11 max-md:w-full"
          busy={s.busy === 'write'}
          disabled={s.busy !== null}
          onClick={() => void s.start(s.period)}
        >
          {s.soleOff.length > 0
            ? turnOnLabel(s.soleOff, 'falle scrivere il piano')
            : main
              ? `Fai scrivere il piano di ${name.split(' ')[0]}`
              : 'Fallo scrivere adesso'}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Il piano editoriale del cliente, sempre aperto a sinistra (decisione 584): il mese, le uscite con data e testo e la
 * prossima cosa da fare. Sul telefono sta sotto il nome del cliente, prima delle altre sezioni.
 */
export function PlanColumn({
  s,
  manage,
  onTab,
  className,
}: {
  s: ClientSocial;
  /** La sezione Social è aperta di fianco: le cose da fare stanno già lì. */
  manage: boolean;
  /** Apre un'altra sezione della scheda. */
  onTab: (tab: string) => void;
  className?: string;
}) {
  const { period, can, entries, now } = s;
  const [picked, setPicked] = useState<string | null>(null);
  const today = localParts(now.toISOString()).day;
  const months = can?.months ?? [];
  const month = months.find((m) => m.period === period) ?? null;
  const range = periodRange(months, entries, now);
  const mine = entries.filter((e) => e.day.startsWith(period));
  // un giorno scelto in un altro mese, o rimasto senza uscite, non vale più
  const day = picked && mine.some((e) => e.day === picked) ? picked : null;
  // con un giorno scelto le sue uscite stanno subito sotto il calendario: il resto torna con «Tutto il mese»
  const act = can && !manage && !day ? can : null;
  const todo = month && act ? firstTodo(month, act) : null;
  const others = act ? waitingElsewhere(months, period, act) : [];
  const go = (p: string) => {
    setPicked(null);
    s.setPeriod(p);
  };
  const arrow =
    'grid h-9 w-9 place-items-center rounded-ctl text-text-dim hover:text-text max-md:h-11 max-md:w-11';
  return (
    <section
      aria-labelledby="piano-editoriale"
      data-guida="piano"
      className={cn('panel flex min-h-0 min-w-0 flex-col overflow-hidden', className)}
    >
      <div className="flex shrink-0 items-start justify-between gap-2 px-4 pb-2 pt-3.5">
        <div className="min-w-0">
          <h2 id="piano-editoriale" className="text-[13px] font-medium text-text-dim">
            Piano editoriale
          </h2>
          <p aria-live="polite" className="font-display text-xl leading-tight first-letter:uppercase">
            {monthName(period)}
          </p>
        </div>
        <div className="-mr-2 flex">
          <button
            type="button"
            aria-label={`Vai a ${monthName(shiftPeriod(period, -1))}`}
            disabled={period <= range.from}
            onClick={() => go(shiftPeriod(period, -1))}
            className={cn(arrow, 'disabled:opacity-35')}
          >
            <CaretLeft size={16} weight="bold" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={`Vai a ${monthName(shiftPeriod(period, 1))}`}
            disabled={period >= range.to}
            onClick={() => go(shiftPeriod(period, 1))}
            className={cn(arrow, 'disabled:opacity-35')}
          >
            <CaretRight size={16} weight="bold" aria-hidden />
          </button>
        </div>
      </div>
      {/* sul computer la colonna resta ferma e scorre dentro */}
      <div className="flex min-h-0 flex-col @[45rem]:overflow-y-auto @[45rem]:overscroll-contain @[45rem]:[scrollbar-width:thin]">
        <div className="px-3 pb-3">
          <PlanCalendar
            period={period}
            weeks={weeksOf(period, mine, today)}
            picked={day}
            onPick={setPicked}
          />
        </div>
        {can === null ? (
          s.q.error ? (
            <div role="alert" className="flex flex-col items-start gap-3 border-t border-line p-4">
              <p className="text-sm text-bad">Non riesco a leggere il piano.</p>
              <Button className="max-md:h-11" onClick={s.q.reload}>
                Riprova
              </Button>
            </div>
          ) : (
            <div
              role="status"
              aria-label="Leggo il piano"
              className="flex flex-col gap-3 border-t border-line p-4"
            >
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          )
        ) : (
          <>
            {todo && month ? (
              <ul className="border-t border-line p-4">
                <TodoRow t={todo} month={month} acts={s.actsFor(month)} main compact />
              </ul>
            ) : null}
            {others.length > 0 ? (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2 text-[13px] text-text-dim">
                Aspetta te anche
                {others.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => go(p)}
                    className="min-h-8 font-semibold text-signal underline underline-offset-4 max-md:min-h-11"
                  >
                    {monthName(p)}
                  </button>
                ))}
              </p>
            ) : null}
            {day ? (
              <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-1.5">
                <h3 className="text-sm font-semibold first-letter:uppercase">{dayName(day)}</h3>
                <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => setPicked(null)}>
                  Tutto il mese
                </Button>
              </div>
            ) : null}
            {mine.length > 0 ? (
              <Outings
                key={`${period}:${day ?? ''}`}
                entries={day ? mine.filter((e) => e.day === day) : mine}
                today={day ?? today}
                s={s}
              />
            ) : (
              <EmptyMonth s={s} month={month} manage={manage} onTab={onTab} />
            )}
            {months.length > 0 && !manage ? (
              <div className="border-t border-line p-3">
                <Button variant="ghost" className="w-full max-md:h-11" onClick={() => onTab('social')}>
                  Gestisci {month && monthLine(month) ? 'il mese' : 'i mesi'}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
