'use client';

import { PERSON_REPLY_NO_COMPUTER_NOTE } from '@hq/core/browser';
import { AgentAvatar, cn } from '@hq/ui';
import { WorkOrb } from '@/components/work-orb';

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
