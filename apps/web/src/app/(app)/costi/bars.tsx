import type { ReactNode } from 'react';
import { barPct } from './logic';

export interface BarRow {
  key: string;
  name: string;
  value: number;
  text: string;
  detail?: ReactNode;
}

/**
 * Classifica a barre: una sola grandezza, un solo colore neutro, partenza da zero, valore scritto sulla riga. La barra
 * è solo un aiuto all'occhio (il numero dice tutto): a zero non si disegna, e nemmeno con una riga sola, che piena da
 * un capo all'altro direbbe «al massimo» senza nessuno con cui confrontarsi.
 */
export function Bars({ rows, label }: { rows: BarRow[]; label: string }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <ol aria-label={label} className="flex flex-col">
      {rows.map((r) => {
        // al centesimo: ciò che si legge «0,00» non ha barra
        const pct = rows.length > 1 ? barPct(Math.round(r.value * 100), Math.round(max * 100)) : 0;
        return (
          <li key={r.key} className="border-t border-line py-3 first:border-t-0 first:pt-0">
            <div className="flex items-baseline justify-between gap-3">
              <span className="line-clamp-2 min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                {r.name}
              </span>
              <span className="num shrink-0 text-base font-semibold">{r.text}</span>
            </div>
            {pct > 0 ? (
              <div aria-hidden className="mt-2 h-2">
                <div className="h-full min-w-1 rounded-r-[4px] bg-info" style={{ width: `${pct}%` }} />
              </div>
            ) : null}
            {r.detail ? <p className="mt-1.5 text-xs text-text-dim">{r.detail}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}
