'use client';

import { AGENT_CATALOG } from '@hq/core/browser';
import { AgentAvatar, cn, Modal } from '@hq/ui';
import {
  Buildings,
  ChatsCircle,
  Compass,
  type Icon,
  MagnifyingGlass,
  Megaphone,
  PlusCircle,
  SealCheck,
  TerminalWindow,
} from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDataSource, useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { CLAUDE_CODE_BUTTON } from '@/lib/claude-code';
import { useClaudeCode } from '../claude-code/provider';
import { navFor } from '../nav';
import { useTutorial } from '../tutorial/provider';
import { COMMAND_GROUP_LABEL, type Command, findCommands, groupCommands } from './command-search';
import { useDock } from './dock-context';
import { warmRoute } from './warm-routes';

const Ctx = createContext<{ openSearch: () => void }>({ openSearch: () => {} });
export const useCommand = () => useContext(Ctx);

interface Row extends Command {
  icon?: Icon;
  agent?: { name: string; color: string };
  href?: string;
  run?: () => void;
}

/** La ricerca rapida: si apre con Ctrl K da ogni schermata, o dalla barra in alto. */
export function CommandProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openSearch = useCallback(() => setOpen(true), []);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      setOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const value = useMemo(() => ({ openSearch }), [openSearch]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <Modal open={open} onOpenChange={setOpen} title="Cerca o vai a una schermata">
        <Search close={() => setOpen(false)} />
      </Modal>
    </Ctx.Provider>
  );
}

function useRows(): Row[] {
  const { session, role, workspaceId } = useApp();
  const dock = useDock();
  const claude = useClaudeCode();
  const tutorial = useTutorial();
  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  return useMemo(() => {
    const viewer = role === 'viewer';
    const rows: Row[] = [];
    if (!viewer)
      rows.push({
        id: 'ordine',
        group: 'azioni',
        label: 'Dai un ordine a Zeno',
        hint: 'Lui sceglie gli agenti e prepara il piano',
        words: 'nick fury lancia lavoro piano',
        icon: Megaphone,
        run: dock.order,
      });
    rows.push({
      id: 'scrivi',
      group: 'azioni',
      label: viewer ? 'Leggi la chat della squadra' : 'Scrivi alla squadra',
      hint: 'Apre la chat a destra',
      words: 'messaggio chat',
      icon: ChatsCircle,
      run: () => dock.mention(''),
    });
    rows.push({
      id: 'approva',
      group: 'azioni',
      label: 'Guarda cosa aspetta il tuo ok',
      hint: 'Le consegne da approvare o rifiutare',
      words: 'approva rifiuta bozze',
      icon: SealCheck,
      href: '/approvazioni',
    });
    if (claude.can)
      rows.push({
        id: 'claude-code',
        group: 'azioni',
        label: CLAUDE_CODE_BUTTON,
        hint: 'Una sessione per ogni agente sul tuo computer',
        words: 'terminale finestra sessione computer',
        icon: TerminalWindow,
        run: claude.enter,
      });
    if (role === 'capo' || role === 'manager')
      rows.push({
        id: 'cliente-nuovo',
        group: 'azioni',
        label: 'Aggiungi un cliente',
        hint: 'Bastano nome e settore, il resto si completa dopo',
        words: 'nuovo crea',
        icon: PlusCircle,
        href: '/clienti/nuovo',
      });
    if (tutorial)
      rows.push({
        id: 'tutorial',
        group: 'azioni',
        label: 'Rivedi il tutorial',
        hint: 'Zeno ti mostra dove sta tutto',
        words: 'guida aiuto come funziona inizio',
        icon: Compass,
        run: tutorial.start,
      });
    for (const n of navFor(session, role))
      rows.push({ id: n.href, group: 'schermate', label: n.label, hint: n.hint, icon: n.icon, href: n.href });
    for (const c of clients.data ?? [])
      rows.push({
        id: `cliente:${c.client.id}`,
        group: 'clienti',
        label: c.client.name,
        hint: 'Apri la scheda del cliente',
        words: c.client.slug.replaceAll('-', ' '),
        icon: Buildings,
        href: `/clienti/${c.client.slug}`,
      });
    for (const a of AGENT_CATALOG)
      rows.push({
        id: `agente:${a.slug}`,
        group: 'agenti',
        label: a.name,
        hint: a.role,
        words: `${a.hero.name} ${a.role}`,
        agent: { name: a.name, color: a.color },
        href: `/agenti/${a.slug}`,
      });
    return rows;
  }, [session, role, clients.data, dock.order, dock.mention, claude.can, claude.enter, tutorial]);
}

