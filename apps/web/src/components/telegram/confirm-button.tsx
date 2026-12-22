'use client';

import { Button } from '@hq/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { WorkOrb } from '@/components/work-orb';

/**
 * Azione che toglie qualcosa: un primo tocco chiede conferma lì sul posto, il secondo esegue. Il pulsante premuto lascia
 * il posto alla domanda: il fuoco passa a «No» (la scelta che non fa danni) e, detto no, torna al pulsante di partenza.
 */
export function ConfirmButton({
  label,
  question,
  confirmLabel = 'Sì, scollega',
  onConfirm,
  disabled,
  ariaLabel,
  className,
  variant = 'danger',
}: {
  label: ReactNode;
  question: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void>;
  disabled?: boolean;
  ariaLabel?: string;
  /** Classi in più per i pulsanti (per esempio l'altezza da 44 px sul telefono). */
  className?: string;
  /** Il primo pulsante, prima di chiedere conferma. */
  variant?: 'danger' | 'secondary' | 'ghost';
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) no.current?.focus({ preventScroll: true });
    else if (asked.current) first.current?.focus({ preventScroll: true });
    asked.current = asking;
  }, [asking]);

  async function confirm(from: HTMLElement) {
    // tolta la cosa sparisce anche questa riga: il fuoco resta nella scheda in cui si era
    const home = from.closest<HTMLElement>('[role="tabpanel"]') ?? document.getElementById('contenuto');
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
      setAsking(false);
      requestAnimationFrame(() => {
        if (!from.isConnected && document.activeElement === document.body)
          home?.focus({ preventScroll: true });
      });
    }
  }

  if (!asking)
    return (
      <Button
        ref={first}
        size="sm"
        variant={variant}
        disabled={disabled}
        aria-label={ariaLabel}
        className={className}
        onClick={() => setAsking(true)}
      >
        {label}
      </Button>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-2" role="group" aria-label={question}>
      <span className="text-xs font-medium text-text-dim">{question}</span>
      <Button
        size="sm"
        variant="danger"
        disabled={busy}
        className={className}
        onClick={(e) => void confirm(e.currentTarget)}
      >
        {busy ? <WorkOrb /> : null}
        {confirmLabel}
      </Button>
      <Button
        ref={no}
        size="sm"
        variant="ghost"
        disabled={busy}
        className={className}
        onClick={() => setAsking(false)}
      >
        No
      </Button>
    </span>
  );
}
