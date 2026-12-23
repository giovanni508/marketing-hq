'use client';

import { MagnifyingGlass } from '@phosphor-icons/react';
import { ClaudeCodeButton } from '../claude-code/entry';
import { HistoryMenu } from '../cronologia';
import { AgencyMenu, ClientPicker, PersonMenu } from './bar-parts';
import { ClaudeChip } from './claude-chip';
import { useCommand } from './command';
import { ServicesMenu, useServices } from './services';

const island = 'glass pointer-events-auto flex h-[52px] items-center rounded-[20px] px-1.5';

/** Barra in alto (computer): con chi si lavora, la ricerca, la cronologia, lo stato dei servizi e l'account Claude. */
export function TopBar() {
  const { openSearch } = useCommand();
  const services = useServices();
  return (
    <header className="@container/bar relative z-20 col-span-2 min-w-0">
      <div className="flex items-center gap-2.5">
        <div className={`${island} min-w-0 gap-0.5`}>
          <AgencyMenu />
          <span aria-hidden className="h-5 w-px shrink-0 bg-line-strong" />
          <ClientPicker className="w-[clamp(140px,20cqw,250px)]" />
        </div>
        <button
          type="button"
          onClick={openSearch}
          aria-keyshortcuts="Control+K"
          className={`${island} shrink-0 gap-2.5 px-4 text-sm text-text-dim transition-colors hover:text-text`}
        >
          <MagnifyingGlass size={18} aria-hidden />
          <span className="whitespace-nowrap @max-[52rem]/bar:sr-only">Cerca o vai a…</span>
          <kbd className="rounded-[7px] border border-line-strong px-1.5 py-0.5 font-sans text-[11px] font-medium text-text-faint @max-[70rem]/bar:hidden">
            Ctrl K
          </kbd>
        </button>
        <ClaudeCodeButton className="ml-auto" />
        <div className={`${island} min-w-0 gap-0.5 only:ml-auto`}>
          <HistoryMenu />
          <ServicesMenu services={services} />
          <span aria-hidden className="h-5 w-px shrink-0 bg-line-strong" />
          <ClaudeChip claude={services.claude} className="max-w-[clamp(130px,17cqw,300px)]" />
          <PersonMenu />
        </div>
      </div>
    </header>
  );
}
