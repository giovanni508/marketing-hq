import { sourceHost } from '@hq/core/browser';
import { cn } from '@hq/ui';
import { GlobeSimple } from '@phosphor-icons/react';

export interface SourceItem {
  label: string;
  url: string | null;
  note?: string | null;
}

const hostOf = (s: SourceItem) => (s.url ? sourceHost(s.url) : null);

/** Le fonti di una ricerca: titolo della pagina e sito, sempre cliccabili. Una fonte senza indirizzo lo dice. */
export function SourceList({
  sources,
  title = 'Fonti',
  className,
}: {
  sources: readonly SourceItem[];
  title?: string;
  className?: string;
}) {
  if (sources.length === 0) return null;
  return (
    <section aria-label={title} className={className}>
      <h3 className="mb-2 text-[15px] font-semibold text-text">
        {title} <span className="num text-sm font-normal text-text-faint">{sources.length}</span>
      </h3>
      <ul className="flex flex-col text-sm">
        {sources.map((s) => {
          const host = hostOf(s);
          const aside = [
            host && !s.label.toLowerCase().startsWith(host) ? host : null,
            s.url ? null : 'senza indirizzo',
            s.note ?? null,
          ].filter(Boolean);
          const inner = (
            <>
              <GlobeSimple size={15} aria-hidden className="shrink-0 translate-y-[2.5px] text-text-faint" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className={cn(s.url && 'underline decoration-line-strong')}>{s.label}</span>
                {aside.length ? (
                  <span className="ml-2 text-xs text-text-faint">{aside.join(', ')}</span>
                ) : null}
              </span>
            </>
          );
          return (
            <li key={`${s.url ?? ''}${s.label}`}>
              {s.url ? (
                <a
                  href={s.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex min-h-9 items-baseline gap-2.5 rounded-ctl py-1.5 pr-2 text-text underline-offset-4 transition-colors hover:bg-surface-3/40 max-md:min-h-11"
                >
                  {inner}
                </a>
              ) : (
                <p className="flex min-h-9 items-baseline gap-2.5 py-1.5 pr-2 text-text-dim">{inner}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Le stesse fonti in una riga, mentre si lavora: solo i siti. */
export function SourceChips({ sources, max = 5 }: { sources: readonly SourceItem[]; max?: number }) {
  const hosts = [
    ...new Map(sources.flatMap((s) => (s.url ? [[hostOf(s) ?? s.label, s.url]] : []))).entries(),
  ];
  if (hosts.length === 0) return null;
  const rest = hosts.length - max;
  return (
    <ul aria-label="Fonti che sta usando" className="flex flex-wrap items-center gap-1.5">
      {hosts.slice(0, max).map(([host, url]) => (
        <li key={host}>
          <a
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-8 items-center gap-1.5 rounded-chip border border-line bg-surface-3/30 px-2.5 text-xs text-text-dim transition-colors hover:border-line-strong hover:text-text max-md:min-h-11"
          >
            <GlobeSimple size={13} aria-hidden /> {host}
          </a>
        </li>
      ))}
      {rest > 0 ? <li className="text-xs text-text-faint">e altri {rest}</li> : null}
    </ul>
  );
}
