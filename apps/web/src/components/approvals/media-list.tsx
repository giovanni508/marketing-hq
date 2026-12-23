import { type MediaItem, mediaCount } from '@hq/core/browser';
import { groupMedia } from './media-groups';

/**
 * Cosa si paga e cosa ne esce, voce per voce: chi approva una spesa legge il prompt di ogni immagine o clip. Le voci con
 * lo stesso prompt stanno insieme.
 */
export function MediaList({ items, done }: { items: readonly MediaItem[]; done: boolean }) {
  const groups = groupMedia(items);
  return (
    <section aria-label="Cosa si genera">
      <h3 className="text-sm font-semibold text-text-dim">
        {done ? 'I prompt usati' : `Cosa si genera: ${mediaCount(items)}`}
      </h3>
      <ul className="mt-1 flex flex-col divide-y divide-line">
        {groups.map((g) => (
          <li key={g.key} className="py-3 last:pb-0">
            <p className="flex flex-wrap items-baseline gap-x-3 text-sm">
              <span className="font-semibold">{g.title}</span>
              <span className="num text-text-dim">{g.sizes}</span>
              <span className="text-[13px] text-text-faint">{g.how}</span>
            </p>
            <p className="mt-1 max-w-[68ch] whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
              {g.prompt}
            </p>
            {g.startImage ? (
              <p className="mt-1 text-[13px] text-text-dim [overflow-wrap:anywhere]">
                Parte da {g.startImage.replace(/^drive:\/\//, '')}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
