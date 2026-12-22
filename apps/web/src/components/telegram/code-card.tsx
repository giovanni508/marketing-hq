'use client';

import { Button, buttonClass } from '@hq/ui';
import { ArrowSquareOut, Check, Copy, Timer } from '@phosphor-icons/react';
import { type Ref, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/toast';
import type { TelegramCodeView } from '@/data/types';
import { formatCountdown, safeTmeLink, tmeDisplay } from './format';
import { useRemaining } from './use-countdown';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function CopyButton({
  text,
  label,
  done,
  ref,
}: {
  text: string;
  label: string;
  done: string;
  ref?: Ref<HTMLButtonElement>;
}) {
  const toast = useToast();
  const [ok, setOk] = useState(false);
  return (
    <Button
      ref={ref}
      size="sm"
      className="max-md:h-11"
      onClick={async () => {
        if (await copyText(text)) {
          setOk(true);
          toast(done, 'ok');
          setTimeout(() => setOk(false), 1800);
        } else toast('Non riesco a copiare: seleziona il testo e copialo a mano.', 'error');
      }}
    >
      {ok ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {label}
    </Button>
  );
}

/**
 * Codice monouso appena generato: comando da copiare, link t.me e conto alla rovescia.
 * Il codice vive solo nello stato di chi l'ha generato: ricaricando la pagina non c'è più (si genera un altro).
 */
export function CodeCard({
  code,
  where,
  onExpired,
}: {
  code: TelegramCodeView;
  /** Dove si scrive il comando: "in privato al bot" o "nel gruppo". */
  where: string;
  onExpired?: () => void;
}) {
  const left = useRemaining(code.expiresAt);
  const clock = formatCountdown(left);
  const link = safeTmeLink(code.deepLink);
  const expired = clock == null;
  // «Genera il codice» lascia il posto a questo riquadro: il fuoco passa al gesto che viene dopo
  const copyRef = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a ogni codice nuovo
  useEffect(() => copyRef.current?.focus(), [code.command]);

  return (
    <div className="rounded-ctl border border-line bg-surface-2 p-3 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-text-dim">Scrivi questo comando {where}</p>
        <p
          role="timer"
          className={`num inline-flex items-center gap-1.5 text-xs font-semibold ${expired ? 'text-bad' : left < 120_000 ? 'text-warn' : 'text-text-dim'}`}
        >
          <Timer size={14} aria-hidden />
          {expired ? 'Scaduto' : `Scade tra ${clock}`}
        </p>
      </div>
      {expired ? (
        <div className="mt-2 flex flex-col items-start gap-2">
          <p className="text-sm text-text-dim">
            Questo codice non vale più. Generane un altro: ne vale uno solo alla volta.
          </p>
          {onExpired ? (
            <Button size="sm" variant="primary" className="max-md:h-11" onClick={onExpired}>
              Genera un nuovo codice
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <p className="mt-2 break-all rounded-ctl border border-line bg-cave-deep px-3 py-2 font-mono text-[13px] leading-snug text-text select-all">
            {code.command}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <CopyButton ref={copyRef} text={code.command} label="Copia il comando" done="Comando copiato." />
          </div>
          {link ? (
            <div className="mt-3 border-t border-line pt-3">
              <p className="text-xs text-text-dim">
                Oppure apri il link: Telegram parte da solo e manda il codice al bot.
              </p>
              <p className="mt-1.5 break-all font-mono text-xs text-text-dim">{tmeDisplay(link)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <CopyButton text={link} label="Copia il link" done="Link copiato." />
                <a
                  href={link}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={buttonClass('primary', 'sm', 'max-md:h-11')}
                >
                  Apri Telegram <ArrowSquareOut size={14} aria-hidden />
                </a>
              </div>
            </div>
          ) : (
            <p className="mt-3 border-t border-line pt-3 text-xs text-text-faint">
              Il link non c’è perché il bot non è ancora configurato: usa il comando.
            </p>
          )}
          <p className="mt-3 text-xs text-text-faint">
            Il codice vale una volta sola e non si rivede: se chiudi questa pagina, ne generi un altro.
          </p>
        </>
      )}
    </div>
  );
}
