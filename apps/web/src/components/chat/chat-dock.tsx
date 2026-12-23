'use client';

import type { ChatChannelKey } from '@hq/core/browser';
import { AgentAvatar, cn, Details, Skeleton } from '@hq/ui';
import {
  ArrowsOutSimple,
  At,
  CaretDown,
  ChatsCircle,
  Hash,
  SidebarSimple,
  TerminalWindow,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { ClaudeCodeChannel } from '@/components/claude-code/channel';
import { ClaudeCodeEntry, ClaudeCodeNews } from '@/components/claude-code/entry';
import { useClaudeCode } from '@/components/claude-code/provider';
import { useDock } from '@/components/shell/dock-context';
import { useQuery } from '@/data/provider';
import type { ChatChannelView, Id } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { channelToShow } from '@/lib/chat';
import { Composer } from './composer';
import { Conversation } from './conversation';
import { OrderAnswer, OrderBox } from './order-box';
import { useChatChannels, useWorkingAgents } from './use-chat';
import { useOrder } from './use-order';

/**
 * La chat fissa a destra, su ogni schermata: si scrive alla squadra o si dà un ordine a Zeno senza lasciare quello che
 * si sta guardando. Segue il cliente scelto in alto; chiusa, resta una striscia con i non letti e chi sta lavorando.
 */
export function ChatDock() {
  const { workspaceId, clientId, role, session } = useApp();
  const dock = useDock();
  const { wide, setOpen } = dock;
  const pathname = usePathname();
  const channels = useChatChannels(workspaceId);
  const working = useWorkingAgents(workspaceId);
  const order = useOrder();
  const claude = useClaudeCode();
  const inClaude = claude.can && dock.place === 'claude-code';
  // il canale aperto, scelto a mano o da solo, resta quello finché non si cambia cliente in alto
  const [seen, setSeen] = useState<{ client: Id | null; key: ChatChannelKey } | null>(null);
  const list = channels.data ?? [];
  const key = channelToShow(list, clientId, seen);
  const found = list.find((c) => c.channel.key === key);
  if (dock.open && found && (seen?.client !== clientId || seen.key !== key))
    setSeen({ client: clientId, key });
  const current = found ?? list[0];
  const unread = list.reduce((n, c) => n + c.unread, 0);
  const mentions = list.reduce((n, c) => n + c.mentions, 0);

  // schermi stretti: la chat sta sopra alla scheda, quindi cambiando schermata si chiude
  // biome-ignore lint/correctness/useExhaustiveDependencies: conta il cambio di schermata
  useEffect(() => {
    if (!wide) setOpen(false);
  }, [pathname, wide]);

  if (!dock.open)
    return (
      <aside
        aria-label="Chat della squadra"
        data-guida="chat"
        className="glass flex h-full w-[58px] flex-col items-center gap-3 rounded-lastra py-2.5"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-label={unread > 0 ? `Apri la chat: ${unread} non letti` : 'Apri la chat'}
          title="Apri la chat"
          className="relative grid h-10 w-10 place-items-center rounded-ctl text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text"
        >
          <ChatsCircle size={22} weight={unread > 0 ? 'fill' : 'regular'} aria-hidden />
          <Unread n={unread} mentions={mentions} className="absolute -right-0.5 -top-0.5" />
        </button>
        {working.length > 0 ? (
          <Link
            href="/officina"
            aria-label={`${working.length} al lavoro: apri l'Officina`}
            className="mt-1 flex flex-col items-center gap-2.5"
          >
            {working.slice(0, 6).map((a) => (
              <AgentAvatar key={a.slug} name={a.name} color={a.color} size={34} live />
            ))}
          </Link>
        ) : null}
      </aside>
    );

  return (
    <aside
      aria-label="Chat della squadra"
      data-guida="chat"
      className={cn(
        'glass flex h-full w-[344px] flex-col overflow-hidden rounded-lastra min-[1536px]:w-[384px]',
        !wide && 'shadow-float',
      )}
    >
      <header className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-2.5">
        <DockChannels
          list={list}
          current={inClaude ? undefined : current}
          inClaude={inClaude}
          onClaude={() => dock.setPlace('claude-code')}
          onChoose={(key) => {
            dock.setPlace('squadra');
            setSeen({ client: clientId, key });
          }}
        />
        <Link
          href={
            inClaude ? '/chat?canale=claude-code' : current ? `/chat?canale=${current.channel.key}` : '/chat'
          }
          aria-label="Apri la chat a tutto schermo"
          title="Chat a tutto schermo"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] text-text-faint transition-colors hover:bg-surface-3/60 hover:text-text"
        >
          <ArrowsOutSimple size={17} aria-hidden />
        </Link>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-expanded
          aria-label="Riduci la chat"
          title="Riduci la chat"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] text-text-faint transition-colors hover:bg-surface-3/60 hover:text-text"
        >
          <SidebarSimple size={18} mirrored aria-hidden />
        </button>
      </header>
      <WorkingRow agents={working} />
      {inClaude ? null : <ClaudeCodeNews className="mx-2.5 mb-1" />}
      {inClaude ? (
        <ClaudeCodeChannel dense className="flex-1" />
      ) : !current ? (
        channels.error ? (
          <p className="m-3 rounded-ctl bg-bad-surface p-3 text-sm text-bad-text" role="alert">
            La chat non risponde: {channels.error.message}{' '}
            <button type="button" className="font-semibold underline" onClick={channels.reload}>
              Riprova
            </button>
          </p>
        ) : (
          <div className="flex flex-1 flex-col gap-4 px-3.5 pt-5" role="status" aria-label="Carico la chat">
            <Skeleton className="h-14 w-4/5" />
            <Skeleton className="h-20 w-11/12" />
            <Skeleton className="h-14 w-3/4" />
          </div>
        )
      ) : (
        <Conversation
          key={current.channel.key}
          className="flex-1"
          dense
          workspaceId={workspaceId as Id}
          view={current}
          me={session?.userId ?? null}
          canWrite={role !== 'viewer'}
          header={() => null}
          footer={({ send, people }) => (
            <div className="flex flex-col gap-2">
              {dock.mode === 'ordine' ? <OrderAnswer order={order} /> : null}
              <ModeSwitch mode={dock.mode} onChange={dock.setMode} />
              {dock.mode === 'ordine' ? (
                <OrderBox order={order} />
              ) : (
                <Composer
                  dense
                  channelLabel={current.channel.label}
                  people={people}
                  seed={dock.seed}
                  onSend={send}
                />
              )}
            </div>
          )}
        />
      )}
    </aside>
  );
}

