import type { AgentCatalogEntry } from '@hq/core/browser';
import { AgentAvatar, cn } from '@hq/ui';
import { Check } from '@phosphor-icons/react';
import type { Bench } from '@/lib/officina';

/**
 * Il binario delle cinque stazioni. L'eroe sta su quella dove lavora adesso; se il revisore rimanda il lavoro lo si
 * vede tornare indietro. È l'unica cosa che si muove da sola in questa schermata.
 */
export function StepRail({
  steps,
  agent,
  attempt = 1,
  working,
}: {
  steps: Bench['steps'];
  agent: AgentCatalogEntry;
  attempt?: number;
  /** Falso a lavoro finito: l'anello acqua si spegne. */
  working: boolean;
}) {
  const now = steps.findIndex((s) => s.state === 'ora');
  const at = now < 0 ? steps.length - 1 : now;
  const pct = (at / (steps.length - 1)) * 100;
  return (
    <div className="relative overflow-x-clip">
      <div
        aria-hidden
        className="absolute left-[10%] right-[10%] top-[22px] h-[3px] rounded-full bg-surface-3"
      >
        <span
          className="absolute inset-0 origin-left rounded-full bg-live transition-transform duration-[900ms] ease-lastra"
          style={{ transform: `scaleX(${pct / 100})` }}
        />
        <span
          className="absolute inset-x-0 top-1/2 z-10 transition-transform duration-[900ms] ease-lastra"
          style={{ transform: `translateX(${pct}%)` }}
        >
          <AgentAvatar
            name={agent.name}
            color={agent.color}
            size={46}
            live={working}
            className="-translate-x-1/2 -translate-y-1/2 ring-4 ring-surface-1"
          />
        </span>
      </div>
      <ol aria-label="A che punto è" className="grid grid-cols-5 text-center">
        {steps.map((s) => (
          <li key={s.key} aria-current={s.state === 'ora' ? 'step' : undefined}>
            <span className="grid h-[46px] place-items-center">
              <span
                aria-hidden
                className={cn(
                  'relative grid h-[18px] w-[18px] place-items-center rounded-full border-2 transition-colors duration-500',
                  s.state === 'dopo' ? 'border-surface-3 bg-surface-1' : 'border-live bg-live text-live-ink',
                )}
              >
                {s.state === 'fatto' ? <Check size={10} weight="bold" /> : null}
              </span>
            </span>
            <span
              className={cn(
                'mt-1 block text-[11.5px] leading-tight @lg:text-[13px]',
                s.state === 'ora'
                  ? 'font-semibold text-text'
                  : s.state === 'fatto'
                    ? 'text-text-dim'
                    : 'text-text-faint',
              )}
            >
              {s.label}
              {s.state === 'fatto' ? <span className="sr-only"> (fatto)</span> : null}
              {s.state === 'ora' && attempt > 1 ? (
                <span className="block text-[11px] font-normal text-signal">{attempt}ª stesura</span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
