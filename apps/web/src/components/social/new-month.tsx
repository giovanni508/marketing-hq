'use client';

import { Button, Field, Select } from '@hq/ui';
import { useState } from 'react';
import { type freeMonths, type Mate, monthName, turnOnLabel } from '@/lib/social-mese';

/** Fa partire il piano di un mese ancora libero. */
export function NewMonth({
  free,
  off,
  busy,
  onStart,
  main = false,
}: {
  free: ReturnType<typeof freeMonths>;
  /** Sole, se è spenta: si accende con lo stesso pulsante. */
  off: readonly Mate[];
  busy: boolean;
  onStart: (period: string) => void;
  /** È l'unica cosa da fare nella pagina. */
  main?: boolean;
}) {
  const [period, setPeriod] = useState('');
  const chosen = free.months.includes(period) ? period : free.suggested;
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onStart(chosen);
      }}
    >
      <div className="w-52 max-md:w-full">
        <Field label="Mese">
          {({ id }) => (
            <Select
              id={id}
              value={chosen}
              onChange={(e) => setPeriod(e.target.value)}
              className="max-md:h-11 max-md:text-base"
            >
              {free.months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Button
        type="submit"
        variant={main ? 'primary' : 'secondary'}
        className="max-md:h-11 max-md:w-full"
        busy={busy}
      >
        {off.length > 0 ? turnOnLabel(off, 'falle scrivere il piano') : 'Fai scrivere il piano'}
      </Button>
    </form>
  );
}
