'use client';

import { Balloon, buttonClass, Panel, PanelHeader } from '@hq/ui';
import { ArrowSquareOut, CaretDown, Check, Copy, DeviceMobile } from '@phosphor-icons/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { COLLEGA_PATH, collegaCommand } from '@/lib/collega-comando';

const noopSubscribe = () => () => {};

/** L'indirizzo dell'app così come lo vede la persona; sul server (e nel primo disegno) è ancora ignoto. */
function useAppOrigin(): string | null {
  return useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => null,
  );
}

/**
 * Il comando unico da incollare in PowerShell (decisione 358): `irm <app>/collega.ps1?agenzia=<slug> | iex`.
 * L'indirizzo base è l'origine dell'app aperta in questo momento, mai uno inventato; lo slug è quello dell'agenzia corrente.
 */
export function CollegaCommand({ agenzia, title }: { agenzia: string | null; title?: string }) {
  const origin = useAppOrigin();
  return <CollegaCommandView origin={origin} agenzia={agenzia} title={title} />;
}

export function CollegaCommandView({
  origin,
  agenzia,
  title = 'Il comando, da incollare in PowerShell',
}: {
  origin: string | null;
  agenzia: string | null;
  title?: string;
}) {
  const command = origin ? collegaCommand(origin, agenzia) : null;
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    if (!command) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(command);
      ok = true;
    } catch {
      ok = false;
    }
    setState(ok ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), ok ? 2400 : 6000);
  }

  return (
    <Panel tone className="overflow-hidden">
      <PanelHeader title={title} aside="Solo Windows" />
      <div className="flex flex-col gap-3 p-4">
        <Balloon tail={false} className="flex items-start gap-2.5 md:hidden">
          <DeviceMobile size={20} className="mt-0.5 shrink-0 text-text" aria-hidden />
          <p className="text-sm">
            <span className="font-semibold">Dal telefono non si può.</span>{' '}
            <span className="text-text-dim">
              Il collegamento si fa dal computer: apri questa pagina dal PC con Windows e incolla lì il
              comando.
            </span>
          </p>
        </Balloon>

        <div className="rounded-ctl border border-line bg-cave-deep shadow-soft">
          <div className="flex items-start gap-2.5 px-3.5 py-3">
            <span aria-hidden className="num select-none pt-px text-sm text-text-faint">
              PS&gt;
            </span>
            {command ? (
              <code
                data-testid="collega-comando"
                className="min-w-0 flex-1 select-all font-mono [overflow-wrap:anywhere] text-sm leading-relaxed text-text"
              >
                {command}
              </code>
            ) : (
              <span className="min-w-0 flex-1 text-sm text-text-dim">
                {origin
                  ? 'Non riesco a ricavare l\u2019indirizzo sicuro di questa app: aprila dal suo indirizzo https.'
                  : 'Preparo il comando…'}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={copy}
            disabled={!command}
            className={buttonClass('primary', 'lg', 'max-sm:w-full')}
          >
            {state === 'copied' ? (
              <Check size={20} weight="bold" aria-hidden />
            ) : (
              <Copy size={20} weight="bold" aria-hidden />
            )}
            {state === 'copied' ? 'Copiato' : 'Copia il comando'}
          </button>
          <a
            href={COLLEGA_PATH}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm text-text underline underline-offset-4"
          >
            Leggi lo script prima di eseguirlo
            <ArrowSquareOut size={14} aria-hidden />
            <span className="sr-only">(si apre in una nuova scheda)</span>
          </a>
        </div>
        <p role="status" aria-live="polite" className="min-h-4 text-xs text-text-dim">
          {state === 'copied' ? 'Comando copiato: ora aprilo in PowerShell e incollalo.' : null}
          {state === 'failed'
            ? 'Non riesco a copiare da solo: tocca il comando per selezionarlo e copialo.'
            : null}
        </p>

        <details className="group -mt-3">
          <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
            <CaretDown
              size={14}
              aria-hidden
              className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
            />
            Cosa fa lo script
          </summary>
          <p className="mt-1 max-w-[62ch] text-xs leading-relaxed text-text-dim">
            Lo script è testo semplice, che puoi leggere. Non chiede password e non installa niente da solo:
            se manca Node.js, Git o pnpm ti scrive il comando da lanciare e si ferma. Lo puoi rilanciare
            quando vuoi per aggiornare. Il computer lavora con un’icona in basso a destra: clic destro per
            fermarlo, riavviarlo o chiuderlo («Esci»). Per ora è solo per Windows: su Mac o Linux chiedi a chi
            gestisce HQ Lab.
          </p>
        </details>
      </div>
    </Panel>
  );
}
