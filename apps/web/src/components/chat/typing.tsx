'use client';

import { PERSON_REPLY_NO_COMPUTER_NOTE } from '@hq/core/browser';
import { AgentAvatar, Button, cn, Spinner } from '@hq/ui';
import { Warning } from '@phosphor-icons/react';
import { WorkOrb } from '@/components/work-orb';

/** Tre puntini che si accendono a turno (a movimento ridotto restano fermi: il testo dice già cosa succede). */
function Dots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-[3px]">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="h-[5px] w-[5px] rounded-full bg-current opacity-70 motion-safe:animate-pulse"
          style={{ animationDelay: `${i * 180}ms` }}
        />
      ))}
    </span>
  );
}

/** "Sta scrivendo…": gli agenti con una run in corso nel canale, con l'orb dei pensieri (thinking-orbs). */
export function Typing({
  agents,
  compact,
}: {
  agents: { slug: string; name: string; color: string; hero: { name: string } }[];
  compact?: boolean;
}) {
  const names = agents.map((a) => a.hero.name);
  const text =
    names.length === 1
      ? `${names[0]} sta scrivendo…`
      : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]} stanno scrivendo…`;
  const lead = agents[0];
  return (
    <div
      role="status"
      className={cn('flex items-center gap-2.5', compact ? 'mt-1' : 'mt-4')}
      data-testid="chat-typing"
    >
      {lead ? <AgentAvatar name={lead.name} color={lead.color} size={compact ? 28 : 40} /> : null}
      <div className="balloon balloon-quiet balloon-think flex items-center gap-2.5 px-3 py-1.5 text-[13px]">
        <WorkOrb size={20} state="composing" color={lead?.color} />
        <span>{text}</span>
        <Dots />
      </div>
    </div>
  );
}

/** Sotto il messaggio di una persona, se nessun computer ha preso in carico la risposta dopo ~20 secondi. */
export function NoComputerNote({ compact }: { compact?: boolean }) {
  return (
    <p
      role="status"
      data-testid="chat-no-computer"
      className={cn('mt-1 text-text-faint', compact ? 'text-[10px]' : 'text-[11px]')}
    >
      {PERSON_REPLY_NO_COMPUTER_NOTE}
    </p>
  );
}

/** Sotto il mio messaggio appena inviato, finché nessun computer l'ha preso in carico (primi ~20 secondi). */
export function WaitingNote({ compact }: { compact?: boolean }) {
  return (
    <p
      role="status"
      data-testid="chat-waiting"
      className={cn('mt-1 flex items-center gap-1.5 text-text-dim', compact ? 'text-[10px]' : 'text-[11px]')}
    >
      <WorkOrb size={20} state="connecting" />
      Inviato. Cerco chi può rispondere…
    </p>
  );
}

/** Stato di un messaggio non ancora arrivato sul server: "Invio…" oppure "Non inviato" con Riprova. */
export function SendStatus({
  failed,
  onRetry,
  onDiscard,
}: {
  failed: boolean;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  if (!failed)
    return (
      <p
        role="status"
        data-testid="chat-sending"
        className="mt-1 flex items-center gap-1.5 text-[11px] text-text-dim"
      >
        <Spinner size={11} />
        Invio…
      </p>
    );
  return (
    <div role="alert" data-testid="chat-send-failed" className="mt-1 flex flex-wrap items-center gap-2">
      <span className="flex items-center gap-1 text-[11px] font-semibold text-bad">
        <Warning size={13} weight="fill" aria-hidden />
        Non inviato. Il testo è al sicuro qui.
      </span>
      <Button size="sm" variant="primary" onClick={onRetry} className="max-md:min-h-11">
        Riprova
      </Button>
      <Button size="sm" variant="ghost" onClick={onDiscard} className="max-md:min-h-11">
        Elimina
      </Button>
    </div>
  );
}
