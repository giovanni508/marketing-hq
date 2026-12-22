'use client';

import { Badge, Button, EmptyState, Select, Sheet } from '@hq/ui';
import { CaretDown, Funnel, MagnifyingGlass } from '@phosphor-icons/react';
import { type RefObject, useId, useRef, useState } from 'react';
import { useSheet } from '@/components/use-sheet';
import type { SkillsSnapshot } from '@/data/types';
import {
  activeFilterCount,
  buildSkillItems,
  countText,
  EMPTY_QUERY,
  filterSkills,
  ORIGIN_TEXT,
  originText,
  PRESENCE_TEXT,
  type SkillItem,
  type SkillQuery,
  type SkillStatus,
  STATUS_TEXT,
  skillAgents,
} from '@/lib/skill-list';

const STATUS_COLOR: Record<SkillStatus, string | undefined> = {
  ok: 'var(--color-ok)',
  partial: 'var(--color-signal)',
  nowhere: 'var(--color-bad)',
};

/** Elenco preciso delle skill con ricerca e filtri. `query` e `onQuery` li governa la pagina (indirizzo condivisibile). */
export function SkillList({
  snap,
  query,
  onQuery,
  countRef,
}: {
  snap: SkillsSnapshot;
  query: SkillQuery;
  onQuery: (q: SkillQuery) => void;
  /** La riga del conteggio, dove comincia l'elenco: la pagina ci porta chi ha premuto «Mostrala». */
  countRef?: RefObject<HTMLParagraphElement | null>;
}) {
  const sheet = useSheet<true>();
  const ownCount = useRef<HTMLParagraphElement>(null);
  const count = countRef ?? ownCount;
  const items = buildSkillItems(snap);
  const shown = filterSkills(items, query);
  // «Azzera filtri» toglie anche la ricerca; il numero sul pulsante no, la ricerca si vede già nel suo campo
  const n = activeFilterCount(query);
  const chosen = activeFilterCount({ ...query, q: '' });
  // i filtri sono cosa rara: stanno chiusi, a meno che l'indirizzo non ne porti già uno
  const [filters, setFilters] = useState(chosen > 0);
  const panel = useId();
  const set = (p: Partial<SkillQuery>) => onQuery({ ...query, ...p });
  const reset = () => {
    onQuery({ ...EMPTY_QUERY, ordine: query.ordine });
    // il pulsante premuto sparisce: il fuoco va al conteggio, che dice com'è cambiato l'elenco
    count.current?.focus({ preventScroll: true });
  };
  const silent = snap.computers.some((c) => !c.inventory);
  const groups = [
    { title: 'Da controllare', ok: false },
    { title: silent ? 'Su tutti i computer che hanno risposto' : 'Su tutti i computer', ok: true },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <SearchField value={query.q} onChange={(q) => set({ q })} />
        <Button
          variant="secondary"
          className="min-h-11 max-md:hidden"
          aria-expanded={filters}
          aria-controls={panel}
          onClick={() => setFilters((v) => !v)}
        >
          <Funnel size={16} aria-hidden /> Filtri{chosen > 0 ? ` (${chosen})` : ''}
        </Button>
        <Button
          variant="secondary"
          className="min-h-11 md:hidden"
          onClick={(e) => sheet.show(true, e.currentTarget)}
          aria-label={chosen > 0 ? `Filtri, ${chosen === 1 ? 'uno attivo' : `${chosen} attivi`}` : 'Filtri'}
        >
          <Funnel size={16} aria-hidden /> Filtri{chosen > 0 ? ` (${chosen})` : ''}
        </Button>
        <div id={panel} className={filters ? 'hidden w-full md:block' : 'hidden'}>
          <FilterFields prefix="d" snap={snap} items={items} query={query} set={set} />
        </div>
      </div>
      <Sheet
        open={sheet.open}
        onOpenChange={(o) => !o && sheet.close()}
        title="Filtri delle skill"
        description="Scegli cosa vedere. Si applicano subito."
        side="bottom"
      >
        <FilterFields prefix="m" snap={snap} items={items} query={query} set={set} stacked />
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-text-dim" aria-live="polite">
            {countText(shown.length, items.length)}
          </p>
          <Button className="min-h-11" onClick={sheet.close}>
            Mostra
          </Button>
        </div>
      </Sheet>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <p
          ref={count}
          tabIndex={-1}
          className="scroll-mt-4 text-sm font-medium outline-none max-md:scroll-mt-[calc(var(--chrome-top)+1rem)]"
          aria-live="polite"
          data-testid="skill-conteggio"
        >
          {countText(shown.length, items.length)}
        </p>
        {n > 0 ? (
          <Button variant="ghost" className="min-h-11" onClick={reset}>
            Azzera filtri
          </Button>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <EmptyState
          title="Nessuna skill con questi filtri"
          description="Prova a togliere un filtro o a cercare con meno parole."
          action={
            n > 0 ? (
              <Button variant="secondary" className="min-h-11" onClick={reset}>
                Azzera filtri
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="flex flex-col gap-5" data-testid="skill-elenco">
          {groups.map((g) => {
            const rows = shown.filter((s) => (s.status === 'ok') === g.ok);
            return rows.length === 0 ? null : (
              <section key={g.title} aria-label={g.title}>
                <h2 className="mb-2 font-display text-lg leading-tight">{g.title}</h2>
                <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface-3/15">
                  {rows.map((s) => (
                    <SkillRowView key={s.name} s={s} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      <p className="text-xs text-text-faint">
        Dove c&apos;è scritto «non verificato» il computer non ha ancora visto la skill nell&apos;avvio di una
        run: non si presume che gli agenti la usino.
      </p>
    </div>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1 basis-56">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-text-dim">
        Cerca per nome o descrizione
      </label>
      <div className="relative">
        <MagnifyingGlass
          size={16}
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-faint"
        />
        <input
          id={id}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="es. pdf, funnel, email"
          autoComplete="off"
          className="h-11 w-full rounded-ctl border border-line bg-cave-deep pl-9 pr-3 text-sm placeholder:text-text-faint"
        />
      </div>
    </div>
  );
}

function FilterFields({
  prefix,
  snap,
  items,
  query,
  set,
  stacked = false,
}: {
  prefix: string;
  snap: SkillsSnapshot;
  items: SkillItem[];
  query: SkillQuery;
  set: (p: Partial<SkillQuery>) => void;
  stacked?: boolean;
}) {
  const f = (k: string) => `skill-${prefix}-${k}`;
  const field = (id: string, label: string, el: React.ReactNode) => (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-text-dim">
        {label}
      </label>
      {el}
    </div>
  );
  return (
    <div
      className={stacked ? 'flex flex-col gap-3' : 'grid grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-5'}
    >
      {field(
        f('origine'),
        'Origine',
        <Select
          id={f('origine')}
          className="min-h-11 w-full"
          value={query.origine}
          onChange={(e) => set({ origine: e.target.value as SkillQuery['origine'] })}
        >
          <option value="">Tutte</option>
          {Object.entries(ORIGIN_TEXT).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>,
      )}
      {field(
        f('agente'),
        'Usata da',
        <Select
          id={f('agente')}
          className="min-h-11 w-full"
          value={query.agente}
          onChange={(e) => set({ agente: e.target.value })}
        >
          <option value="">Tutti gli agenti</option>
          {skillAgents(items).map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </Select>,
      )}
      {field(
        f('pc'),
        'Computer o persona',
        <Select
          id={f('pc')}
          className="min-h-11 w-full"
          value={query.pc}
          onChange={(e) => set({ pc: e.target.value })}
        >
          <option value="">Tutti i computer</option>
          {snap.computers
            .filter((c) => c.inventory)
            .map((c) => (
              <option key={c.deviceId} value={c.deviceId}>
                {computerName(c.deviceName, c.userName)}
              </option>
            ))}
        </Select>,
      )}
      {field(
        f('stato'),
        'Stato',
        <Select
          id={f('stato')}
          className="min-h-11 w-full"
          value={query.stato}
          onChange={(e) => set({ stato: e.target.value as SkillQuery['stato'] })}
        >
          <option value="">Tutti</option>
          <option value="ok">{STATUS_TEXT.ok}</option>
          <option value="partial">Mancanti su qualche computer</option>
          <option value="nowhere">{STATUS_TEXT.nowhere}</option>
        </Select>,
      )}
      {field(
        f('ordine'),
        'Ordina per',
        <Select
          id={f('ordine')}
          className="min-h-11 w-full"
          value={query.ordine}
          onChange={(e) => set({ ordine: e.target.value as SkillQuery['ordine'] })}
        >
          <option value="nome">Nome</option>
          <option value="usate">Più usate dagli agenti</option>
        </Select>,
      )}
    </div>
  );
}

function SkillRowView({ s }: { s: SkillItem }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  // senza origine = la chiede un agente, ma non è in nessun inventario
  const what =
    s.origin === null
      ? 'La chiede un agente, ma nessun computer ce l\u2019ha.'
      : s.description?.trim() || 'Senza descrizione.';
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-3/40 focus-visible:-outline-offset-2"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="break-words text-sm font-semibold">{s.name}</span>
            {s.status === 'ok' ? null : <Badge color={STATUS_COLOR[s.status]}>{STATUS_TEXT[s.status]}</Badge>}
          </span>
          <span className="line-clamp-2 break-words text-[13px] text-text-dim @xl:line-clamp-1">{what}</span>
        </span>
        <span className="num shrink-0 text-right text-xs text-text-dim">
          {s.knownOn > 0 ? `su ${s.activeOn} di ${s.knownOn}` : 'su nessun'}
          <span className={s.knownOn > 0 ? '@max-xl:sr-only' : undefined}> computer</span>
        </span>
        <CaretDown
          size={14}
          aria-hidden
          className={`shrink-0 text-text-dim transition-transform duration-200 motion-reduce:transition-none ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {open ? (
        <div id={panel} className="grid gap-4 px-4 pb-4 text-[13px] @2xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <p className="break-words">{what}</p>
            <p className="flex flex-wrap items-center gap-2">
              <Badge>{originText(s.origin, s.plugin)}</Badge>
              {s.version ? <span className="text-xs text-text-faint">versione {s.version}</span> : null}
            </p>
            <p className="break-words text-text-dim">
              {s.usedBy.length > 0 ? `Usata da ${s.usedBy.join(', ')}` : 'Nessun agente la usa.'}
            </p>
          </div>
          <section className="min-w-0">
            <h3 className="text-xs font-semibold text-text-dim">Dove si trova</h3>
            <ul className="mt-1 flex flex-col gap-1">
              {s.computers.map((c) => (
                <li key={c.deviceId} className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="break-words">{computerName(c.deviceName, c.userName)}</span>
                  <span className={c.state === 'active' ? '' : 'text-text-faint'}>
                    {PRESENCE_TEXT[c.state]}
                    {c.state === 'active' ? presenceNote(c.inRuns) : ''}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </li>
  );
}

/** «PC Ufficio di Giovanni», ma «Portatile di Ada» resta così: il nome del computer dice già di chi è. */
export function computerName(device: string, user: string): string {
  return device.includes(user) ? device : `${device} di ${user}`;
}

function presenceNote(inRuns: boolean | null): string {
  if (inRuns === true) return ', vista nelle run';
  if (inRuns === false) return ', non negli agenti';
  return ', negli agenti non verificato';
}
