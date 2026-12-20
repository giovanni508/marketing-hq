'use client';

import type { Draft } from '@hq/core/browser';
import { Globe, Lock, Warning } from '@phosphor-icons/react';
import { browserPlanView } from '@/lib/browser-plan';

/**
 * Piano del browser di una bozza, per esteso (decisione 261): sito, passi con elemento e valore, cosa deve vedere
 * prima di ogni passo ed effetto finale in una frase. Chi approva vede esattamente ciò che farà l'agente, che in
 * esecuzione può fare solo questi passi. I campi di password, codici e pagamento non mostrano valori.
 */
export function BrowserPlanSection({ draft }: { draft: Draft }) {
  const plan = browserPlanView(draft.payload);
  if (!plan) return null;
  const done = draft.status === 'executed';
  return (
    <section
      aria-label="Piano nel browser"
      data-testid="browser-plan"
      className="mt-4 rounded-ink border-2 border-ink bg-cave-deep p-3"
    >
      <h4 className="mb-1 flex flex-wrap items-center gap-x-2 text-sm font-semibold">
        <Globe size={16} aria-hidden /> Cosa farà nel browser
        {plan.domain ? <span className="font-normal text-text-dim">su {plan.domain}</span> : null}
      </h4>
      {plan.issues.length > 0 ? (
        <div role="alert" className="mb-2 rounded-ink border border-bad bg-surface-2 p-2 text-sm text-bad">
          <p className="flex items-center gap-1.5 font-semibold">
            <Warning size={14} weight="fill" aria-hidden /> Questo piano non si può approvare
          </p>
          <ul className="ml-5 list-disc">
            {plan.issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <ol className="flex flex-col gap-1.5 text-sm">
        {plan.steps.map((s) => (
          <li key={s.n} className="flex gap-2.5">
            <span className="num w-5 shrink-0 text-right text-text-faint">{s.n}.</span>
            <span className="min-w-0 break-words">
              <span className={s.sensitive ? 'text-bad' : s.effect ? 'font-medium' : undefined}>
                {s.text}
              </span>
              {s.check ? <span className="block text-xs text-text-faint">{s.check}</span> : null}
            </span>
          </li>
        ))}
      </ol>
      {plan.effect ? (
        <p className="mt-3 text-sm">
          <span className="text-text-faint">Effetto finale: </span>
          <strong>{plan.effect}</strong>
        </p>
      ) : null}
      <p className="mt-2 flex items-start gap-2 text-xs text-text-dim">
        <Lock size={14} aria-hidden className="mt-px shrink-0" />
        <span>
          {done
            ? 'Eseguito nel browser di chi ha lanciato la run, passo per passo.'
            : "Parte solo dopo l'approvazione, una volta sola, e solo con questi passi. Se la pagina è diversa da quella attesa il browser si ferma. L'agente non scrive mai password, codici o pagamenti."}
        </span>
      </p>
    </section>
  );
}
