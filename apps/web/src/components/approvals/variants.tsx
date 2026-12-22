import { payloadView } from '@/lib/payload-view';
import { Part, PayloadView } from './payload';

type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

/** Già disegnati come nell'annuncio: sotto non si ripetono. */
const SHOWN = ['id', 'hook', 'copy', 'titolo', 'descrizione', 'cta', 'angolo'];

/**
 * Le varianti di un annuncio, montate come le vede chi scorre: il testo, l'immagine da fare (raccontata, finché non
 * c'è), titolo e pulsante. Il perché e i dettagli per la grafica si aprono sotto ciascuna.
 */
export function Variants({ items, color }: { items: readonly unknown[]; color: string }) {
  return (
    <ol className="grid items-start gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3" aria-label="Varianti">
      {items.map((x, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: le varianti non hanno sempre un id e l'ordine è fisso
        <Variant key={i} n={i + 1} v={obj(x)} color={color} />
      ))}
    </ol>
  );
}

function Variant({ n, v, color }: { n: number; v: Obj; color: string }) {
  const hook = str(v.hook);
  const copy = str(v.copy) ?? '';
  // l'apertura è spesso già la prima riga del testo: si mette in evidenza lì, senza scriverla due volte
  const body = hook && copy.startsWith(hook) ? copy.slice(hook.length).trim() : copy;
  const visual = obj(v.visual);
  const scene = str(visual.concept) ?? str(visual.soggetto) ?? str(v.visual);
  const onImage = str(visual.testo_in_immagine);
  const title = str(v.titolo);
  const cta = str(v.cta);
  const rest = payloadView(v, SHOWN);
  const hasRest = rest.brief.length + rest.parts.length > 0;
  return (
    <li className="flex min-w-0 flex-col">
      <h3 className="mb-2 text-sm font-semibold">
        Variante {n}
        {str(v.angolo) ? <span className="font-normal text-text-dim">, {str(v.angolo)}</span> : null}
      </h3>
      <div className="overflow-hidden rounded-card border border-line bg-surface-3/30">
        <div className="px-4 pb-3.5 pt-3.5 text-[14.5px] leading-relaxed [overflow-wrap:anywhere]">
          {hook ? <p className="font-semibold text-text">{hook}</p> : null}
          {body ? <p className="mt-1.5 whitespace-pre-line text-text-dim">{body}</p> : null}
        </div>
        {scene || onImage ? (
          <figure
            className="flex min-h-32 flex-col justify-end gap-2 border-y border-line px-4 py-3.5"
            style={{
              background: `radial-gradient(120% 150% at 12% 0%, color-mix(in srgb, ${color} 26%, transparent), transparent 70%), var(--color-cave-deep)`,
            }}
          >
            {onImage ? (
              <p className="font-display text-[1.15rem] leading-snug text-text [text-wrap:balance]">
                {onImage}
              </p>
            ) : null}
            {scene ? (
              <figcaption className="text-xs leading-relaxed text-text-dim">Immagine: {scene}</figcaption>
            ) : null}
          </figure>
        ) : null}
        {title || cta || str(v.descrizione) ? (
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              {title ? <p className="text-sm font-semibold leading-snug">{title}</p> : null}
              {str(v.descrizione) ? <p className="text-xs text-text-dim">{str(v.descrizione)}</p> : null}
            </div>
            {cta ? (
              <span className="shrink-0 rounded-[10px] border border-line-strong px-2.5 py-1.5 text-xs font-semibold text-text">
                {cta}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
      {hasRest ? (
        <div className="mt-1 [&>details]:border-t-0">
          <Part label="Perché questa e com’è fatta">
            <PayloadView payload={v} skip={SHOWN} open={false} />
          </Part>
        </div>
      ) : null}
    </li>
  );
}
