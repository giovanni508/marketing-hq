'use client';

import { Button } from '@hq/ui';
import { useState } from 'react';
import type { OrderReply } from '@/data/types';
import { type ZenoOffer, zenoOfferLabel, zenoOfferQuestion } from '@/lib/zeno-offer';

/**
 * "Accendi Zeno per <cliente>" nella risposta della casella ordini: due passi (pulsante, poi conferma), perché
 * accendere un agente cambia ciò che il cliente può far partire. Il padre decide cosa succede alla conferma.
 */
export function ZenoOfferButton({
  offer,
  busy,
  error,
  onConfirm,
}: {
  offer: ZenoOffer;
  busy: boolean;
  error?: string | null;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  return (
    <ZenoOfferView
      offer={offer}
      asking={asking}
      busy={busy}
      error={error ?? null}
      onAsk={() => setAsking(true)}
      onCancel={() => setAsking(false)}
      onConfirm={onConfirm}
    />
  );
}

export function ZenoOfferView({
  offer,
  asking,
  busy,
  error,
  onAsk,
  onCancel,
  onConfirm,
}: {
  offer: ZenoOffer;
  asking: boolean;
  busy: boolean;
  error: string | null;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2" role="group" aria-label="Accendere Zeno">
      {asking ? (
        <>
          <span className="text-xs font-semibold">{zenoOfferQuestion(offer)}</span>
          <Button type="button" variant="primary" disabled={busy} onClick={onConfirm}>
            {busy ? 'Un momento…' : 'Sì, accendi e rimanda'}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            No
          </Button>
        </>
      ) : (
        <Button type="button" variant="primary" onClick={onAsk}>
          {zenoOfferLabel(offer)}
        </Button>
      )}
      {error ? (
        <span role="alert" className="text-xs text-bad">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export type { OrderReply };
