'use client';

import { Dialog, Popover, Switch as RxSwitch, Tabs as RxTabs, Tooltip as RxTooltip } from 'radix-ui';
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
} from 'react';
import { cn } from '../cn.ts';
import {
  bounceAnimation,
  isPromiseLike,
  shownChecked,
  TOGGLE_GRACE_MS,
  TOGGLE_IDLE,
  toggleReducer,
} from '../toggle-state.ts';
import { Spinner } from './button.tsx';

/**
 * Interruttore on/off con colore dell'agente (decisione 441).
 *
 * Si sposta subito al clic, con l'animazione, anche se il salvataggio è ancora in corso (ottimistico). Il gestore
 * `onCheckedChange` può restituire una promessa: finché non è risolta il pallino mostra un anello che gira (fermo con
 * movimento ridotto), l'interruttore NON sbiadisce e altri clic non contano. Promessa rifiutata o risolta a `false`:
 * torna indietro con un piccolo scatto (il messaggio lo dà chi chiama). Riuscita: resta dov'è finché `checked` non
 * arriva uguale (al più `TOGGLE_GRACE_MS`, poi vince il dato vero). Se `checked` cambia per mano di altri (tempo
 * reale) l'interruttore si sposta da solo. `busy`: salva qualcun altro (per esempio «Accendi tutti»).
 */
export function Toggle({
  checked,
  onCheckedChange,
  disabled,
  busy,
  color = 'var(--color-signal)',
  label,
  className,
}: {
  checked: boolean;
  /** Può restituire una promessa (si aspetta); `false`, o promessa risolta a `false` o rifiutata: torna indietro. */
  onCheckedChange?: (v: boolean) => unknown;
  disabled?: boolean;
  /** Sta salvando da fuori: anello sul pallino, niente clic, non sbiadisce. */
  busy?: boolean;
  color?: string;
  /** Nome accessibile (obbligatorio: l'interruttore non ha testo). */
  label: string;
  className?: string;
}) {
  const [s, dispatch] = useReducer(toggleReducer, TOGGLE_IDLE);
  const inFlight = useRef(false);
  const saving = s.saving || !!busy;
  const shown = shownChecked(s, checked);
  const nope = bounceAnimation(s.bounce);

  // i dati veri arrivati (dal salvataggio, dalla rilettura o dal tempo reale) prendono il posto di quelli ottimistici
  useEffect(() => {
    if (!s.saving) dispatch({ type: 'sync', checked });
  }, [checked, s.saving]);
  // salvataggio riuscito ma i dati non arrivano: dopo un po' vince quello che dice il server
  useEffect(() => {
    if (s.settledAt === null) return;
    const t = setTimeout(() => dispatch({ type: 'expire', at: Date.now() }), TOGGLE_GRACE_MS);
    return () => clearTimeout(t);
  }, [s.settledAt]);

  function change(v: boolean) {
    if (saving || inFlight.current || !onCheckedChange) return;
    inFlight.current = true;
    dispatch({ type: 'click', value: v });
    const settle = (ok: unknown) => {
      inFlight.current = false;
      dispatch(ok === false ? { type: 'failed' } : { type: 'saved', at: Date.now() });
    };
    let r: ReturnType<typeof onCheckedChange>;
    try {
      r = onCheckedChange(v);
    } catch {
      settle(false);
      return;
    }
    if (isPromiseLike(r)) r.then(settle, () => settle(false));
    else settle(r);
  }

  return (
    <RxSwitch.Root
      checked={shown}
      onCheckedChange={change}
      disabled={disabled}
      aria-label={label}
      aria-busy={saving || undefined}
      data-saving={saving ? '' : undefined}
      // il bersaglio (la radice) è alto 44 px su telefono; la pista disegnata resta da 24 px al centro
      className={cn(
        'group relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center disabled:cursor-not-allowed disabled:opacity-50 data-[saving]:cursor-progress max-md:h-11 max-md:w-12 max-md:justify-center',
        className,
      )}
      style={{ ['--tg' as string]: color }}
    >
      <span
        className={cn(
          'relative block h-6 w-11 rounded-full border border-line-strong bg-cave-deep/70 transition-colors duration-300 ease-out-quart group-data-[state=checked]:border-transparent group-data-[state=checked]:bg-[var(--tg)]',
          nope === 'a' && 'animate-toggle-nope-a',
          nope === 'b' && 'animate-toggle-nope-b',
        )}
      >
        <RxSwitch.Thumb className="absolute left-0 top-1/2 block h-[18px] w-[18px] -translate-y-1/2 translate-x-[2px] rounded-full bg-text-dim transition-[translate,background-color] duration-300 ease-out-expo data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-cave">
          {saving ? (
            <Spinner
              size={10}
              className="absolute inset-0 m-auto text-cave group-data-[state=checked]:text-[var(--tg)]"
            />
          ) : null}
        </RxSwitch.Thumb>
      </span>
    </RxSwitch.Root>
  );
}

