import { cn } from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import { HtmlPreview } from '@/components/html-preview';
import { countOf, type PayloadNode, type PayloadRow, payloadView } from '@/lib/payload-view';

/** Quello che si può dire in due parole sta in vista; testi lunghi ed elenchi si aprono uno per uno. */
export function PayloadView({
  payload,
  skip = [],
  open = true,
}: {
  payload: unknown;
  /** Campi già mostrati in un altro modo. */
  skip?: readonly string[];
  /** Aprire il primo gruppo: no se sopra c'è già il contenuto vero (una pagina, degli annunci). */
  open?: boolean;
}) {
  const { brief, parts, technical } = payloadView(payload, skip);
  if (brief.length + parts.length + technical.length === 0) return null;
  return (
    <div className="flex flex-col">
      {brief.length ? <Rows rows={brief} className={parts.length ? 'pb-3' : undefined} /> : null}
      {parts.map((r, i) => (
        <Part key={r.key} label={r.label} count={countOf(r.node)} open={open && i === 0}>
          <Node node={r.node} label={r.label} />
        </Part>
      ))}
      {technical.length ? (
        <Part label="Codici e riferimenti">
          <Rows rows={technical} />
        </Part>
      ) : null}
    </div>
  );
}

/** Una riga che si apre: il nome, quante cose ci sono dentro, il contenuto. */
export function Part({
  label,
  count,
  open = false,
  children,
}: {
  label: string;
  count?: number | null;
  open?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details open={open} className="group/part border-t border-line">
      <summary className="flex min-h-11 cursor-pointer select-none list-none items-center gap-2.5 rounded-ctl py-2 text-sm font-semibold text-text transition-colors hover:text-signal [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={13}
          weight="bold"
          aria-hidden
          className="shrink-0 text-text-faint transition-transform duration-200 group-open/part:rotate-90"
        />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
        {count ? <span className="num text-xs font-normal text-text-faint">{count}</span> : null}
      </summary>
      <div className="pb-4 pl-6 pt-0.5">{children}</div>
    </details>
  );
}

function Rows({ rows, className }: { rows: readonly PayloadRow[]; className?: string | undefined }) {
  return (
    <dl className={cn('flex flex-col gap-2 text-sm', className)}>
      {rows.map((r) => (
        <div key={r.key} className="grid gap-x-4 gap-y-0.5 @lg:grid-cols-[9.5rem_minmax(0,1fr)]">
          <dt className="text-text-dim">{r.label}</dt>
          <dd className="min-w-0">
            <Node node={r.node} label={r.label} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Node({ node, label }: { node: PayloadNode; label: string }) {
  switch (node.t) {
    case 'testo':
      return (
        <p className="max-w-[68ch] whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
          {node.text}
        </p>
      );
    case 'link':
      return (
        <a
          href={node.url}
          target="_blank"
          rel="noreferrer noopener"
          className="text-sm underline decoration-line-strong underline-offset-4 [overflow-wrap:anywhere] hover:decoration-text"
        >
          {node.url.replace(/^https?:\/\/(www\.)?/, '')}
        </a>
      );
    case 'pagina':
      return <HtmlPreview html={node.html} name={label} className="h-[min(62dvh,620px)]" />;
    case 'elenco':
      // poche parole: una riga; frasi: una sotto l'altra
      return node.items.join(', ').length <= 120 ? (
        <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{node.items.join(', ')}</p>
      ) : (
        <ul className="flex max-w-[68ch] flex-col gap-1.5 text-sm leading-relaxed">
          {node.items.map((x, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: voci senza id, ordine fisso
            <li key={i} className="flex gap-2.5">
              <span aria-hidden className="mt-[0.62em] h-[5px] w-[5px] shrink-0 rounded-full bg-text-faint" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{x}</span>
            </li>
          ))}
        </ul>
      );
    case 'gruppo':
      return <Rows rows={node.rows} />;
    case 'schede':
      return (
        <ul className="flex flex-col divide-y divide-line">
          {node.items.map((it, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: voci senza id, ordine fisso
            <li key={i} className="py-3 first:pt-0 last:pb-0">
              <p className="mb-1 text-sm font-semibold [overflow-wrap:anywhere]">{it.title}</p>
              {it.rows.length ? <Rows rows={it.rows} /> : null}
            </li>
          ))}
        </ul>
      );
  }
}