function Unread({ n, mentions, className }: { n: number; mentions: number; className?: string }) {
  if (n === 0) return null;
  return (
    <span
      className={cn(
        'num grid h-[18px] min-w-[18px] place-items-center rounded-full px-1 text-[10px] font-bold',
        mentions > 0 ? 'bg-bad text-cave' : 'bg-signal text-signal-ink',
        className,
      )}
    >
      {n > 99 ? '99+' : n}
      <span className="sr-only"> non letti</span>
    </span>
  );
}

/** Chi sta lavorando adesso, in tutta l'agenzia: porta all'Officina. */
function WorkingRow({
  agents,
}: {
  agents: { slug: string; name: string; color: string; hero: { name: string } }[];
}) {
  if (agents.length === 0) return null;
  const names = agents.map((a) => a.hero.name);
  const text =
    names.length === 1
      ? `${names[0]} sta lavorando`
      : names.length === 2
        ? `${names[0]} e ${names[1]} stanno lavorando`
        : `${names[0]}, ${names[1]} e altri ${names.length - 2} stanno lavorando`;
  return (
    <Link
      href="/officina"
      data-testid="chat-al-lavoro"
      className="mx-2.5 mb-1 flex items-center gap-2.5 rounded-ctl border border-live/25 bg-live/[0.07] px-2.5 py-2 text-[12.5px] font-medium text-text transition-colors hover:border-live/50"
    >
      <span className="flex -space-x-2 pl-0.5">
        {agents.slice(0, 3).map((a) => (
          <AgentAvatar key={a.slug} name={a.name} color={a.color} size={24} live />
        ))}
      </span>
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <span className="shrink-0 font-semibold text-live">Guarda</span>
    </Link>
  );
}

