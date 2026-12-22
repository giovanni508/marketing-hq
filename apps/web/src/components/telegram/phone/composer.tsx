'use client';

import { Button, Field, Input, Textarea } from '@hq/ui';
import { MicrophoneStage, PaperPlaneRight, X } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import type { TelegramSimChat, TelegramSimInput, TelegramSimMessage } from '@/data/types';
import { recentCommand } from '../code-store';
import { voiceFormAfterSend } from './voice-state';

const VOICE_MAX = 180;

export function Composer({
  chat,
  replyTo,
  onClearReply,
  onSend,
  voiceOff = false,
}: {
  chat: TelegramSimChat;
  replyTo: TelegramSimMessage | null;
  onClearReply: () => void;
  /** False se il messaggio non è partito: quello che era scritto resta nel campo. */
  onSend: (input: TelegramSimInput) => Promise<boolean>;
  /** Il trascrittore è spento e la pagina non lo dice già altrove. */
  voiceOff?: boolean;
}) {
  const ds = useDataSource();
  const [mode, setMode] = useState<'text' | 'voice'>('text');
  const [text, setText] = useState('');
  const [forwarded, setForwarded] = useState(false);
  const [say, setSay] = useState('');
  const [secs, setSecs] = useState('14');
  const [secsErr, setSecsErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const voice = useRef<HTMLTextAreaElement>(null);
  const secsField = useRef<HTMLInputElement>(null);
  /** Il fuoco torna dove si scrive (il pulsante premuto si disattiva o sparisce). */
  const focusField = () => (field.current ?? voice.current)?.focus({ preventScroll: true });
  const isPrivate = chat.type === 'private';
  const code = recentCommand(ds.now());
  const target = { chatId: chat.chatId, threadId: chat.threadId };

  const chips = [
    ...(code && ((code.kind === 'user' && isPrivate) || (code.kind === 'group' && !isPrivate))
      ? [{ label: `${code.command.split(' ')[0] ?? ''} con il codice`, fill: code.command, note: '' }]
      : []),
    ...(isPrivate
      ? [{ label: '/start', fill: '/start ', note: '' }]
      : [
          { label: '/collega', fill: '/collega ', note: '' },
          { label: '/ordine', fill: '/ordine ', note: '' },
          { label: '/scollega', fill: '/scollega', note: '' },
        ]),
    { label: '/aiuto', fill: '/aiuto', note: '' },
  ];

  // «Rispondi» sta sul messaggio: scelto quello, si scrive subito
  const replyId = replyTo?.messageId ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo quando si sceglie un messaggio
  useEffect(() => {
    if (replyId !== null) focusField();
  }, [replyId]);

  async function sendText() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      if (!(await onSend({ ...target, text: t, replyToMessageId: replyId, forwarded }))) return;
      setText('');
      setForwarded(false);
      onClearReply();
    } finally {
      setBusy(false);
      focusField();
    }
  }
  async function sendVoice() {
    const n = Number(secs);
    if (!Number.isFinite(n) || n < 1 || n > VOICE_MAX) {
      setSecsErr(`Scrivi un numero di secondi da 1 a ${VOICE_MAX}.`);
      secsField.current?.focus();
      return;
    }
    setSecsErr(null);
    if (busy) return;
    setBusy(true);
    try {
      const sent = await onSend({
        ...target,
        voice: { seconds: Math.round(n), transcript: say },
        forwarded,
      });
      if (!sent) return;
      // inviato: la casella del testo del vocale si svuota (se non è partito non si arriva qui e il testo resta)
      const next = voiceFormAfterSend({ say, secs, forwarded });
      setSay(next.say);
      setForwarded(next.forwarded);
      onClearReply();
    } finally {
      setBusy(false);
      focusField();
    }
  }

  return (
    <div className="border-t border-line bg-surface-1 p-2.5">
      {replyTo ? (
        <p className="mb-2 flex items-center gap-2 rounded-ctl border border-line bg-surface-2 py-1 pl-2.5 pr-1 text-xs text-text-dim">
          <span className="min-w-0 flex-1 truncate">
            Risposta a: {replyTo.voiceSeconds != null ? 'vocale' : (replyTo.text ?? '').slice(0, 80)}
          </span>
          <button
            type="button"
            onClick={() => {
              onClearReply();
              focusField();
            }}
            aria-label="Togli la risposta"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-ctl hover:bg-surface-3 max-md:h-11 max-md:w-11"
          >
            <X size={14} aria-hidden />
          </button>
        </p>
      ) : null}

      <div role="group" aria-label="Tipo di messaggio" className="mb-2 flex gap-1.5">
        {(
          [
            ['text', 'Testo'],
            ['voice', 'Vocale finto'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={mode === v}
            onClick={() => setMode(v)}
            className={`inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-ctl border px-3 text-xs font-semibold max-md:min-h-11 ${mode === v ? 'border-line-strong bg-surface-3/80 text-text' : 'border-line text-text-dim hover:text-text'}`}
          >
            {v === 'voice' ? <MicrophoneStage size={14} aria-hidden /> : null}
            {label}
          </button>
        ))}
      </div>

      {mode === 'text' ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void sendText();
          }}
          className="flex flex-col gap-2"
        >
          <div className="-mx-0.5 flex gap-1.5 overflow-x-auto px-0.5 pb-0.5">
            {chips.map((c) => (
              <button
                key={c.label}
                type="button"
                onClick={() => {
                  setText(c.fill);
                  focusField();
                }}
                className="shrink-0 rounded-full border border-line-strong bg-surface-2 px-2.5 py-1.5 font-mono text-[11px] text-text-dim hover:text-text"
              >
                {c.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="tg-text">
              Messaggio
            </label>
            <Input
              ref={field}
              id="tg-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={isPrivate ? 'Scrivi al bot…' : 'Scrivi nel gruppo…'}
              autoComplete="off"
              className="min-w-0 flex-1"
            />
            <Button
              type="submit"
              variant="primary"
              aria-label="Invia"
              disabled={busy || !text.trim()}
              className="h-11 w-11 shrink-0 px-0"
            >
              {busy ? <WorkOrb /> : <PaperPlaneRight size={18} weight="fill" aria-hidden />}
            </Button>
          </div>
          <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs text-text-dim max-md:min-h-11">
            <input type="checkbox" checked={forwarded} onChange={(e) => setForwarded(e.target.checked)} />
            Messaggio inoltrato (prova che non diventa mai un ordine)
          </label>
        </form>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void sendVoice();
          }}
          className="flex flex-col gap-2.5"
        >
          {voiceOff ? (
            <p className="text-[13px] text-warn">
              Il trascrittore è spento: i vocali vengono rifiutati, usa /ordine.
            </p>
          ) : null}
          <Field label="Cosa dice il vocale (lo «sentirà» il trascrittore finto)">
            {({ id, describedBy }) => (
              <Textarea
                ref={voice}
                id={id}
                rows={2}
                value={say}
                onChange={(e) => setSay(e.target.value)}
                placeholder="Prepara gli annunci di Natale per la palestra"
                aria-describedby={describedBy}
                className="min-h-16"
              />
            )}
          </Field>
          <div className="flex items-start gap-3">
            <Field label="Durata in secondi (max 120)" error={secsErr}>
              {({ id, describedBy, invalid }) => (
                <Input
                  ref={secsField}
                  id={id}
                  inputMode="numeric"
                  value={secs}
                  onChange={(e) => setSecs(e.target.value)}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  className="w-24"
                />
              )}
            </Field>
            <div className="pt-[22px]">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? <WorkOrb /> : <MicrophoneStage size={16} aria-hidden />}
                Invia il vocale
              </Button>
            </div>
          </div>
          <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs text-text-dim max-md:min-h-11">
            <input type="checkbox" checked={forwarded} onChange={(e) => setForwarded(e.target.checked)} />
            Vocale inoltrato (non diventa mai un ordine)
          </label>
        </form>
      )}
    </div>
  );
}
