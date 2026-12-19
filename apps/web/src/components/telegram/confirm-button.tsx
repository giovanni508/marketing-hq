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
}: {
  label: string;
  question: string;
  confirmLabel?: string;
  onConfirm: () => Promise<void>;
  disabled?: boolean;
  ariaLabel?: string;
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
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
        No
      </Button>
    </span>
  );
}
