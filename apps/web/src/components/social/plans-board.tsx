'use client';

import { cn } from '@hq/ui';
import { SquaresFour } from '@phosphor-icons/react';
import { ClientMark } from '@/app/(app)/clienti/_ui';
import { type AgendaEntry, entryLabel, initialsOf, type PlanRow, toConnect } from '@/lib/piani';
import { dayName, type PlanDay } from '@/lib/piano-cliente';
import { monthName, stateText, TONE_COLOR, type Tone } from '@/lib/social-mese';
import { FORMAT_ICON, tint, WEEKDAYS } from './plan-column';
import { RowAccount, RowConnect } from './post-accounts';

const dot = (tone: Tone) => ({ background: TONE_COLOR[tone] ?? 'var(--color-off)' });

const rowClass =
  'flex shrink-0 items-center gap-2.5 rounded-ctl border border-line px-3 text-left transition-colors hover:bg-surface-3/40 aria-pressed:border-line-strong aria-pressed:bg-surface-3 @min-[45rem]/piani:hover:bg-transparent @min-[45rem]/piani:aria-pressed:bg-transparent max-w-[15rem] h-11 @min-[45rem]/piani:h-auto @min-[45rem]/piani:w-full @min-[45rem]/piani:max-w-none @min-[45rem]/piani:items-start @min-[45rem]/piani:border-0 @min-[45rem]/piani:bg-transparent @min-[45rem]/piani:px-2.5 @min-[45rem]/piani:py-2.5';
/** Sul computer si accende tutta la voce, con il suo Instagram: il pulsante da solo ne lascerebbe fuori un pezzo. */
const itemClass = (on: boolean) =>
  cn(
    'shrink-0 @min-[45rem]/piani:rounded-ctl @min-[45rem]/piani:border @min-[45rem]/piani:transition-colors',
    on
      ? '@min-[45rem]/piani:border-line-strong @min-[45rem]/piani:bg-surface-3'
      : '@min-[45rem]/piani:border-transparent @min-[45rem]/piani:hover:bg-surface-3/40',
  );
/** Sul telefono i clienti sono una striscia da scorrere: resta il nome, il resto si legge scegliendolo. */
const wideOnly = 'hidden @min-[45rem]/piani:block';

