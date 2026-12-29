'use client';

import { clientPlanMessage, type SocialMonth, type SocialMonthItem, socialDateText } from '@hq/core/browser';
import { Badge, Button, buttonClass, cn, Field, Panel, PanelHeader, Textarea } from '@hq/ui';
import { CaretRight, Check, Copy } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import { Disclosure } from '@/app/(app)/clienti/_ui';
import { useToast } from '@/components/toast';
import type { SocialClientAnswer } from '@/data/types';
import {
  itemKind,
  localParts,
  type Mate,
  monthLine,
  monthName,
  stateText,
  stepsOf,
  TONE_COLOR,
  type Todo,
  type Tone,
  todosOf,
  turnOnLabel,
} from '@/lib/social-mese';

export interface MonthActs {
  /** Ciò che sta partendo adesso (la chiave della cosa da fare); null = niente. */
  busy: string | null;
  /** `turnOn`: gli agenti spenti da accendere prima. */
  write: (turnOn: readonly Mate[]) => void;
  approvePlan: (draftId: string) => void;
  answer: (a: SocialClientAnswer) => void;
  resume: (turnOn: readonly Mate[]) => void;
  approvePosts: (draftIds: string[]) => void;
  confirmOut: (draftIds: string[]) => void;
  openItem: (ref: string) => void;
}

