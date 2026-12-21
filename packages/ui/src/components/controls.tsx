'use client';

import { Dialog, Popover, Switch as RxSwitch, Tabs as RxTabs, Tooltip as RxTooltip } from 'radix-ui';
import { type ComponentProps, type ReactNode, useEffect, useId, useReducer, useRef } from 'react';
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
          'relative block h-6 w-11 rounded-full border-2 border-ink bg-cave-deep transition-colors duration-200 ease-out-quart group-data-[state=checked]:bg-[var(--tg)]',
          nope === 'a' && 'animate-toggle-nope-a',
          nope === 'b' && 'animate-toggle-nope-b',
        )}
      >
        <RxSwitch.Thumb className="absolute left-0 top-1/2 block h-4 w-4 -translate-y-1/2 translate-x-[3px] rounded-full border-2 border-ink bg-text-dim transition-[translate,background-color] duration-200 ease-out-expo data-[state=checked]:translate-x-[21px] data-[state=checked]:bg-cave">
          {saving ? (
            <Spinner
              size={10}
              className="absolute inset-0 m-auto text-ink group-data-[state=checked]:text-[var(--tg)]"
            />
          ) : null}
        </RxSwitch.Thumb>
      </span>
    </RxSwitch.Root>
  );
}

const fieldBase =
  'w-full rounded-ink border-2 border-ink bg-cave-deep px-3 text-sm text-text shadow-[inset_0_0_0_1px_var(--color-line)] placeholder:text-text-faint disabled:opacity-50';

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
          "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='8' fill='none'%3E%3Cpath d='M1 1.500 6 6.500l5-5' stroke='%23a2b0c3' stroke-width='2'/%3E%3C/svg%3E\")",
        backgroundPosition: 'right 12px center',
      }}
    >
      {children}
    </select>
  );
}

/** Schede (Radix Tabs) con stile a linguette di fumetto. */
export function Tabs({
  tabs,
  value,
  onValueChange,
  children,
  label,
}: {
  tabs: { value: string; label: ReactNode; count?: number }[];
  value: string;
  onValueChange: (v: string) => void;
  children: ReactNode;
  label: string;
}) {
  return (
    <RxTabs.Root value={value} onValueChange={onValueChange}>
      <RxTabs.List
        aria-label={label}
        className="mb-4 flex gap-1 overflow-x-auto border-b-2 border-ink pb-0 [scrollbar-width:none]"
      >
        {tabs.map((t) => (
          <RxTabs.Trigger
            key={t.value}
            value={t.value}
            className="-mb-[2px] shrink-0 rounded-t-ink border-2 border-b-0 border-transparent px-3.5 py-2 text-sm font-medium text-text-dim transition-colors hover:text-text data-[state=active]:border-ink data-[state=active]:bg-surface-2 data-[state=active]:text-text"
          >
            {t.label}
            {t.count != null ? (
              <span className="ml-1.5 font-mono text-[11px] text-text-faint">{t.count}</span>
            ) : null}
          </RxTabs.Trigger>
        ))}
      </RxTabs.List>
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
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-cave-deep/70 data-[state=open]:animate-[rise_200ms_var(--ease-out-quart)]" />
        <Dialog.Content
          className={cn(
            'fixed z-50 flex flex-col gap-4 overflow-y-auto border-2 border-ink bg-surface-1 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-ink outline-none',
            side === 'right'
              ? 'inset-y-0 right-0 w-full max-w-md max-md:inset-x-0 max-md:bottom-0 max-md:top-auto max-md:max-h-[85dvh] max-md:max-w-none max-md:border-b-0'
              : 'inset-x-0 bottom-0 max-h-[85dvh]',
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
              className="rounded-ink border-2 border-ink bg-surface-3 px-2.5 py-1 text-xs font-semibold text-text-dim hover:text-text"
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

export function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <RxTooltip.Provider delayDuration={200}>
      <RxTooltip.Root>
        <RxTooltip.Trigger asChild>{children}</RxTooltip.Trigger>
        <RxTooltip.Portal>
          <RxTooltip.Content
            sideOffset={6}
            className="z-50 max-w-64 rounded-ink border-2 border-ink bg-paper px-2.5 py-1.5 text-xs text-paper-ink shadow-ink-sm"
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
  label,
}: {
  trigger: ReactNode;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  label: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild aria-label={label}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align={align}
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-72 rounded-ink border-2 border-ink bg-surface-1 p-3.5 text-sm shadow-ink outline-none"
        >
          {children}
          <Popover.Arrow className="fill-ink" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
