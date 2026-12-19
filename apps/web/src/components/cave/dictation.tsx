'use client';

import { Microphone, MicrophoneSlash, Stop, X } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDataSource } from '@/data/provider';
import type { DictationAvailability } from '@/data/types';
import {
  DictationController,
  type DictationUi,
  formatClock,
  HOLD_MS,
  MAX_SECONDS,
  type RecorderCtor,
} from '@/lib/dictation';

/**
 * Microfono della casella degli ordini (decisioni 177-179): tieni premuto o tocca, parla (max 2 minuti), il testo
 * trascritto in locale compare nella casella da rileggere. Non invia mai nulla: la persona preme Ordina.
 */

export interface DictationState {
  ui: DictationUi;
  /** Pressione sul pulsante (puntatore). */
  down(): void;
  up(): void;
  /** Tastiera: Invio/Spazio alterna avvio e stop. */
  toggle(): void;
  cancel(): void;
}

/** Il controller del browser, legato al workspace; `onText` riceve il testo trascritto e l'eventuale nota di simulazione. */
export function useDictation(
  workspaceId: string | null,
  enabled: boolean,
  simulated: boolean,
  onText: (text: string) => void,
  onSimulated: () => void,
): DictationState {
  const ds = useDataSource();
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const onSimRef = useRef(onSimulated);
  onSimRef.current = onSimulated;
  const downAt = useRef(0);
  const controller = useMemo(() => {
    if (!workspaceId || !enabled) return null;
    return new DictationController({
      mediaDevices: typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
      Recorder: typeof MediaRecorder === 'undefined' ? undefined : (MediaRecorder as unknown as RecorderCtor),
      toBytes: async (chunks, mime) =>
        new Uint8Array(await new Blob(chunks as BlobPart[], { type: mime }).arrayBuffer()),
      ds,
      workspaceId,
      simulated,
      onText: (t) => onTextRef.current(t),
      onSimulated: () => onSimRef.current(),
    });
  }, [ds, workspaceId, enabled, simulated]);
  useEffect(() => () => controller?.dispose(), [controller]);
  const ui = useSyncExternalStore(
    controller?.subscribe ?? noSubscribe,
    () => controller?.state ?? IDLE,
    () => IDLE,
  );
  return {
    ui,
    down() {
      if (!controller) return;
      downAt.current = Date.now();
      if (controller.state.phase === 'recording') controller.stop();
      else void controller.start();
    },
    up() {
      // tieni premuto: al rilascio (dopo almeno HOLD_MS di registrazione vera) si ferma; un tocco lascia registrare
      const since = controller?.recordingSince ?? 0;
      if (controller && since && since >= downAt.current && Date.now() - since >= HOLD_MS) controller.stop();
    },
    toggle() {
      if (!controller) return;
      if (controller.state.phase === 'recording') controller.stop();
      else void controller.start();
    },
    cancel: () => controller?.cancel(),
  };
}
const IDLE: DictationUi = { phase: 'idle' };
const noSubscribe = () => () => undefined;

/** Disponibilità del microfono per questo workspace (si rilegge quando cambia il workspace). */
export function useDictationAvailability(workspaceId: string | null): DictationAvailability | null {
  const ds = useDataSource();
  const [a, setA] = useState<DictationAvailability | null>(null);
  useEffect(() => {
    if (!workspaceId) return;
    let live = true;
    ds.getDictationStatus(workspaceId).then(
      (r) => live && setA(r),
      () =>
        live &&
        setA({
          state: 'off',
          reason: 'Non riesco a controllare il microfono adesso.',
          maxSeconds: MAX_SECONDS,
        }),
    );
    return () => {
      live = false;
    };
  }, [ds, workspaceId]);
  return a;
}

const ICON = 20;

