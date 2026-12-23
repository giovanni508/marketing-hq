import { type CSSProperties, useEffect, useRef } from 'react';
import { BEAT, type Pace, type Phase, STEPS, stepText } from './regia';
import './ingresso.css';

/**
 * Le porte di ferro. Sono render veri (assets/3d/scripts/render_porte.py) tagliati a pezzi: due ante, quattro catenacci
 * e il volano. Le misure sono quelle del modello: la porta è alta 10 unità (`--u`), la fessura sta in mezzo.
 */
const BOLTS = [
  { z: 3.62, side: 'sx' },
  { z: 2.56, side: 'dx' },
  { z: -2.56, side: 'sx' },
  { z: -3.62, side: 'dx' },
] as const;
type Side = (typeof BOLTS)[number]['side'];

/** Quattro archi attorno al volano, uno per catenaccio. */
const ARCS = BOLTS.map((_, i) => {
  const at = (deg: number) => {
    const a = ((deg - 90) * Math.PI) / 180;
    return `${(50 + 48.4 * Math.cos(a)).toFixed(2)} ${(50 + 48.4 * Math.sin(a)).toFixed(2)}`;
  };
  return `M${at(i * 90 + 5)}A48.4 48.4 0 0 1 ${at(i * 90 + 85)}`;
});

export function Porte({
  released = 0,
  phase = 'chiusa',
  pace = 'svelta',
  onDressed,
  onEnter,
}: {
  /** Quanti catenacci sono rientrati. */
  released?: number;
  phase?: Phase;
  pace?: Pace;
  /** Le immagini sono pronte da mostrare. */
  onDressed?: () => void;
  /** C'è quando si può entrare senza aspettare il resto. */
  onEnter?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const dressed = useRef(onDressed);
  dressed.current = onDressed;
  useEffect(() => {
    let off = false;
    const imgs = [...(box.current?.querySelectorAll('img') ?? [])];
    Promise.allSettled(imgs.map((i) => i.decode())).then(() => {
      if (!off) dressed.current?.();
    });
    return () => {
      off = true;
    };
  }, []);
  const style = {
    '--giro': `${BEAT[pace].wheel}ms`,
    '--apre': `${BEAT[pace].open}ms`,
    // uno scatto per ogni catenaccio, poi il giro che sblocca; in tutto due terzi: il volano torna uguale a prima
    '--volano': `${released * 15 + (phase === 'chiusa' ? 0 : 180)}deg`,
  } as CSSProperties;
  return (
    <div className="porte" data-fase={phase} data-passo={pace} style={style}>
      <p role="status" className="sr-only">
        Apro la Caverna
      </p>
      <div className="porte-stanza" aria-hidden />
      <div className="porte-luce" aria-hidden />
      <div ref={box} className="porte-camera" aria-hidden>
        <Leaf side="dx" released={released} />
        <Leaf side="sx" released={released} />
        {BOLTS.map((b, i) => (
          <div
            key={b.z}
            className={`catenaccio catenaccio-${b.side}`}
            data-via={i < released ? '' : undefined}
            style={{ '--z': b.z } as CSSProperties}
          >
            <Piece name="catenaccio" className="sbarra" />
          </div>
        ))}
        <div className="porte-ombra" />
      </div>
      <div className="porte-vapore" aria-hidden />
      <div className="porte-stato">
        <p aria-hidden className="porte-voce glass">
          <span className="porte-tacche">
            {STEPS.map((s, i) => (
              <span key={s} data-via={i < released ? '' : undefined} />
            ))}
          </span>
          {stepText(released)}
        </p>
        {onEnter && phase === 'chiusa' ? (
          <button type="button" onClick={onEnter} className="porte-entra">
            Entra subito
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Leaf({ side, released }: { side: Side; released: number }) {
  return (
    <div className={`anta anta-${side}`}>
      <Iron side={side} />
      {BOLTS.map((b, i) =>
        b.side === side ? (
          <span
            key={b.z}
            className="spia"
            data-via={i < released ? '' : undefined}
            data-ora={i === released ? '' : undefined}
            style={{ '--z': b.z } as CSSProperties}
          />
        ) : null,
      )}
      {side === 'sx' ? (
        <div className="volano" data-pronto={released === STEPS.length ? '' : undefined}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {ARCS.map((d, i) => (
              <path key={d} d={d} data-via={i < released ? '' : undefined} />
            ))}
          </svg>
          <Piece name="volano" className="ruota" />
          <span className="occhio" style={{ '--luce': released / STEPS.length } as CSSProperties} />
        </div>
      ) : null}
    </div>
  );
}

function Piece({ name, className }: { name: string; className: string }) {
  return (
    <picture>
      <source srcSet={`/images/porte/${name}.avif`} type="image/avif" />
      <img src={`/images/porte/${name}.webp`} alt="" draggable={false} className={className} />
    </picture>
  );
}

/** L'anta intera; su uno schermo alto e stretto basta la parte vicino alla fessura, che pesa un quarto. */
function Iron({ side }: { side: Side }) {
  const url = `/images/porte/anta-${side}`;
  const narrow = '(max-aspect-ratio: 3/5)';
  return (
    <picture>
      <source media={narrow} srcSet={`${url}-stretta.avif`} type="image/avif" />
      <source media={narrow} srcSet={`${url}-stretta.webp`} type="image/webp" />
      <source srcSet={`${url}.avif`} type="image/avif" />
      <img src={`${url}.webp`} alt="" fetchPriority="high" draggable={false} className="ferro" />
    </picture>
  );
}