const fieldBase =
  'w-full rounded-ctl border border-line bg-cave-deep/60 px-3 text-sm text-text transition-colors duration-200 placeholder:text-text-faint hover:border-line-strong disabled:opacity-50';

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
  htmlFor?: string;
}) {
  const gen = useId();
  const id = htmlFor ?? gen;
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-text-dim">
        {label}
      </label>
      {children({ id, describedBy: hint || error ? hintId : undefined, invalid: !!error })}
      {error ? (
        <p id={hintId} className="text-xs text-bad" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-text-faint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(fieldBase, 'h-10 aria-[invalid=true]:border-bad', className)} {...props} />;
}
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea className={cn(fieldBase, 'min-h-24 py-2 leading-relaxed', className)} {...props} />;
}
export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(fieldBase, 'h-10 appearance-none bg-no-repeat pr-8', className)}
      {...props}
      style={{
        backgroundImage:
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' fill='none'%3E%3Cpath d='M1 1.500 6 6.500l5-5' stroke='%23b4bbda' stroke-width='2'/%3E%3C/svg%3E\")",
        backgroundPosition: 'right 12px center',
      }}
    >
      {children}
    </select>
  );
}

/** Posizione della scheda attiva, per la pastiglia che ci scorre sotto. */
function useSlidingPill(value: string) {
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `value` serve a rimisurare quando cambia la scheda attiva
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const place = () => {
      const on = list.querySelector<HTMLElement>('[data-state="active"]');
      if (!on) return;
      list.style.setProperty('--pill-x', `${on.offsetLeft}px`);
      list.style.setProperty('--pill-w', `${on.offsetWidth}px`);
    };
    place();
    // la prima volta la pastiglia è già al suo posto; si anima solo dai cambi successivi
    const frame = requestAnimationFrame(() => list.setAttribute('data-ready', ''));
    const ro = new ResizeObserver(place);
    ro.observe(list);
    for (const t of list.querySelectorAll('[role="tab"]')) ro.observe(t);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [value]);
  return ref;
}

/** Se le schede non ci stanno, il bordo destro sfuma finché ce n'è ancora: si capisce che si scorre. */
function useMoreToScroll() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const look = () =>
      box.toggleAttribute('data-more', box.scrollWidth - box.clientWidth - box.scrollLeft > 4);
    look();
    const ro = new ResizeObserver(look);
    ro.observe(box);
    if (box.firstElementChild) ro.observe(box.firstElementChild);
    box.addEventListener('scroll', look, { passive: true });
    return () => {
      ro.disconnect();
      box.removeEventListener('scroll', look);
    };
  }, []);
  return ref;
}

