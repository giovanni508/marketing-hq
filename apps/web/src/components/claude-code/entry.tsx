'use client';

import { AgentAvatar, cn } from '@hq/ui';
import { CaretRight, TerminalWindow } from '@phosphor-icons/react';
import { useDock } from '@/components/shell/dock-context';
import { WorkOrb } from '@/components/work-orb';
import { agentOf } from '@/lib/chat';
import { CLAUDE_CODE_BUTTON, claudeCodeAgentsSummary } from '@/lib/claude-code';
import { claudeCodeNews } from './logic';
import { useClaudeCode } from './provider';

/** Acqua: la finestra è aperta. Ambra: un agente aspetta una risposta. Niente: è chiusa. */
function Mark({ className }: { className?: string }) {
  const { mine } = useClaudeCode();
  if (mine?.phase !== 'aperta') return null;
  const waits = mine.agents.some((a) => a.state === 'aspetta_te');
  return (
    <span aria-hidden className={cn('h-2 w-2 rounded-full', waits ? 'bg-signal' : 'bg-live', className)} />
  );
}

/** «Passa a Claude Code» nella barra in alto: apre le sessioni sul computer, o una finestra nuova sulla squadra già aperta. */
export function ClaudeCodeButton({ className }: { className?: string }) {
  const { can, mine, opening, busy, enter } = useClaudeCode();
  if (!can) return null;
  const open = mine?.phase === 'aperta';
  return (
    <button
      type="button"
      onClick={enter}
      disabled={busy}
      aria-label={
        opening
          ? 'Claude Code si sta aprendo'
          : open
            ? `${CLAUDE_CODE_BUTTON}: la squadra è aperta, apre un’altra finestra sul computer`
            : CLAUDE_CODE_BUTTON
      }
      title={
        open
          ? 'La squadra è già aperta: apre un’altra finestra sul tuo computer, senza raddoppiare gli agenti'
          : 'Apre 19 sessioni di Claude Code sul tuo computer, una per ogni agente'
      }
      data-testid="passa-a-claude-code"
      className={cn(
        'glass pointer-events-auto flex h-[52px] shrink-0 items-center gap-2.5 rounded-[20px] px-4 text-sm font-semibold text-text transition-colors hover:border-line-strong disabled:cursor-progress',
        className,
      )}
    >
      <span className="relative grid h-5 w-5 place-items-center">
        {opening || busy ? <WorkOrb state="connecting" /> : <TerminalWindow size={20} aria-hidden />}
        <Mark className="absolute -right-1 -top-1 ring-2 ring-surface-1" />
      </span>
      <span className="whitespace-nowrap @max-[66rem]/bar:hidden">
        {opening ? 'Apro Claude Code…' : CLAUDE_CODE_BUTTON}
      </span>
    </button>
  );
}

/** Lo stesso, come riga del foglio «Altro» sul telefono: la finestra si apre sul computer. */
export function ClaudeCodeSheetRow({ onGo }: { onGo: () => void }) {
  const { can, mine, opening, busy, enter } = useClaudeCode();
  const { showClaudeCode } = useDock();
  if (!can) return null;
  const open = mine?.phase === 'aperta';
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        onGo();
        // dal telefono la finestra è già davanti sul computer: qui interessa la conversazione
        if (open || opening) showClaudeCode();
        else enter();
      }}
      className="flex w-full shrink-0 items-center gap-3 rounded-ctl border border-line bg-surface-2/70 px-3.5 py-3 text-left"
    >
      <TerminalWindow size={22} aria-hidden className="shrink-0 text-text-dim" />
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block text-sm font-semibold">{CLAUDE_CODE_BUTTON}</span>
        <span className="block text-xs text-text-dim">
          {open
            ? claudeCodeAgentsSummary(mine.agents).text
            : opening
              ? 'Si sta aprendo sul tuo computer'
              : 'La finestra si apre sul tuo computer'}
        </span>
      </span>
      <Mark />
    </button>
  );
}

/** La voce «Claude Code» accanto ai canali della chat. */
export function ClaudeCodeEntry({
  on,
  onChoose,
  dense,
}: {
  on: boolean;
  onChoose: () => void;
  dense?: boolean;
}) {
  const { can, mine, opening } = useClaudeCode();
  if (!can) return null;
  const open = mine?.phase === 'aperta';
  return (
    <button
      type="button"
      onClick={onChoose}
      aria-current={on ? 'true' : undefined}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-ctl text-left transition-colors',
        dense
          ? 'min-h-10 px-2.5 py-1.5 text-sm text-text-dim hover:bg-surface-3/60 hover:text-text aria-[current=true]:bg-surface-3 aria-[current=true]:text-text'
          : 'min-h-12 border border-transparent px-3 py-2 hover:bg-surface-3/45 aria-[current=true]:border-line-strong aria-[current=true]:bg-surface-3/80',
      )}
    >
      <TerminalWindow
        size={dense ? 16 : 18}
        aria-hidden
        className={cn('shrink-0', on ? 'text-text' : 'text-text-faint')}
      />
      <span className="min-w-0 flex-1">
        <span
          className={cn('block truncate text-sm font-medium leading-snug', !dense && !on && 'text-text-dim')}
        >
          Claude Code
        </span>
        {dense ? null : (
          <span className="block truncate text-xs text-text-faint">
            {open
              ? claudeCodeAgentsSummary(mine.agents).text
              : opening
                ? 'Si sta aprendo'
                : 'La squadra sul tuo computer'}
          </span>
        )}
      </span>
      <Mark />
    </button>
  );
}

/** Chi lavora o aspetta in Claude Code, quando si sta guardando altro: porta al canale. */
export function ClaudeCodeNews({ className }: { className?: string }) {
  const { mine } = useClaudeCode();
  const { showClaudeCode } = useDock();
  const news = mine?.phase === 'aperta' ? claudeCodeNews(mine.agents) : null;
  if (!news) return null;
  const waits = news.tone === 'aspetta';
  return (
    <button
      type="button"
      onClick={showClaudeCode}
      data-testid="claude-code-novita"
      className={cn(
        'flex min-h-10 items-center gap-2.5 rounded-ctl border px-2.5 py-2 text-left text-[12.5px] font-medium text-text transition-colors max-md:min-h-11',
        waits
          ? 'border-signal/35 bg-signal/[0.07] hover:border-signal/60'
          : 'border-live/25 bg-live/[0.07] hover:border-live/50',
        className,
      )}
    >
      <span className="flex -space-x-2 pl-0.5">
        {news.slugs.slice(0, 3).map((s) => {
          const a = agentOf(s);
          return a ? <AgentAvatar key={s} name={a.name} color={a.color} size={24} live={!waits} /> : null;
        })}
      </span>
      <span className="min-w-0 flex-1 truncate">{news.text}</span>
      <CaretRight
        size={13}
        weight="bold"
        aria-hidden
        className={cn('shrink-0', waits ? 'text-signal' : 'text-live')}
      />
    </button>
  );
}
