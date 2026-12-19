'use client';

import { Check } from '@phosphor-icons/react';
import { useMediaQuery } from '@/lib/hooks';
import type { DemoStep } from '../format';

/** Il percorso della demo: ogni passo si spunta da solo guardando cosa c'è già nel telefono. */
export function DemoPath({ steps }: { steps: DemoStep[] }) {
  const wide = useMediaQuery('(min-width: 1024px)');
  const current = steps.findIndex((s) => !s.done);
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <details open={wide || undefined} className="group ink-panel-flat tone">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold">Il percorso della demo</span>
        <span className="num text-xs text-text-dim">
          {doneCount} di {steps.length}
        </span>
      </summary>
      <ol className="flex flex-col gap-1 border-t border-line px-4 py-3">
        {steps.map((s, i) => {
          const active = i === current;
          return (
            <li
              key={s.id}
              className="flex items-start gap-3 py-1.5"
              aria-current={active ? 'step' : undefined}
            >
              <span
                className={`num grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 border-ink text-xs font-bold ${s.done ? 'bg-ok text-cave' : active ? 'bg-signal text-signal-ink' : 'bg-surface-3 text-text-dim'}`}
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
    </details>
  );
}