/** Sottosezioni di una schermata: pastiglia che scorre sulla voce attiva. */
export function Tabs({
  tabs,
  value,
  onValueChange,
  children,
  label,
  head,
  bare,
  className,
}: {
  tabs: { value: string; label: ReactNode; count?: number }[];
  value: string;
  onValueChange: (v: string) => void;
  children: ReactNode;
  label: string;
  /** Titolo della schermata, sulla stessa riga delle schede. */
  head?: ReactNode;
  /** Solo il contenuto, senza la riga delle schede (telefono, con un dettaglio aperto). */
  bare?: boolean;
  className?: string;
}) {
  const list = useSlidingPill(value);
  const strip = useMoreToScroll();
  return (
    <RxTabs.Root value={value} onValueChange={onValueChange} className={className}>
      <div
        className={cn(
          'mb-5',
          head && 'flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3',
          bare && 'hidden',
        )}
      >
        {head}
        <div
          ref={strip}
          className="max-w-full overflow-x-auto [scrollbar-width:none] data-[more]:[mask-image:linear-gradient(to_right,#000_calc(100%-3.5rem),transparent)]"
        >
          <RxTabs.List
            ref={list}
            aria-label={label}
            // Radix sposta il fuoco da codice anche con il mouse, e il browser mostrerebbe l'anello della tastiera
            onPointerDown={(e) => {
              e.currentTarget.dataset.puntatore = '';
            }}
            onKeyDown={(e) => {
              delete e.currentTarget.dataset.puntatore;
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) delete e.currentTarget.dataset.puntatore;
            }}
            className="group/tabs relative inline-flex gap-1 rounded-[16px] border border-line bg-cave-deep/45 p-1"
          >
            <span
              aria-hidden
              className="absolute inset-y-1 left-0 w-[var(--pill-w,0px)] translate-x-[var(--pill-x,0px)] rounded-[12px] bg-surface-3 group-data-[ready]/tabs:transition-[translate,width] group-data-[ready]/tabs:duration-[420ms] group-data-[ready]/tabs:ease-lastra"
            />
            {tabs.map((t) => (
              <RxTabs.Trigger
                key={t.value}
                value={t.value}
                className="relative shrink-0 rounded-[12px] px-3.5 py-2 text-sm font-medium text-text-dim transition-colors duration-200 hover:text-text group-data-[puntatore]/tabs:outline-none max-md:min-h-11 data-[state=active]:text-text"
              >
                {t.label}
                {t.count != null ? (
                  <span className="num ml-1.5 text-xs text-text-faint">{t.count}</span>
                ) : null}
              </RxTabs.Trigger>
            ))}
          </RxTabs.List>
        </div>
      </div>
      {children}
    </RxTabs.Root>
  );
}
export const TabPanel = RxTabs.Content;

