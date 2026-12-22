'use client';

import type { Lesson } from '@hq/core/browser';
import { Button, cn } from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import { useState } from 'react';
import { ConfirmDanger } from '@/components/elimina';
import { type Names, whereLabel } from '../memoria/logic';

/** Gli esempi da cui nasce una regola. Due esempi possono dire la stessa cosa: li distingue solo il posto. */
export function Examples({ list, className }: { list: Lesson['evidence']; className?: string }) {
  if (list.length === 0)
    return <p className={cn('text-sm text-text-dim', className)}>Nessun esempio allegato.</p>;
  return (
    <ul className={cn('flex flex-col gap-2 text-sm text-text-dim [overflow-wrap:anywhere]', className)}>
      {list.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: esempi senza id, l'ordine è fisso
        <li key={i}>{e.summary}</li>
      ))}
    </ul>
  );
}

// fuori dal componente: una funzione nuova a ogni disegno si riprenderebbe il fuoco ogni volta
const focusMe = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

/** Una regola già decisa: in una riga cosa dice e per chi vale; aperta, da dove viene e il pulsante per ritirarla. */
export function Rule({
  x,
  names,
  busy = false,
  onRetire,
}: {
  x: Lesson;
  names: Names;
  busy?: boolean;
  /** Assente: è già ritirata, o chi guarda non può decidere. */
  onRetire?: (() => void) | undefined;
}) {
  // null = mai chiesto: solo dopo un «No» il fuoco torna sul pulsante
  const [ask, setAsk] = useState<boolean | null>(null);
  return (
    <details className="group/regola">
      <summary className="flex min-h-12 cursor-pointer list-none items-start gap-3 rounded-ctl px-2 py-3 transition-colors hover:bg-surface-3/40 [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={14}
          weight="bold"
          aria-hidden
          className="mt-1 shrink-0 text-text-faint transition-transform duration-200 ease-out-quart group-open/regola:rotate-90 motion-reduce:transition-none"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-x-6 gap-y-0.5 [overflow-wrap:anywhere] @2xl:flex-row @2xl:items-baseline @2xl:justify-between">
          <span className="min-w-0 max-w-[68ch] text-sm leading-relaxed">{x.text}</span>
          <span className="text-xs text-text-dim @2xl:max-w-[32%] @2xl:shrink-0 @2xl:text-right">
            {whereLabel(x, names)}
          </span>
        </span>
      </summary>
      <div className="flex flex-col items-start gap-4 pt-1 pr-2 pb-4 pl-[2.125rem]">
        <div>
          <p className="text-xs font-semibold">Da dove viene</p>
          <Examples list={x.evidence} className="mt-1.5 max-w-[68ch]" />
        </div>
        {!onRetire ? null : ask ? (
          <div ref={focusMe} tabIndex={-1} className="w-full outline-none">
            <ConfirmDanger
              text="Vuoi ritirare questa regola? Gli agenti non la leggeranno più e non si può riattivare."
              yesLabel="Sì, ritira"
              busy={busy}
              onYes={onRetire}
              onNo={() => setAsk(false)}
            />
          </div>
        ) : (
          <Button
            ref={ask === false ? focusMe : undefined}
            size="sm"
            className="max-md:h-11"
            onClick={() => setAsk(true)}
          >
            Ritira
          </Button>
        )}
      </div>
    </details>
  );
}