function ModeSwitch({
  mode,
  onChange,
}: {
  mode: 'messaggio' | 'ordine';
  onChange: (m: 'messaggio' | 'ordine') => void;
}) {
  const items = [
    { value: 'messaggio', label: 'Messaggio' },
    { value: 'ordine', label: 'Ordine a Zeno' },
  ] as const;
  return (
    <div
      role="radiogroup"
      aria-label="Cosa vuoi scrivere"
      className="relative grid grid-cols-2 rounded-[12px] bg-cave-deep/55 p-[3px]"
    >
      <span
        aria-hidden
        className="absolute inset-y-[3px] left-[3px] w-[calc(50%-3px)] rounded-[9px] bg-surface-3 transition-[translate] duration-300 ease-lastra"
        style={{ translate: mode === 'ordine' ? '100%' : '0' }}
      />
      {items.map((i) => (
        <label
          key={i.value}
          className="relative cursor-pointer rounded-[9px] py-1.5 text-center text-xs font-semibold text-text-faint transition-colors has-[:checked]:text-text has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-signal hover:text-text"
        >
          <input
            type="radio"
            name="chat-modo"
            value={i.value}
            checked={mode === i.value}
            onChange={() => onChange(i.value)}
            className="sr-only"
          />
          {i.label}
        </label>
      ))}
    </div>
  );
}

/** Scelta del canale: la squadra intera o un cliente. */
function DockChannels({
  list,
  current,
  inClaude,
  onClaude,
  onChoose,
}: {
  list: ChatChannelView[];
  current: ChatChannelView | undefined;
  inClaude: boolean;
  onClaude: () => void;
  onChoose: (k: ChatChannelKey) => void;
}) {
  const claude = useClaudeCode();
  const { workspaceId } = useApp();
  const [open, setOpen] = useState(false);
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const nameOf = useMemo(() => {
    const m = new Map((clients.data ?? []).map((c) => [c.client.id, c.client.name]));
    return (c: ChatChannelView) =>
      c.channel.clientId ? (m.get(c.channel.clientId) ?? c.channel.slug) : 'Tutta la squadra';
  }, [clients.data]);
  const others = list.filter((c) => c !== current);
  const unread = others.reduce((n, c) => n + c.unread, 0);
  const mentions = others.reduce((n, c) => n + c.mentions, 0);
  return (
    <Details
      align="start"
      label="Cambia canale"
      open={open}
      onOpenChange={setOpen}
      className="w-[300px] p-1.5"
      trigger={
        <button
          type="button"
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[11px] px-2 text-left transition-colors hover:bg-surface-3/60"
        >
          {inClaude ? <TerminalWindow size={17} aria-hidden className="shrink-0 text-text-dim" /> : null}
          <span className="min-w-0 truncate font-display text-[15px]">
            {inClaude ? 'Claude Code' : current ? nameOf(current) : 'Chat'}
          </span>
          <CaretDown size={12} weight="bold" aria-hidden className="shrink-0 text-text-faint" />
          <Unread n={unread} mentions={mentions} />
        </button>
      }
    >
      <ul className="flex max-h-[min(60vh,420px)] flex-col gap-0.5 overflow-y-auto">
        {list.map((c) => (
          <li key={c.channel.key}>
            <button
              type="button"
              aria-current={c === current ? 'true' : undefined}
              onClick={() => {
                onChoose(c.channel.key);
                setOpen(false);
              }}
              className="flex min-h-10 w-full items-center gap-2.5 rounded-ctl px-2.5 py-1.5 text-left text-sm text-text-dim transition-colors hover:bg-surface-3/60 hover:text-text aria-[current=true]:bg-surface-3 aria-[current=true]:text-text"
            >
              <Hash size={16} aria-hidden className="shrink-0 text-text-faint" />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  c.unread > 0 ? 'font-bold text-text' : 'font-medium',
                )}
              >
                {nameOf(c)}
              </span>
              {c.mentions > 0 ? (
                <At size={14} weight="bold" className="text-bad" aria-label="Ti hanno chiamato" />
              ) : null}
              <Unread n={c.unread} mentions={c.mentions} />
            </button>
          </li>
        ))}
        {claude.can ? (
          <li className="mt-1 border-t border-line pt-1">
            <ClaudeCodeEntry
              dense
              on={inClaude}
              onChoose={() => {
                onClaude();
                setOpen(false);
              }}
            />
          </li>
        ) : null}
      </ul>
    </Details>
  );
}
