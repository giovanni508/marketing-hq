'use client';

import { Button, Details } from '@hq/ui';
import { Check } from '@phosphor-icons/react';
import type { DemoStep } from '../format';

/** Il percorso della demo: ogni passo si spunta da solo guardando cosa c'è già nel telefono. */
export function DemoPath({ steps }: { steps: DemoStep[] }) {
  const current = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <Details
      label={`Il percorso della demo, ${doneCount} di ${steps.length} passi fatti`}
      align="end"
      className="max-h-[70dvh] overflow-y-auto"
      trigger={
        <Button className="max-md:h-11">
          <span>
            Percorso<span className="max-md:hidden"> della demo</span>
          </span>
          <span className="num text-text-dim">
            {doneCount}/{steps.length}
          </span>
        </Button>
      }
    >
      <ol className="flex flex-col gap-1">
        {steps.map((s, i) => {
          const active = i === current;
          return (
            <li
              key={s.id}
              className="flex items-start gap-3 py-1.5"
              aria-current={active ? 'step' : undefined}
            >
              <span
                className={`num grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line text-xs font-bold ${s.done ? 'bg-ok text-cave' : active ? 'bg-text text-cave' : 'bg-surface-3 text-text-dim'}`}
              >
                {s.done ? <Check size={13} weight="bold" aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={`block text-sm font-semibold ${s.done ? 'text-text-dim' : ''}`}>
                  {s.title}
                  {s.done ? <span className="sr-only"> (fatto)</span> : null}
                </span>
                {active ? <span className="block text-xs text-text-dim">{s.hint}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </Details>
  );
}