/** Pannello laterale (a destra su desktop, dal basso su telefono). */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  side = 'right',
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  side?: 'right' | 'bottom';
}) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-cave-deep/65 data-[state=closed]:animate-[velo-via_200ms_ease-in_both] data-[state=open]:animate-[velo_260ms_ease-out_both]" />
        <Dialog.Content
          // si apre senza `Dialog.Trigger`: chi l'ha aperto lo si ricorda qui, e chiudendo il fuoco torna lì
          onOpenAutoFocus={() => {
            const a = document.activeElement;
            opener.current = a instanceof HTMLElement && a !== document.body ? a : null;
          }}
          onCloseAutoFocus={(e) => {
            if (!opener.current?.isConnected) return;
            e.preventDefault();
            opener.current.focus({ preventScroll: true });
          }}
          className={cn(
            'fixed z-50 flex flex-col gap-4 overflow-y-auto border border-line-strong bg-surface-1 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-float outline-none',
            side === 'right'
              ? 'data-[state=closed]:animate-[cassetto-via_220ms_ease-in_both] data-[state=open]:animate-[cassetto_420ms_var(--ease-lastra)_both] max-md:inset-x-0 max-md:bottom-0 max-md:max-h-[85dvh] max-md:rounded-t-lastra max-md:border-x-0 max-md:border-b-0 md:inset-y-3 md:right-3 md:w-full md:max-w-md md:rounded-lastra'
              : 'data-[state=closed]:animate-[cassetto-giu-via_220ms_ease-in_both] data-[state=open]:animate-[cassetto-giu_420ms_var(--ease-lastra)_both] inset-x-0 bottom-0 max-h-[85dvh] rounded-t-lastra border-x-0 border-b-0',
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="font-display text-xl leading-tight text-text">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-1 text-sm text-text-dim">{description}</Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close
              className="shrink-0 rounded-[11px] border border-line bg-surface-3/60 px-3 py-1.5 text-xs font-semibold text-text-dim transition-colors hover:border-line-strong hover:text-text"
              aria-label="Chiudi"
            >
              Chiudi
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Finestra che scende dall'alto, al centro (la ricerca rapida). Il titolo lo leggono solo gli screen reader. */
export function Modal({
  open,
  onOpenChange,
  title,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-cave-deep/65 data-[state=closed]:animate-[velo-via_160ms_ease-in_both] data-[state=open]:animate-[velo_200ms_ease-out_both]" />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(
            'fixed inset-x-3 top-[max(0.75rem,min(12dvh,7rem))] z-50 mx-auto flex max-h-[min(76dvh,640px)] max-w-xl flex-col overflow-hidden rounded-lastra border border-line-strong bg-surface-1 shadow-float outline-none data-[state=closed]:animate-[velo-via_140ms_ease-in_both] data-[state=open]:animate-[finestra_300ms_var(--ease-lastra)_both]',
            className,
          )}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Finestra senza un posto fisso: chi la usa la mette dove serve (il tutorial, accanto a ciò che spiega) e disegna da sé
 * cosa c'è dietro. Fuoco, Esc e lettori di schermo funzionano come in ogni finestra; un clic fuori non la chiude.
 */
export function FreeDialog({
  open,
  onClose,
  title,
  behind,
  focusOn,
  children,
  ...box
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  behind: ReactNode;
  /** Dove va il fuoco quando si apre. */
  focusOn: RefObject<HTMLElement | null>;
} & Pick<ComponentProps<'div'>, 'children' | 'className' | 'style' | 'ref' | 'onKeyDown'>) {
  return (
    <Dialog.Root open={open} onOpenChange={(v) => (v ? undefined : onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] overflow-hidden data-[state=closed]:animate-[velo-via_160ms_ease-in_both] data-[state=open]:animate-[velo_320ms_ease-out_both]">
          {behind}
        </Dialog.Overlay>
        <Dialog.Content
          aria-describedby={undefined}
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            focusOn.current?.focus({ preventScroll: true });
          }}
          {...box}
          className={cn('fixed z-[70] outline-none', box.className)}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <RxTooltip.Provider delayDuration={200}>
      <RxTooltip.Root>
        <RxTooltip.Trigger asChild>{children}</RxTooltip.Trigger>
        <RxTooltip.Portal>
          <RxTooltip.Content
            sideOffset={6}
            className="z-50 max-w-64 rounded-chip border border-line-strong bg-surface-3 px-2.5 py-1.5 text-xs text-text shadow-soft data-[state=delayed-open]:animate-[velo_160ms_ease-out_both]"
          >
            {content}
          </RxTooltip.Content>
        </RxTooltip.Portal>
      </RxTooltip.Root>
    </RxTooltip.Provider>
  );
}

/** Dettaglio al tocco (barra di stato, spie): Popover, funziona con tap e tastiera. */
export function Details({
  trigger,
  children,
  align = 'center',
  side,
  label,
  open,
  onOpenChange,
  className,
}: {
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  label: string;
  /** Solo se chi lo usa deve chiuderlo da sé (per esempio dopo una scelta). */
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  className?: string;
}) {
  return (
    <Popover.Root {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      <Popover.Trigger asChild aria-label={label}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align={align}
          {...(side ? { side } : {})}
          sideOffset={8}
          collisionPadding={12}
          className={cn(
            'z-50 w-72 rounded-card border border-line-strong bg-surface-2 p-4 text-sm shadow-float outline-none data-[state=closed]:animate-[velo-via_120ms_ease-in_both] data-[state=open]:animate-[velo_180ms_ease-out_both]',
            className,
          )}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