function Search({ close }: { close: () => void }) {
  const router = useRouter();
  const ds = useDataSource();
  const { workspaceId, clientId } = useApp();
  const rows = useRows();
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => groupCommands(findCommands(rows, text), text.trim() !== ''), [rows, text]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = flat[Math.min(at, flat.length - 1)];

  // la riga scelta con le frecce resta in vista, e la sua schermata si prepara già
  useEffect(() => {
    if (!active) return;
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    if (active.href) warmRoute(ds, active.href, workspaceId, clientId);
  }, [active, ds, workspaceId, clientId]);

  const go = (r: Row) => {
    close();
    if (r.href) router.push(r.href);
    else r.run?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (flat.length === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setAt((i) => (Math.min(i, flat.length - 1) + step + flat.length) % flat.length);
    } else if (e.key === 'Enter' && active && !e.nativeEvent.isComposing) {
      e.preventDefault();
      go(active);
    }
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-5">
        <MagnifyingGlass size={20} aria-hidden className="shrink-0 text-text-faint" />
        <input
          role="combobox"
          aria-expanded
          aria-controls={`${id}-lista`}
          aria-activedescendant={active ? `${id}-${active.id}` : undefined}
          aria-label="Cerca una schermata, un cliente, un agente o un'azione"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
          }}
          onKeyDown={onKey}
          placeholder="Cerca un cliente, un agente, una schermata"
          autoComplete="off"
          spellCheck={false}
          className="h-[60px] min-w-0 flex-1 bg-transparent text-base text-text outline-none placeholder:text-text-faint"
        />
        <kbd className="rounded-[7px] border border-line-strong px-1.5 py-0.5 font-sans text-[11px] text-text-faint max-md:hidden">
          Esc
        </kbd>
      </div>
      <div
        ref={list}
        id={`${id}-lista`}
        role="listbox"
        aria-label="Risultati"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 [scrollbar-width:thin]"
      >
        {flat.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-text-dim">
            Non trovo niente con «{text.trim()}». Prova con il nome di un cliente o con quello che fa un
            agente.
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.group} role="group" aria-label={COMMAND_GROUP_LABEL[g.group]} className="pb-1.5">
              <p aria-hidden className="px-3 pb-1 pt-2 text-xs font-semibold text-text-faint">
                {COMMAND_GROUP_LABEL[g.group]}
              </p>
              {g.items.map((r) => {
                const on = r === active;
                const RowIcon = r.icon;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: la tastiera passa dalla casella (frecce e Invio)
                  <div
                    key={r.id}
                    id={`${id}-${r.id}`}
                    role="option"
                    aria-selected={on}
                    tabIndex={-1}
                    onClick={() => go(r)}
                    onPointerMove={() => {
                      const i = flat.indexOf(r);
                      if (i !== at) setAt(i);
                    }}
                    className={cn(
                      'flex min-h-12 cursor-pointer items-center gap-3 rounded-ctl px-3 py-1.5',
                      on ? 'bg-surface-3' : '',
                    )}
                  >
                    {r.agent ? (
                      <AgentAvatar name={r.agent.name} color={r.agent.color} size={30} />
                    ) : RowIcon ? (
                      <span className="grid w-[30px] shrink-0 place-items-center">
                        <RowIcon size={20} aria-hidden className={on ? 'text-text' : 'text-text-dim'} />
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-sm font-semibold text-text">{r.label}</span>
                      <span className="block truncate text-xs text-text-dim">{r.hint}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </>
  );
}
