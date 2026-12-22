'use client';

import type { Lesson } from '@hq/core/browser';
import { Button, cn } from '@hq/ui';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import { useState } from 'react';
import { dateShort } from '@/lib/fmt';
import { type Names, whereLabel } from '../memoria/logic';
import { Examples } from './rule';

/** Quanti esempi si leggono subito: sul telefono la regola sta sotto, e deve restare vicina. */
const SHOWN = 3;

/** Le regole che aspettano il tuo ok, una alla volta: cosa è successo, cosa farebbero d'ora in poi. */
export function Proposals({
  lessons,
  names,
  can,
  busy,
  onDecide,
}: {
  lessons: Lesson[];
  names: Names;
  can: boolean;
  busy: { id: string; status: Lesson['status'] } | null;
  onDecide: (x: Lesson, status: Lesson['status']) => void;
}) {
  const [at, setAt] = useState(0);
  const i = Math.min(at, lessons.length - 1);
  const x = lessons[i];
  if (!x) return null;
  const doing = busy?.id === x.id ? busy.status : null;
  const more = x.evidence.slice(SHOWN);
  return (
    <section
      aria-labelledby="da-decidere"
      className={cn(
        'rounded-card border p-5 @2xl:p-6',
        // l'ambra vuol dire «tocca a te»: chi non decide legge le stesse proposte senza essere chiamato
        can ? 'border-signal/45 bg-warn-surface/70' : 'border-line bg-surface-3/20',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="da-decidere" className={cn('font-display text-xl', can && 'text-warn-text')}>
          {can ? 'Aspetta il tuo ok' : 'Regole proposte'}
        </h2>
        {lessons.length > 1 ? (
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="w-9 px-0 max-md:h-11 max-md:w-11"
              aria-label="Proposta precedente"
              disabled={i === 0}
              onClick={() => setAt(i - 1)}
            >
              <CaretLeft size={16} aria-hidden />
            </Button>
            <span className="num text-sm text-text-dim" aria-live="polite">
              {i + 1} di {lessons.length}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="w-9 px-0 max-md:h-11 max-md:w-11"
              aria-label="Proposta successiva"
              disabled={i === lessons.length - 1}
              onClick={() => setAt(i + 1)}
            >
              <CaretRight size={16} aria-hidden />
            </Button>
          </div>
        ) : null}
      </div>

      <div key={x.id} className="mt-3 [overflow-wrap:anywhere] motion-safe:animate-rise">
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-dim">
          <span className="min-w-0 font-medium text-text">{whereLabel(x, names)}</span>
          <span className="num">proposta il {dateShort(x.createdAt)}</span>
        </p>
        <div className="mt-5 grid grid-cols-1 gap-x-7 gap-y-5 @2xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-text-dim">Cosa è successo</h3>
            <Examples list={x.evidence.slice(0, SHOWN)} className="mt-2" />
            {more.length > 0 ? (
              <details className="group/altri mt-1">
                <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-sm font-semibold max-md:min-h-11 [&::-webkit-details-marker]:hidden">
                  <CaretRight
                    size={12}
                    weight="bold"
                    aria-hidden
                    className="transition-transform duration-200 ease-out-quart group-open/altri:rotate-90 motion-reduce:transition-none"
                  />
                  {more.length === 1 ? 'Un altro esempio' : `Altri ${more.length} esempi`}
                </summary>
                <Examples list={more} className="mt-1" />
              </details>
            ) : null}
          </div>
          <div className="min-w-0 @2xl:border-l @2xl:border-line-strong @2xl:pl-7">
            <h3 className="text-sm font-semibold text-text-dim">D&rsquo;ora in poi</h3>
            <p className="mt-2 max-w-[56ch] text-lg leading-relaxed font-medium">{x.text}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-2">
          <Button
            variant={can ? 'primary' : 'secondary'}
            className="max-md:h-11 max-md:flex-1"
            busy={doing === 'active'}
            disabled={!can || doing != null}
            onClick={() => onDecide(x, 'active')}
          >
            Attiva la regola
          </Button>
          <Button
            className="max-md:h-11"
            busy={doing === 'retired'}
            disabled={!can || doing != null}
            onClick={() => onDecide(x, 'retired')}
          >
            Scarta
          </Button>
          {!can ? <span className="text-sm text-text-dim">Decidono Capo e Manager.</span> : null}
        </div>
      </div>
    </section>
  );
}
