import { type SocialPlanItem, socialChannelNames, socialDateText, socialFormatName } from '@hq/core/browser';
import { instantOf } from '@/lib/social-mese';

/** Il piano del mese come una scaletta: giorno, formato, canali e testo di ogni uscita. */
export function PlanPreview({ items }: { items: readonly SocialPlanItem[] }) {
  return (
    <section aria-label="Le uscite del piano">
      <h3 className="text-sm font-semibold text-text-dim">
        {items.length === 1 ? 'Un’uscita' : `${items.length} uscite`}
      </h3>
      <ol className="mt-1 flex flex-col divide-y divide-line">
        {items.map((i) => {
          const at = instantOf(i.date, i.time ?? '12:00');
          return (
            <li key={i.ref} className="py-4 last:pb-0">
              <p className="text-sm font-semibold [overflow-wrap:anywhere]">{i.theme}</p>
              <p className="text-[13px] text-text-dim">
                {socialFormatName(i.format)} su {socialChannelNames(i.channels)}
                {at ? `, ${socialDateText(at)}` : ''}
              </p>
              <p className="mt-2 max-w-[68ch] whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
                {i.copy}
              </p>
              {i.hashtags?.length ? (
                <p className="mt-1 text-[13px] text-text-dim [overflow-wrap:anywhere]">
                  {i.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ')}
                </p>
              ) : null}
              {i.visualBrief ? (
                <p className="mt-2 max-w-[68ch] text-[13px] text-text-dim [overflow-wrap:anywhere]">
                  <span className="font-medium text-text">
                    {i.format === 'reel' ? 'Nel video: ' : 'Nell’immagine: '}
                  </span>
                  {i.visualBrief}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