/** I clienti a sinistra: a che punto è ognuno nel mese che si guarda. Toccandone uno resta solo il suo piano. */
export function ClientPlans({
  rows,
  total,
  picked,
  onPick,
  onConnect,
}: {
  rows: readonly PlanRow[];
  total: number;
  picked: string | null;
  onPick: (id: string | null) => void;
  /** Apre il foglio che collega l'Instagram di quel cliente. */
  onConnect: (id: string) => void;
}) {
  return (
    <ul className="relative -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] @min-[45rem]/piani:mx-0 @min-[45rem]/piani:flex-col @min-[45rem]/piani:gap-0.5 @min-[45rem]/piani:p-1.5">
      <li className={itemClass(picked === null)}>
        <button
          type="button"
          aria-pressed={picked === null}
          onClick={() => onPick(null)}
          className={rowClass}
        >
          <span
            aria-hidden
            className={cn(
              wideOnly,
              '@min-[45rem]/piani:grid h-9 w-9 shrink-0 place-items-center rounded-ctl border border-line-strong bg-surface-3/70 text-text-dim',
            )}
          >
            <SquaresFour size={18} />
          </span>
          <span className="min-w-0 flex-1 self-center text-sm font-semibold text-text">Tutti i clienti</span>
          <span className="num self-center text-xs text-text-dim">
            {total}
            <span className="sr-only"> uscite</span>
          </span>
        </button>
      </li>
      {rows.map((r) => (
        <li key={r.id} className={itemClass(picked === r.id)}>
          <button
            type="button"
            aria-pressed={picked === r.id}
            onClick={() => onPick(picked === r.id ? null : r.id)}
            className={rowClass}
          >
            <ClientMark name={r.name} className={cn(wideOnly, '@min-[45rem]/piani:grid h-9 w-9 text-sm')} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold leading-snug text-text @min-[45rem]/piani:whitespace-normal @min-[45rem]/piani:break-words">
                {r.name}
              </span>
              <span className={cn(wideOnly, 'mt-0.5 text-[13px] leading-snug text-text-dim')}>
                <span
                  aria-hidden
                  className="mr-1.5 inline-block h-2 w-2 rounded-full align-[1px]"
                  style={dot(r.tone)}
                />
                {r.text}
              </span>
              {r.also ? (
                <span
                  className={cn(
                    wideOnly,
                    'mt-0.5 text-xs leading-snug',
                    r.also.tone === 'signal' ? 'font-semibold text-signal' : 'text-text-dim',
                  )}
                >
                  {r.also.text}
                </span>
              ) : null}
              {toConnect(r.accounts) ? null : (
                <span className={cn(wideOnly, 'mt-1')}>
                  <RowAccount name={r.accounts.instagram} />
                </span>
              )}
            </span>
            {r.mine ? (
              <span className="h-2 w-2 shrink-0 rounded-full bg-signal @min-[45rem]/piani:hidden">
                <span className="sr-only">aspetta te</span>
              </span>
            ) : null}
            <span className="num shrink-0 text-xs text-text-dim @min-[45rem]/piani:mt-0.5">
              {r.n}
              <span className="sr-only"> uscite</span>
            </span>
          </button>
          {/* un pulsante non sta dentro un altro: questo è sotto la riga, allineato al nome */}
          {toConnect(r.accounts) ? (
            <div className={cn(wideOnly, 'pb-2.5 pl-14')}>
              <RowConnect name={r.name} onConnect={() => onConnect(r.id)} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Quante uscite si leggono in una casella prima del «+2». */
const PER_DAY = 3;

function Chip({ e, many, onOpen }: { e: AgendaEntry; many: boolean; onOpen: () => void }) {
  const color = TONE_COLOR[stateText(e.item.state).tone];
  const Glyph = FORMAT_ICON[e.item.format];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={entryLabel(e)}
      title={many ? `${e.client.name}, ${e.time}: ${e.item.theme}` : `${e.time}: ${e.item.theme}`}
      className="flex h-6 w-full min-w-0 items-center gap-1 rounded-[8px] border px-1.5 text-left text-[11.5px] leading-none text-text transition-[border-color] hover:border-line-strong"
      style={{ background: tint(color, 16), borderColor: tint(color, 36) }}
    >
      <Glyph
        size={13}
        weight={e.item.format === 'story' ? 'bold' : 'fill'}
        aria-hidden
        className="shrink-0"
        style={{ color: color ?? 'var(--color-text-dim)' }}
      />
      {many ? (
        <span className="truncate font-semibold @min-[50rem]/mese:hidden">{initialsOf(e.client.name)}</span>
      ) : null}
      <span className={cn('num shrink-0', many && 'hidden @min-[72rem]/mese:inline')}>{e.time}</span>
      <span
        className={cn(
          'hidden min-w-0 truncate @min-[50rem]/mese:inline',
          many ? 'font-semibold' : 'text-text-dim',
        )}
      >
        {many ? e.client.name : e.item.theme}
      </span>
    </button>
  );
}

/** Il mese a tutta larghezza: in ogni giorno le uscite di chi si sta guardando, che si aprono con un tocco. */
export function BoardCalendar({
  period,
  weeks,
  many,
  picked,
  onPick,
  onOpen,
}: {
  period: string;
  weeks: (PlanDay<AgendaEntry> | null)[][];
  /** Si guardano più clienti insieme: ogni uscita dice di chi è. */
  many: boolean;
  picked: string | null;
  onPick: (day: string | null) => void;
  onOpen: (e: AgendaEntry) => void;
}) {
  return (
    <div className="@container/mese">
      <table className="w-full table-fixed border-separate border-spacing-1">
        <caption className="sr-only">Calendario di {monthName(period)}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map(([name, short]) => (
              <th key={name} scope="col" abbr={name} className="pb-1 text-xs font-medium text-text-dim">
                {short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.find((d) => d)?.day}>
              {w.map((d, i) => (
                <td key={d?.day ?? `vuoto-${WEEKDAYS[i]?.[1]}`} className="h-[6.75rem] p-0 align-top">
                  {d ? (
                    <div
                      className={cn(
                        'flex h-full flex-col gap-1 rounded-chip border p-1',
                        picked === d.day
                          ? 'border-line-strong bg-surface-3/50'
                          : 'border-line bg-surface-3/15',
                      )}
                    >
                      <DayNumber
                        d={d}
                        on={picked === d.day}
                        onPick={() => onPick(picked === d.day ? null : d.day)}
                      />
                      {(d.entries.length > PER_DAY ? d.entries.slice(0, PER_DAY - 1) : d.entries).map((e) => (
                        <Chip key={e.key} e={e} many={many} onOpen={() => onOpen(e)} />
                      ))}
                      {d.entries.length > PER_DAY ? (
                        <button
                          type="button"
                          onClick={() => onPick(d.day)}
                          className="num h-6 rounded-[8px] px-1.5 text-left text-[11.5px] font-semibold leading-none text-text-dim hover:text-text"
                        >
                          +{d.entries.length - PER_DAY + 1}
                          <span className="sr-only"> uscite di {dayName(d.day)}</span>
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayNumber({ d, on, onPick }: { d: PlanDay<AgendaEntry>; on: boolean; onPick: () => void }) {
  const look = cn(
    'num grid h-6 min-w-6 place-items-center self-start rounded-full px-1 text-xs leading-none',
    d.today ? 'bg-text font-semibold text-cave-deep' : d.past ? 'text-text-faint' : 'text-text-dim',
  );
  if (d.entries.length === 0)
    return (
      <span className={look}>
        {d.n}
        {d.today ? <span className="sr-only"> oggi</span> : null}
      </span>
    );
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`${d.today ? 'Oggi, ' : ''}${dayName(d.day)}: ${d.entries.length === 1 ? 'un’uscita' : `${d.entries.length} uscite`}`}
      onClick={onPick}
      className={cn(look, !d.today && 'hover:bg-surface-3 hover:text-text')}
    >
      {d.n}
    </button>
  );
}

const LEGEND: readonly [Tone, string][] = [
  ['signal', 'tocca a te'],
  ['info', 'in lavorazione'],
  ['ok', 'programmata o uscita'],
  ['bad', 'non riuscita'],
  ['quiet', 'solo nel piano'],
];

/** Cosa vogliono dire i colori del calendario. */
export function BoardLegend({ tones }: { tones: ReadonlySet<Tone> }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-dim">
      {LEGEND.filter(([t]) => tones.has(t)).map(([t, label]) => (
        <li key={t} className="flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 rounded-full" style={dot(t)} />
          {label}
        </li>
      ))}
    </ul>
  );
}
