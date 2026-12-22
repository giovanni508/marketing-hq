'use client';

import { cn, Toggle } from '@hq/ui';
import { DeviceMobile, Monitor } from '@phosphor-icons/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { sealedHtml, wantsNetwork } from '@/lib/sealed-html';

/** Quanto è largo lo schermo su cui si prova la pagina. */
const SCREEN = { computer: 1180, telefono: 390 } as const;
type Screen = keyof typeof SCREEN;

/** Ciò che si compone dal vivo arriva più volte al secondo: il riquadro si ridisegna al massimo ogni `ms`. */
function usePaced(value: string, ms: number): string {
  const [shown, setShown] = useState(value);
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ms - Date.now());
    const t = setTimeout(() => {
      last.current = Date.now();
      setShown(value);
    }, wait);
    return () => clearTimeout(t);
  }, [value, ms]);
  return shown;
}

/**
 * Una pagina scritta da un agente, come si vede nel browser. Il contenuto non è fidato: niente script, niente moduli,
 * niente rete finché la persona non chiede le immagini (`lib/sealed-html.ts`). Due riquadri si danno il cambio, così
 * mentre la pagina si compone non lampeggia.
 */
export function HtmlPreview({
  html,
  name,
  named = true,
  live = false,
  className,
}: {
  html: string;
  name: string;
  /** Scrivere il nome nella barra: no se è già scritto appena sopra. */
  named?: boolean;
  /** Si sta ancora componendo. */
  live?: boolean;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [picked, setPicked] = useState<Screen | null>(null);
  const [images, setImages] = useState(false);
  /** Mentre si compone si guarda il punto in cui sta scrivendo; a pagina finita si parte dall'alto. */
  const [follow, setFollow] = useState(true);
  const network = useMemo(() => wantsNetwork(html), [html]);
  const paced = usePaced(html, live ? 900 : 0);
  const doc = useMemo(
    () => sealedHtml(paced, { images, follow: live && follow }),
    [paced, images, live, follow],
  );

  // davanti c'è l'ultima pagina già disegnata; la nuova si prepara dietro e viene avanti quando è pronta
  const [frames, setFrames] = useState<{ docs: [string, string]; front: 0 | 1 }>({
    docs: [doc, ''],
    front: 0,
  });
  if (doc !== frames.docs[frames.front]) {
    const back = frames.front === 0 ? 1 : 0;
    if (frames.docs[back] !== doc)
      setFrames({ ...frames, docs: back === 0 ? [doc, frames.docs[1]] : [frames.docs[0], doc] });
  }

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // in poco spazio la pagina da computer sarebbe una miniatura: si parte da come la vede chi la apre dal telefono
  const screen: Screen = picked ?? (room.w >= 640 ? 'computer' : 'telefono');
  const width =
    screen === 'telefono' ? Math.min(SCREEN.telefono, room.w || SCREEN.telefono) : SCREEN.computer;
  const scale = room.w ? Math.min(1, room.w / width) : 0;
  return (
    <div className={cn('flex min-h-0 flex-col overflow-hidden rounded-card border border-line', className)}>
      <div className="flex min-h-11 items-center gap-3 border-b border-line bg-cave-deep/60 px-3.5">
        {named ? <span className="min-w-0 flex-1 truncate text-[13px] text-text-dim">{name}</span> : null}
        {network ? (
          <span className="flex items-center gap-2 text-xs text-text-dim">
            <span className={named ? 'max-sm:sr-only' : undefined}>Immagini da internet</span>
            <Toggle
              checked={images}
              onCheckedChange={setImages}
              label="Carica le immagini da internet"
              color="var(--color-text-dim)"
            />
          </span>
        ) : null}
        {live ? (
          <button
            type="button"
            aria-pressed={follow}
            onClick={() => setFollow((v) => !v)}
            className="h-9 rounded-ctl px-2.5 text-xs text-text-dim transition-colors hover:text-text max-md:h-11"
          >
            {follow ? 'Guarda dall’inizio' : 'Segui la scrittura'}
          </button>
        ) : null}
        <fieldset className="ml-auto flex gap-0.5">
          <legend className="sr-only">Su che schermo guardarla</legend>
          {(['computer', 'telefono'] as const).map((s) => {
            const I = s === 'computer' ? Monitor : DeviceMobile;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={screen === s}
                aria-label={s === 'computer' ? 'Come su un computer' : 'Come su un telefono'}
                onClick={() => setPicked(s)}
                className="grid h-9 w-9 place-items-center rounded-ctl text-text-faint transition-colors hover:text-text aria-pressed:bg-surface-3/70 aria-pressed:text-text max-md:h-11 max-md:w-11"
              >
                <I size={17} aria-hidden />
              </button>
            );
          })}
        </fieldset>
      </div>
      <div ref={box} className="relative min-h-0 flex-1 overflow-hidden bg-cave-deep/80">
        {([0, 1] as const).map((i) => (
          <iframe
            key={i}
            sandbox=""
            srcDoc={frames.docs[i]}
            referrerPolicy="no-referrer"
            title={`Anteprima: ${name}`}
            tabIndex={frames.front === i ? 0 : -1}
            aria-hidden={frames.front === i ? undefined : true}
            onLoad={() =>
              setFrames((f) => (f.front !== i && f.docs[i] && f.docs[i] === doc ? { ...f, front: i } : f))
            }
            className="absolute top-0 origin-top-left border-0 bg-white"
            style={{
              width,
              height: scale ? room.h / scale : 0,
              transform: `scale(${scale})`,
              left: Math.max(0, (room.w - width * scale) / 2),
              visibility: frames.front === i ? 'visible' : 'hidden',
            }}
          />
        ))}
      </div>
    </div>
  );
}
