import { cn } from '@hq/ui';
import Link from 'next/link';
import { type Block, blocks, type Inline } from '@/lib/markdown';

/** Testo scritto da un agente (rapporti, piani), da leggere: titoli, elenchi e tabelle, mai HTML. */
export function Markdown({ children, className }: { children: string; className?: string }) {
  const all = blocks(children);
  // il titolo del documento è già scritto sopra: il primo `#` non si ripete
  const list = all[0]?.t === 'titolo' && all[0].level === 1 ? all.slice(1) : all;
  return (
    <div
      className={cn('flex max-w-[72ch] flex-col gap-3 text-[14.5px] leading-relaxed text-text', className)}
    >
      {list.map((b, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: i blocchi non hanno un id e il testo non cambia sotto gli occhi
        <One key={i} b={b} />
      ))}
    </div>
  );
}

function One({ b }: { b: Block }) {
  switch (b.t) {
    case 'titolo':
      return b.level <= 2 ? (
        <h4 className="mt-3 font-display text-[1.05rem] leading-snug first:mt-0">
          <Line of={b.text} />
        </h4>
      ) : (
        <h5 className="mt-1.5 text-[14.5px] font-semibold">
          <Line of={b.text} />
        </h5>
      );
    case 'testo':
      return (
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">
          <Line of={b.text} />
        </p>
      );
    case 'voci':
      return (
        <div className="@container">
          <dl className="flex flex-col gap-2 @md:grid @md:grid-cols-[fit-content(10rem)_minmax(0,1fr)] @md:gap-x-5 @md:gap-y-1.5">
            {b.items.map((it, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: voci senza id, ordine fisso
              <div key={i} className="@md:contents">
                <dt className="text-text-dim">{it.label}</dt>
                <dd className="min-w-0 [overflow-wrap:anywhere]">
                  <Line of={it.text} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      );
    case 'elenco': {
      let n = b.start - 1;
      return (
        <ul className="flex flex-col gap-1.5">
          {b.items.map((it, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: voci senza id, ordine fisso
              key={i}
              className="flex gap-2.5"
              style={it.depth ? { marginInlineStart: it.depth * 20 } : undefined}
            >
              {b.ordered && it.depth === 0 ? (
                <span className="num w-5 shrink-0 text-right text-text-dim">{++n}.</span>
              ) : (
                <span
                  aria-hidden
                  className="mt-[0.62em] h-[5px] w-[5px] shrink-0 rounded-full bg-text-faint"
                />
              )}
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <Line of={it.text} />
              </span>
            </li>
          ))}
        </ul>
      );
    }
    case 'tabella':
      return (
        <div data-allow-scroll-x="" className="max-w-full overflow-x-auto rounded-ctl border border-line">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <thead className="bg-surface-3/40 text-text-dim">
              <tr>
                {b.head.map((c, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: colonne fisse
                  <th key={i} className="px-3 py-2 font-semibold">
                    <Line of={c} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: righe fisse
                <tr key={i} className="border-t border-line align-top">
                  {r.map((c, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: colonne fisse
                    <td key={j} className="px-3 py-2">
                      <Line of={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'citazione':
      return (
        <blockquote className="rounded-ctl bg-surface-3/30 px-3.5 py-2.5 text-text-dim">
          <Line of={b.text} />
        </blockquote>
      );
    case 'codice':
      return (
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-cave-deep/70 p-3 font-mono text-xs text-text-dim">
          {b.text}
        </pre>
      );
    case 'linea':
      return <hr className="border-line" />;
  }
}

const LINK =
  'underline decoration-text-faint underline-offset-[3px] transition-colors [overflow-wrap:anywhere] hover:decoration-text';

function Line({ of }: { of: Inline[] }) {
  return of.map((x, i) => {
    // pezzi di una riga: non hanno un id e l'ordine è fisso
    const key = i;
    switch (x.t) {
      case 'forte':
        return (
          <strong key={key} className="font-semibold">
            {x.text}
          </strong>
        );
      case 'corsivo':
        return <em key={key}>{x.text}</em>;
      case 'codice':
        return (
          <code key={key} className="rounded-[6px] bg-surface-3/60 px-1 py-0.5 font-mono text-[0.88em]">
            {x.text}
          </code>
        );
      case 'link':
        return x.href.startsWith('/') ? (
          <Link key={key} href={x.href} className={LINK}>
            {x.text}
          </Link>
        ) : (
          <a key={key} href={x.href} target="_blank" rel="noreferrer noopener nofollow" className={LINK}>
            {x.text}
          </a>
        );
      default:
        return x.text;
    }
  });
}
