'use client';

import { useEffect, useState } from 'react';
import { useDataSource } from '@/data/provider';

/** Millisecondi che mancano a `expiresAt`, aggiornati ogni secondo con l'orologio dell'app. */
export function useRemaining(expiresAt: string | null): number {
  const ds = useDataSource();
  const target = expiresAt ? new Date(expiresAt).getTime() : null;
  const [left, setLeft] = useState(() => (target == null ? 0 : target - ds.now().getTime()));
  useEffect(() => {
    if (target == null) {
      setLeft(0);
      return;
    }
    const tick = () => setLeft(target - ds.now().getTime());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [ds, target]);
  return left;
}
