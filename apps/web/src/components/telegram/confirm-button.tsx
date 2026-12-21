'use client';

import { Button } from '@hq/ui';
import { useState } from 'react';
import { WorkOrb } from '@/components/work-orb';

/** Azione che toglie qualcosa: un primo tocco chiede conferma lì sul posto, il secondo esegue. */
export function ConfirmButton({
  label,
  question,
  confirmLabel = 'Sì, scollega',
  onConfirm,
  disabled,
  ariaLabel,
  className,
}: {
  label: string;
  question: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void>;
  disabled?: boolean;
  ariaLabel?: string;
  /** Classi in più per i pulsanti (per esempio l'altezza da 44 px sul telefono). */
  className?: string;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking)
    return (
      <Button
        size="sm"
        variant="danger"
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
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {busy ? <WorkOrb /> : null}
        {confirmLabel}
      </Button>
      <Button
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