/** Pulsante da 44 px. Spento = `aria-disabled` (si può comunque toccare per leggere il motivo). */
export function MicButton({
  availability,
  dictation,
  onBlockedTap,
}: {
  availability: DictationAvailability | null;
  dictation: Pick<DictationState, 'ui' | 'down' | 'up' | 'toggle'>;
  onBlockedTap?: () => void;
}) {
  const off = !availability || availability.state === 'off';
  const phase = dictation.ui.phase;
  const recording = phase === 'recording';
  const busy = phase === 'starting' || phase === 'transcribing';
  const label = off
    ? `Dettatura non disponibile: ${availability?.reason ?? 'sto controllando'}`
    : recording
      ? 'Ferma la registrazione'
      : availability?.state === 'simulated'
        ? 'Dettatura simulata: tieni premuto o tocca per registrare'
        : 'Detta l’ordine: tieni premuto o tocca per registrare';
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={recording}
      aria-disabled={off || busy ? true : undefined}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (off) return onBlockedTap?.();
        if (busy) return;
        e.preventDefault();
        dictation.down();
      }}
      onPointerUp={() => !off && !busy && dictation.up()}
      onPointerCancel={() => !off && !busy && dictation.up()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (off) return onBlockedTap?.();
        if (!busy && !e.repeat) dictation.toggle();
      }}
      className={[
        'relative grid h-11 w-11 shrink-0 touch-none select-none place-items-center rounded-ink border-2 border-ink shadow-ink-sm transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal',
        recording
          ? 'bg-bad text-cave'
          : off
            ? 'bg-surface-2 text-text-faint'
            : 'bg-surface-2 text-text hover:bg-surface-3',
        busy ? 'opacity-60' : '',
      ].join(' ')}
    >
      {recording ? (
        <>
          <span
            aria-hidden
            className="absolute inset-0 animate-pulse rounded-ink bg-bad/40 motion-reduce:animate-none"
          />
          <Stop size={ICON} weight="fill" aria-hidden className="relative" />
        </>
      ) : off ? (
        <MicrophoneSlash size={ICON} aria-hidden />
      ) : (
        <Microphone
          size={ICON}
          weight={availability?.state === 'simulated' ? 'regular' : 'fill'}
          aria-hidden
        />
      )}
    </button>
  );
}

/**
 * Riga di stato sotto la casella: registrazione con il tempo che scorre, "Sto trascrivendo…", errori, motivo del
 * pulsante spento, nota della simulazione. La regione `aria-live` dice le fasi, non ogni secondo.
 */
export function DictationStatus({
  ui,
  availability,
  showReason,
  note,
  ready,
  onCancel,
}: {
  ui: DictationUi;
  availability: DictationAvailability | null;
  showReason: boolean;
  note: string | null;
  /** Subito dopo che il testo è comparso nella casella. */
  ready: boolean;
  onCancel(): void;
}) {
  const live =
    ui.phase === 'recording' || ui.phase === 'starting'
      ? 'Sto registrando…'
      : ui.phase === 'transcribing'
        ? 'Sto trascrivendo…'
        : ready
          ? 'Testo pronto nella casella: rileggilo e correggilo prima di inviarlo.'
          : '';
  return (
    <div className="flex min-h-0 flex-col gap-1 text-xs">
      <p
        role="status"
        aria-live="polite"
        className={live && ui.phase === 'idle' ? 'text-text-dim' : 'sr-only'}
      >
        {live}
      </p>
      {ui.phase === 'recording' ? (
        <p className="flex items-center gap-2 text-text">
          <span
            aria-hidden
            className="h-2 w-2 rounded-full bg-bad animate-pulse motion-reduce:animate-none"
          />
          <span className="num font-semibold tabular-nums" aria-hidden>
            {formatClock(ui.seconds)} / {formatClock(MAX_SECONDS)}
          </span>
          <span className="text-text-dim">Tocca il microfono per fermare</span>
          <CancelLink onCancel={onCancel} />
        </p>
      ) : null}
      {ui.phase === 'starting' ? <p className="text-text-dim">Chiedo il microfono…</p> : null}
      {ui.phase === 'transcribing' ? (
        <p className="flex items-center gap-2 text-text">
          <span aria-hidden>Sto trascrivendo…</span>
          <CancelLink onCancel={onCancel} />
        </p>
      ) : null}
      {ui.phase === 'error' ? (
        <p role="alert" className="flex items-start gap-2 text-bad">
          <span className="min-w-0 flex-1">{ui.message}</span>
          <CancelLink onCancel={onCancel} label="Chiudi" />
        </p>
      ) : null}
      {note ? <p className="text-text-dim">{note}</p> : null}
      {showReason && availability?.state === 'off' && availability.reason ? (
        <p className="text-text-dim">{availability.reason}</p>
      ) : null}
    </div>
  );
}

function CancelLink({ onCancel, label = 'Annulla' }: { onCancel(): void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onCancel}
      className="ml-auto inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-ink px-2 font-semibold underline underline-offset-2 hover:text-text"
    >
      <X size={14} aria-hidden />
      {label}
    </button>
  );
}