/** I quattro passi del mese, in ordine: dove siamo si vede dalla barra e si legge da `aria-current`. */
export function Steps({ step, tone }: { step: SocialMonth['step']; tone: Tone }) {
  return (
    <ol className="grid grid-cols-4 gap-2" aria-label="A che punto è il mese">
      {stepsOf(step).map((s) => (
        <li key={s.label} aria-current={s.state === 'adesso' ? 'step' : undefined}>
          <span
            aria-hidden
            className="block h-1.5 rounded-full"
            style={{
              background:
                s.state === 'fatto'
                  ? 'var(--color-ok)'
                  : s.state === 'adesso'
                    ? (TONE_COLOR[tone] ?? 'var(--color-line-strong)')
                    : 'var(--color-line)',
            }}
          />
          <span
            className={cn(
              'mt-2 block text-xs leading-snug @xl:text-[13px]',
              s.state === 'adesso' ? 'font-semibold text-text' : 'text-text-dim',
            )}
          >
            {s.state === 'fatto' ? (
              <>
                {s.label.split(' ').slice(0, -1).join(' ')}{' '}
                {/* la spunta non va a capo da sola: resta attaccata all'ultima parola */}
                <span className="whitespace-nowrap">
                  {s.label.split(' ').at(-1)}
                  <Check
                    size={13}
                    weight="bold"
                    className="ml-1 inline align-[-0.1em] text-ok"
                    aria-label="fatto"
                  />
                </span>
              </>
            ) : (
              s.label
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function ClientAnswer({ month, acts, compact }: { month: SocialMonth; acts: MonthActs; compact: boolean }) {
  const toast = useToast();
  const [changes, setChanges] = useState(false);
  const [notes, setNotes] = useState('');
  // nella colonna stretta il messaggio si legge solo se non si riesce a copiarlo: le uscite sono già lì sotto
  const [read, setRead] = useState(!compact);
  const message = clientPlanMessage(month);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast('Messaggio copiato: incollalo dove scrivi al cliente.', 'ok');
    } catch {
      setRead(true);
      toast('Non riesco a copiare: apri «Leggi il messaggio» e selezionalo.', 'error');
    }
  };
  const busy = acts.busy === 'client';
  const size = compact ? 'sm' : 'md';
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button size={size} className="max-md:h-11 max-md:w-full max-md:text-sm" onClick={() => void copy()}>
          <Copy size={16} aria-hidden />
          Copia il messaggio
        </Button>
        <Button
          variant="primary"
          size={size}
          className="max-md:h-11 max-md:w-full max-md:text-sm"
          busy={busy && !changes}
          disabled={acts.busy !== null}
          onClick={() => acts.answer({ answer: 'yes' })}
        >
          Il cliente ha detto sì
        </Button>
        <Button
          size={size}
          className="max-md:h-11 max-md:w-full max-md:text-sm"
          aria-expanded={changes}
          disabled={acts.busy !== null}
          onClick={() => setChanges((v) => !v)}
        >
          Vuole modifiche
        </Button>
      </div>
      {changes ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (notes.trim()) acts.answer({ answer: 'changes', notes: notes.trim() });
          }}
        >
          <Field label="Cosa vuole cambiare" hint="Anche con le sue parole: Sole le legge così come sono.">
            {({ id, describedBy }) => (
              <Textarea
                id={id}
                aria-describedby={describedBy}
                autoFocus
                value={notes}
                rows={4}
                maxLength={4000}
                className="max-md:text-base"
                placeholder="Per esempio: nell’uscita 3 parlate del corso del sabato."
                onChange={(e) => setNotes(e.target.value)}
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="primary"
            className="self-start max-md:h-11 max-md:w-full"
            busy={busy}
            disabled={!notes.trim() || acts.busy !== null}
          >
            Fai riscrivere il piano
          </Button>
        </form>
      ) : null}
      {read ? (
        <Disclosure summary="Leggi il messaggio per il cliente">
          <p className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-ctl border border-line bg-cave-deep/45 p-3 text-sm leading-relaxed [overflow-wrap:anywhere]">
            {message}
          </p>
        </Disclosure>
      ) : null}
    </div>
  );
}

/** Approvarne tanti insieme vuole due tocchi: il secondo dice quanti sono e quando esce il primo. */
function ApprovePosts({
  month,
  ids,
  acts,
  main,
}: {
  month: SocialMonth;
  ids: string[];
  acts: MonthActs;
  main: boolean;
}) {
  const [ask, setAsk] = useState(false);
  const first = month.items.find((i) => i.posts.some((p) => ids.includes(p.draftId) && p.automatic));
  const busy = acts.busy === 'post_ok';
  if (!ask && !busy)
    return (
      <Button
        variant={main ? 'primary' : 'secondary'}
        className="max-md:h-11 max-md:w-full"
        onClick={() => setAsk(true)}
      >
        {ids.length === 1 ? 'Approva il post' : `Approva i ${ids.length} post`}
      </Button>
    );
  return (
    <div className="flex w-full flex-col gap-2.5">
      <p className="text-sm">
        {ids.length === 1 ? 'Approvi questo post?' : `Approvi ${ids.length} post? Qui sotto li puoi leggere.`}
        {first ? ` Il primo esce ${socialDateText(first.at)}.` : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          className="max-md:h-11 max-md:flex-1"
          busy={busy}
          onClick={() => acts.approvePosts(ids)}
        >
          Sì, approva
        </Button>
        <Button
          variant="ghost"
          className="max-md:h-11 max-md:flex-1"
          disabled={busy}
          onClick={() => setAsk(false)}
        >
          Annulla
        </Button>
      </div>
    </div>
  );
}

const draftHref = (id: string) => `/approvazioni?bozza=${encodeURIComponent(id)}`;

export function TodoRow({
  t,
  month,
  acts,
  main,
  compact = false,
}: {
  t: Todo;
  month: SocialMonth;
  acts: MonthActs;
  main: boolean;
  /** Nella colonna del piano: pulsanti più piccoli, per lasciare posto alle uscite. */
  compact?: boolean;
}) {
  const variant = main ? 'primary' : 'secondary';
  const wide = 'max-md:h-11 max-md:w-full';
  const a = t.act;
  const busy = acts.busy === t.key;
  const off = acts.busy !== null;
  const action =
    a === null ? null : a.type === 'write' ? (
      <Button
        variant={variant}
        className={wide}
        busy={busy}
        disabled={off}
        onClick={() => acts.write(a.turnOn)}
      >
        {a.turnOn.length > 0 ? turnOnLabel(a.turnOn, 'falle scrivere il piano') : 'Fallo scrivere a Sole'}
      </Button>
    ) : a.type === 'approve_plan' ? (
      <>
        <Button
          variant={variant}
          className={wide}
          busy={busy}
          disabled={off}
          onClick={() => acts.approvePlan(a.draftId)}
        >
          Approva il piano
        </Button>
        <Link href={draftHref(a.draftId)} className={buttonClass('secondary', 'md', wide)}>
          Modifica o rifiuta
        </Link>
      </>
    ) : a.type === 'resume' ? (
      <Button
        variant={variant}
        className={wide}
        busy={busy}
        disabled={off}
        onClick={() => acts.resume(a.turnOn)}
      >
        {turnOnLabel(a.turnOn, 'riprendi')}
      </Button>
    ) : a.type === 'approve_posts' ? (
      <ApprovePosts month={month} ids={a.draftIds} acts={acts} main={main} />
    ) : a.type === 'confirm_out' ? (
      <Button
        variant={variant}
        className={wide}
        busy={busy}
        disabled={off}
        onClick={() => acts.confirmOut(a.draftIds)}
      >
        {a.draftIds.length === 1 ? 'Sì, è uscito' : 'Sì, sono usciti tutti'}
      </Button>
    ) : a.type === 'drafts' ? (
      a.draftIds.map((id, i) => (
        <Link key={id} href={draftHref(id)} className={buttonClass(variant, 'md', wide)}>
          {a.draftIds.length > 1 ? `${a.label} (${i + 1} di ${a.draftIds.length})` : a.label}
        </Link>
      ))
    ) : a.type === 'item' ? (
      <Button variant={variant} className={wide} onClick={() => acts.openItem(a.ref)}>
        {a.label}
      </Button>
    ) : null;
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="mt-[0.45rem] h-2 w-2 shrink-0 rounded-full"
          style={{ background: TONE_COLOR[t.tone] ?? 'var(--color-off)' }}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-snug">{t.text}</p>
          {t.detail ? <p className="mt-0.5 max-w-[62ch] text-sm text-text-dim">{t.detail}</p> : null}
          {action ? <div className="mt-3 flex flex-wrap gap-2">{action}</div> : null}
          {a?.type === 'client' ? <ClientAnswer month={month} acts={acts} compact={compact} /> : null}
        </div>
      </div>
    </li>
  );
}

const dayFmt = new Intl.DateTimeFormat('it-IT', { weekday: 'short', timeZone: 'Europe/Rome' });

function ItemRow({ i, onOpen }: { i: SocialMonthItem; onOpen: () => void }) {
  const s = stateText(i.state);
  const { day, time } = localParts(i.at);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-3/40 @xl:gap-4"
      >
        <span className="w-12 shrink-0 text-center">
          <span className="block text-xs text-text-dim">{dayFmt.format(new Date(i.at))}</span>
          <span className="num block font-display text-xl leading-tight">{Number(day.slice(8))}</span>
          <span className="num block text-xs text-text-dim">{time}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-medium text-text">{i.theme}</span>
          <span className="block text-[13px] text-text-dim">{itemKind(i)}</span>
          <Badge color={TONE_COLOR[s.tone]} className="mt-1.5 @xl:hidden">
            {s.label}
          </Badge>
        </span>
        <Badge color={TONE_COLOR[s.tone]} className="hidden shrink-0 @xl:inline-flex">
          {s.label}
        </Badge>
        <CaretRight size={14} className="shrink-0 text-text-faint" aria-hidden />
      </button>
    </li>
  );
}

/** Un mese: a che punto è, cosa tocca fare adesso, le uscite una per una. */
export function MonthView({
  month,
  can,
  acts,
}: {
  month: SocialMonth;
  can: Parameters<typeof todosOf>[1];
  acts: MonthActs;
}) {
  const todos = todosOf(month, can);
  const main = todos.findIndex((t) => t.act !== null);
  const name = monthName(month.period);
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <div className="flex flex-col gap-5 p-4 @xl:p-5">
          {month.step === 'cancelled' ? null : (
            <Steps
              step={month.step}
              tone={todos[0]?.tone === 'bad' ? 'signal' : (todos[0]?.tone ?? 'info')}
            />
          )}
          <h2 className="sr-only">Cosa resta da fare per {name}</h2>
          <ul className="flex flex-col divide-y divide-line">
            {todos.map((t, i) => (
              <TodoRow key={t.key} t={t} month={month} acts={acts} main={i === main} />
            ))}
          </ul>
          {month.clientNotes ? (
            <div>
              <p className="text-xs font-medium text-text-dim">Cosa ha chiesto il cliente</p>
              <p className="mt-1 max-w-[68ch] whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
                {month.clientNotes}
              </p>
            </div>
          ) : null}
        </div>
      </Panel>
      {month.items.length > 0 ? (
        // sul computer le uscite sono già nella colonna del piano, di fianco (decisione 584)
        <Panel className="@min-[45rem]/cliente:hidden">
          <PanelHeader title={`Le uscite di ${name}`} aside={monthLine(month)} />
          <ul className="flex flex-col divide-y divide-line">
            {month.items.map((i) => (
              <ItemRow key={i.ref} i={i} onOpen={() => acts.openItem(i.ref)} />
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
