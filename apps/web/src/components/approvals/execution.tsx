'use client';

import { type MediaItemResult, mediaResultsOf, montageResultOf } from '@hq/core/browser';
import { Button, cn } from '@hq/ui';
import { CheckCircle, Clock, Question, Warning } from '@phosphor-icons/react';
import { WorkOrb } from '@/components/work-orb';
import type { DraftExecution, DraftView } from '@/data/types';
import { runsByItself } from '@/lib/esecuzione';
import { dateTime } from '@/lib/fmt';
import { smsCostText } from '@/lib/sms';
import { doneText, executionText, isSocialDraft, waitsForMe } from './logic';

export type ExecutionAct = 'retry' | 'done' | 'happened' | 'not-happened';

const ICON = { queued: Clock, not_started: Warning, failed: Warning, unverified: Question } as const;

/** Il file generato, su Drive: si apre in un'altra scheda. */
function FileLink({ r }: { r: Pick<MediaItemResult, 'etichetta' | 'file'> }) {
  if (!r.file || !/^https:\/\//.test(r.file.url)) return <span className="font-medium">{r.etichetta}</span>;
  return (
    <a
      href={r.file.url}
      target="_blank"
      rel="noreferrer noopener"
      title={r.file.nome}
      className="inline-flex items-center font-medium text-text underline decoration-line-strong underline-offset-4 hover:decoration-text max-md:min-h-11"
    >
      {r.etichetta}
    </a>
  );
}

/** A che punto è un file: mentre il computer lavora ciò che non è pronto è in arrivo, non un guasto. */
function itemText(r: MediaItemResult, state: DraftExecution['state']): string {
  if (r.stato === 'salvata') return r.file ? 'su Drive' : (r.motivo ?? 'su MuAPI');
  if (state === 'running') return r.motivo === 'non ancora inviata' ? 'in attesa' : 'in lavorazione';
  if (r.stato === 'da-verificare') return 'da controllare';
  return r.motivo ?? 'non riuscita';
}

/**
 * A che punto è una bozza approvata che HQ fa da solo (decisione 560): in coda, al lavoro, non riuscita, o senza un esito
 * certo. Quando serve una persona, i pulsanti sono qui.
 */
export function ExecutionPanel({
  v,
  busy,
  error,
  onAct,
}: {
  v: DraftView;
  busy: ExecutionAct | null;
  error: string | null;
  onAct: (a: ExecutionAct) => void;
}) {
  if (!runsByItself(v.executionMode)) return null;
  if (v.draft.status === 'executed') {
    const reel = montageResultOf(v.draft.executionResult)?.file ?? null;
    const made: Pick<MediaItemResult, 'id' | 'etichetta' | 'file'>[] = [
      // il reel montato è ciò che esce: viene prima delle clip da cui nasce
      ...(reel ? [{ id: 'reel', etichetta: 'Il reel montato', file: reel }] : []),
      ...mediaResultsOf(v.draft.executionResult).filter((r) => r.file),
    ];
    return (
      <div className="flex items-start gap-2 text-sm text-text-dim">
        <CheckCircle size={17} weight="fill" aria-hidden className="mt-0.5 shrink-0 text-ok" />
        <div className="min-w-0">
          <p>
            {doneText(v)}
            {v.draft.executedAt ? <span className="num"> {dateTime(v.draft.executedAt)}.</span> : null}
          </p>
          {made.length > 0 ? (
            <>
              <p className="mt-0.5">
                {isSocialDraft(v.draft)
                  ? 'Guarda i file prima di approvare i post.'
                  : 'Guarda i file prima che vadano in un annuncio.'}
              </p>
              <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                {made.map((r) => (
                  <li key={r.id}>
                    <FileLink r={r} />
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </div>
    );
  }
  const e = v.execution;
  if (!e) return null;
  const mine = waitsForMe(v);
  const t = executionText(v, e);
  const Icon = e.state === 'running' ? null : ICON[e.state];
  const left = mediaResultsOf(v.draft.executionResult);
  const button = (a: ExecutionAct, label: string, working: string, primary = false) => (
    <Button
      variant={primary ? 'primary' : 'secondary'}
      className="max-md:h-11"
      disabled={busy != null}
      busy={busy === a}
      onClick={() => onAct(a)}
    >
      {busy === a ? working : label}
    </Button>
  );
  return (
    <section
      aria-label="A che punto è"
      className={cn(
        'rounded-card border p-4',
        mine ? 'border-signal/60 bg-signal/5' : 'border-line bg-surface-3/25',
      )}
    >
      <h3 role="status" className="flex items-center gap-2 text-sm font-semibold">
        {Icon ? (
          <Icon size={17} aria-hidden className={cn('shrink-0', mine ? 'text-signal' : 'text-text-dim')} />
        ) : (
          <WorkOrb />
        )}
        {t.title}
      </h3>
      <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-text-dim">{t.body}</p>
      {e.note ? <p className="mt-2 max-w-[62ch] whitespace-pre-wrap break-words text-sm">{e.note}</p> : null}
      {left.length > 0 ? (
        <ul className="mt-3 flex flex-col gap-1 text-[13px]">
          {left.map((r) => (
            <li key={r.id} className="flex flex-wrap gap-x-2">
              {r.file ? <FileLink r={r} /> : <span className="font-medium">{r.etichetta}</span>}
              <span
                className={
                  r.stato === 'salvata'
                    ? 'text-ok'
                    : r.stato === 'da-verificare' && e.state === 'unverified'
                      ? 'font-medium text-signal'
                      : 'text-text-dim'
                }
              >
                {itemText(r, e.state)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {v.canRetry && v.messageCost ? (
        <p className="mt-2 text-[13px] text-text-dim">
          Riprovando confermi la spesa: {smsCostText(v.messageCost)}.
        </p>
      ) : null}
      {v.canRetry || v.canMarkDone || v.canConfirmOutcome ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {v.canRetry ? button('retry', 'Riprova', 'Riprovo…', true) : null}
          {v.canMarkDone ? button('done', 'L’ho fatta a mano', 'Salvo…', !v.canRetry) : null}
          {v.canConfirmOutcome ? (
            <>
              {button('happened', t.yes, 'Salvo…')}
              {button('not-happened', t.no, 'Salvo…')}
            </>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-bad">
          {error}
        </p>
      ) : null}
    </section>
  );
}
