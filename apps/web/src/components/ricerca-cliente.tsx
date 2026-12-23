'use client';

import {
  type ClientResearch,
  type ClientResearchReview,
  companyHint,
  type DiscoveryCandidate,
  GHL_ACTIVE_LABEL,
  GHL_WORK_LABEL,
  type GhlWorkSection,
  isResearchActive,
  RESEARCH_HINT_MAX,
  type ResearchCompany,
  type ResearchFinding,
  type ResearchGhl,
  type ResearchScope,
  type ResearchWeb,
} from '@hq/core/browser';
import { Badge, Button, Field, Input, Panel, PanelHeader, Textarea } from '@hq/ui';
import {
  ArrowSquareOut,
  CaretRight,
  CheckCircle,
  MagnifyingGlass,
  PencilSimple,
  Warning,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { Id } from '@/data/types';
import { elapsedText, explainLinkError, queueWarning } from '@/lib/account-discovery';
import { dateShort, num, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import {
  confirmLabel,
  defaultPicks,
  explainResearchError,
  findingGroups,
  hasLocationToPick,
  peopleLine,
  plainUrl,
  RESEARCH_POLL_MS,
  RESEARCH_STEPS,
  type ResearchStage,
  researchPhaseText,
  researchStage,
  reviewOf,
  savedText,
  sourceLabel,
} from '@/lib/ricerca-cliente';

const CONNECTORS_URL = 'https://claude.ai/settings/connectors';

type Busy = 'start' | 'cancel' | 'confirm' | 'link' | null;

/** Un errore si legge accanto al bottone che si è premuto. */
export interface ResearchError {
  at: Exclude<Busy, null>;
  text: string;
}

export interface ResearchActions {
  start: (input?: { scope?: ResearchScope; hint?: string | null }) => void;
  cancel: () => void;
  confirm: (accepted: ClientResearchReview['accepted']) => void;
  link: (c: DiscoveryCandidate) => void;
}

/**
 * La ricerca attiva di un cliente (decisione 582): si legge, si segue finché è aperta e si conferma. Senza `enabled`
 * (chi non può gestire il cliente) non chiede niente.
 */
export function useClientResearch(
  workspaceId: Id | null,
  client: { id: Id; name: string },
  enabled: boolean,
  onChange?: () => void,
) {
  const ds = useDataSource();
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<ResearchError | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const q = useQuery(
    workspaceId,
    ['clients'],
    (d) => (enabled && workspaceId ? d.getClientResearch(workspaceId, client.id) : Promise.resolve(null)),
    [workspaceId, client.id, enabled],
  );
  const research = q.data ?? null;
  const active = research !== null && isResearchActive(research.phase);
  const refresh = q.refresh;
  // il tempo reale può mancare: finché cerca, si guarda ogni pochi secondi
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void refresh(), RESEARCH_POLL_MS);
    return () => clearInterval(t);
  }, [active, refresh]);
  // ciò che è arrivato (memoria, scheda) si rilegge quando la ricerca finisce
  const was = useRef(active);
  useEffect(() => {
    if (was.current && !active) onChange?.();
    was.current = active;
  }, [active, onChange]);

  async function act(
    kind: Exclude<Busy, null>,
    run: (ws: Id) => Promise<unknown>,
    explain = explainResearchError,
  ) {
    if (!workspaceId || busy) return;
    setBusy(kind);
    setError(null);
    if (kind !== 'confirm') setSaved(null);
    try {
      await run(workspaceId);
      await refresh();
    } catch (e) {
      setError({ at: kind, text: explain(e instanceof Error ? e.message : '') });
    } finally {
      setBusy(null);
    }
  }

  const actions: ResearchActions = {
    start: (input) => void act('start', (ws) => ds.startClientResearch(ws, client.id, input ?? {})),
    cancel: () => void act('cancel', (ws) => ds.cancelClientResearch(ws, client.id)),
    confirm: (accepted) =>
      void act('confirm', async (ws) => {
        if (!research) return;
        const r = await ds.confirmClientResearch(ws, client.id, { requestId: research.requestId, accepted });
        setSaved(savedText(r.saved, client.name));
        onChange?.();
      }),
    // collegata la Location, la lettura del lavoro fatto parte da sola
    link: (c) =>
      void act(
        'link',
        (ws) =>
          ds.linkClientAccount(ws, client.id, {
            service: 'ghl',
            kind: 'location',
            externalId: c.externalId,
            label: c.name,
          }),
        explainLinkError,
      ),
  };
  return { research, active, ready: !q.loading && !q.error, busy, error, saved, actions };
}

function ErrorLine({ error }: { error: ResearchError | null | undefined }) {
  return error ? (
    <p role="alert" className="text-sm text-bad">
      {error.text}
    </p>
  ) : null;
}

/** Un indizio per trovare quella giusta: la città, la ragione sociale, il sito. */
function HintForm({ busy, onSearch }: { busy: boolean; onSearch: (hint: string) => void }) {
  const id = useId();
  const [hint, setHint] = useState('');
  return (
    <form
      className="flex flex-col gap-2 @xl:flex-row @xl:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        if (hint.trim()) onSearch(hint.trim());
      }}
    >
      <div className="min-w-0 flex-1">
        <Field label="Un indizio per trovare quella giusta" htmlFor={id}>
          {({ id: field, describedBy }) => (
            <Input
              id={field}
              value={hint}
              maxLength={RESEARCH_HINT_MAX}
              autoComplete="off"
              aria-describedby={describedBy}
              placeholder="La città, la ragione sociale o il sito"
              onChange={(e) => setHint(e.target.value)}
            />
          )}
        </Field>
      </div>
      <Button type="submit" disabled={busy || !hint.trim()} className="max-md:h-11">
        <MagnifyingGlass size={16} aria-hidden />
        {busy ? 'Avvio…' : 'Cerca di nuovo'}
      </Button>
    </form>
  );
}

function Progress({
  r,
  name,
  elapsedMs,
  busy,
  onCancel,
}: {
  r: ClientResearch;
  name: string;
  elapsedMs: number;
  busy: Busy;
  onCancel: () => void;
}) {
  const at = RESEARCH_STEPS.findIndex((s) => s.phase === r.phase);
  const warn = r.phase === 'in_coda' ? queueWarning('in_coda', elapsedMs) : null;
  const steps = r.scope === 'ghl' ? RESEARCH_STEPS.slice(0, 2) : RESEARCH_STEPS;
  return (
    <div className="flex flex-col gap-3" data-testid="ricerca-in-corso">
      <div role="status" aria-live="polite" className="flex items-start gap-3 text-sm">
        <WorkOrb size={20} state="searching" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{researchPhaseText(r.phase, name)}</p>
          <p className="text-xs text-text-dim">
            Ci vuole qualche minuto e puoi chiudere la pagina. Iniziata{' '}
            {elapsedMs < 5000 ? 'da pochi secondi' : elapsedText(elapsedMs)}.
          </p>
        </div>
      </div>
      <ol aria-label="Passi della ricerca" className="flex flex-col gap-1 text-xs @xl:flex-row @xl:gap-x-4">
        {steps.map((s, i) => (
          <li
            key={s.phase}
            aria-current={i === at ? 'step' : undefined}
            className={
              i === at
                ? `font-semibold ${r.phase === 'in_coda' ? 'text-text' : 'text-live'}`
                : i < at
                  ? 'text-ok'
                  : 'text-text-faint'
            }
          >
            {i < at ? '✓ ' : i === at ? '● ' : '○ '}
            {s.label}
          </li>
        ))}
      </ol>
      {warn ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-ctl border border-warn/50 bg-warn-surface p-2.5 text-xs"
        >
          <Warning size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />
          <span>
            {warn}{' '}
            <Link href="/collega-claude" className="font-semibold text-signal underline underline-offset-4">
              Apri «Collega Claude»
            </Link>
          </span>
        </p>
      ) : null}
      <div>
        <Button size="sm" className="max-md:h-11" disabled={busy !== null} onClick={onCancel}>
          {busy === 'cancel' ? 'Fermo…' : 'Ferma la ricerca'}
        </Button>
      </div>
    </div>
  );
}

/** Più aziende con lo stesso nome: si sceglie con un clic, e la ricerca riparte su quella. */
function Companies({
  companies,
  busy,
  onPick,
}: {
  companies: readonly ResearchCompany[];
  busy: boolean;
  onPick: (c: ResearchCompany) => void;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {companies.map((c) => (
        <li
          key={companyHint(c)}
          className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-ctl border border-line px-3 py-2.5 text-sm"
        >
          <span className="min-w-0">
            <span className="block font-medium [overflow-wrap:anywhere]">{c.name}</span>
            <span className="block text-xs text-text-dim [overflow-wrap:anywhere]">
              {c.place}
              {c.place && c.website ? ', ' : ''}
              {c.website ? (
                <a
                  href={c.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="underline underline-offset-4 hover:text-text"
                >
                  {plainUrl(c.website)}
                </a>
              ) : null}
            </span>
          </span>
          <Button
            size="sm"
            className="max-md:h-11"
            disabled={busy}
            aria-label={`È questa: ${companyHint(c)}`}
            onClick={() => onPick(c)}
          >
            È questa
          </Button>
        </li>
      ))}
    </ul>
  );
}

function FindingRow({
  f,
  label,
  first,
  checked,
  typed,
  onCheck,
  onEdit,
}: {
  f: ResearchFinding;
  label: string;
  first: boolean;
  checked: boolean;
  /** Il testo corretto, se si sta correggendo. */
  typed: string | undefined;
  onCheck: () => void;
  onEdit: (v: string) => void;
}) {
  const id = useId();
  const field = `${id}-testo`;
  const source = sourceLabel(f);
  const editing = typed !== undefined;
  const common = {
    id: field,
    value: typed ?? '',
    maxLength: 800,
    'aria-label': `${label}, testo corretto`,
    onChange: (e: { target: { value: string } }) => onEdit(e.target.value),
  };
  return (
    <li className={`flex items-start gap-1 ${first ? 'border-t border-line/60 first:border-t-0' : ''}`}>
      <label
        htmlFor={id}
        className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center max-md:h-11 max-md:w-11"
      >
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={onCheck}
          aria-label={`${label}: ${plainUrl(typed ?? f.value)}`}
        />
      </label>
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-x-4 py-2 text-sm leading-5 max-md:py-3 @xl:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,11rem)]">
        <span className={first ? 'text-[13px] leading-5 text-text-dim' : 'sr-only'}>{label}</span>
        <span className="min-w-0 @xl:col-start-2">
          {editing ? (
            f.value.length > 90 ? (
              <Textarea {...common} rows={3} />
            ) : (
              <Input {...common} autoComplete="off" />
            )
          ) : (
            <span className={`[overflow-wrap:anywhere] ${checked ? 'text-text' : 'text-text-faint'}`}>
              {plainUrl(f.value)}
            </span>
          )}
          {f.confidence === 'bassa' ? <Badge className="ml-2">da controllare</Badge> : null}
        </span>
        {/* la fonte accanto, non sotto: così undici dati stanno in una schermata */}
        <a
          href={f.source}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={`Apri la pagina dove l'ho letto: ${plainUrl(f.source)}`}
          className="inline-flex min-w-0 items-center gap-1 text-xs leading-5 text-text-faint underline-offset-4 hover:text-text hover:underline max-md:min-h-8 @xl:col-start-3 @xl:justify-end"
        >
          <span className="truncate">{source ?? 'apri il sito'}</span>
          <ArrowSquareOut size={11} className="shrink-0" aria-hidden />
        </a>
      </div>
      {editing ? null : (
        <button
          type="button"
          aria-label={`Correggi ${label.toLowerCase()}: ${plainUrl(f.value)}`}
          onClick={() => {
            onEdit(f.value);
            // il campo nasce adesso: chi l'ha chiesto ci scrive subito
            requestAnimationFrame(() => document.getElementById(field)?.focus());
          }}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-ctl text-text-faint hover:bg-surface-3/50 hover:text-text max-md:h-11 max-md:w-11"
        >
          <PencilSimple size={15} aria-hidden />
        </button>
      )}
    </li>
  );
}

/** «È giusto?»: tutto già scelto tranne ciò che è poco sicuro, un bottone solo per salvare. */
export function FindingsReview({
  web,
  locked,
  busy,
  error,
  onConfirm,
  onHint,
}: {
  web: ResearchWeb;
  /** Sta rileggendo GoHighLevel: si salva appena ha finito. */
  locked: boolean;
  busy: Busy;
  error?: ResearchError | null;
  onConfirm: ResearchActions['confirm'];
  onHint: (hint: string) => void;
}) {
  const [picks, setPicks] = useState<ReadonlySet<string>>(() => defaultPicks(web.findings));
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [wrong, setWrong] = useState(false);
  const accepted = reviewOf(web.findings, picks, edits);
  const edited = accepted.some((a) => a.value !== undefined);
  const toggle = (id: string) =>
    setPicks((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className="flex flex-col gap-3">
      <p className="max-w-[70ch] text-sm text-text-dim">
        Togli la spunta a ciò che è sbagliato, o correggilo: agli agenti arriva solo quello che confermi.
      </p>
      <ul aria-label="Dati trovati" className="-ml-2 flex flex-col">
        {findingGroups(web.findings).flatMap((g) =>
          g.items.map((f, i) => (
            <FindingRow
              key={f.id}
              f={f}
              label={g.label}
              first={i === 0}
              checked={picks.has(f.id)}
              typed={edits[f.id]}
              onCheck={() => toggle(f.id)}
              onEdit={(v) => {
                setEdits((cur) => ({ ...cur, [f.id]: v }));
                setPicks((cur) => new Set(cur).add(f.id));
              }}
            />
          )),
        )}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={busy !== null || locked}
          className="max-md:h-11 max-md:flex-1"
          onClick={() => onConfirm(accepted)}
        >
          {busy === 'confirm' ? <WorkOrb /> : null}
          {busy === 'confirm' ? 'Salvo…' : confirmLabel(accepted.length, web.findings.length, edited)}
        </Button>
        {wrong ? null : (
          <Button variant="ghost" className="max-md:h-11" onClick={() => setWrong(true)}>
            Non è questa azienda
          </Button>
        )}
        {locked ? (
          <span className="text-xs text-text-dim">Puoi salvare appena ho finito di leggere GoHighLevel.</span>
        ) : null}
      </div>
      <ErrorLine error={error} />
      {wrong ? <HintForm busy={busy !== null || locked} onSearch={onHint} /> : null}
    </div>
  );
}

function WorkRow({ s }: { s: GhlWorkSection }) {
  const [one, many] = GHL_WORK_LABEL[s.kind];
  const state = GHL_ACTIVE_LABEL[s.kind];
  const more = s.count - s.names.length;
  const head = (
    <>
      <span className="num min-w-6 shrink-0 font-display text-lg leading-none text-text">{num(s.count)}</span>
      <span className="min-w-0 flex-1 text-sm">
        {s.count === 1 ? one : many}
        {state && s.active !== null ? (
          <span className="text-text-dim">
            , {s.active} {s.active === 1 ? state[0] : state[1]}
          </span>
        ) : null}
      </span>
    </>
  );
  if (!s.names.length) return <li className="flex min-h-10 items-center gap-3 max-md:min-h-11">{head}</li>;
  return (
    <li>
      <details className="group/w">
        <summary className="flex min-h-10 cursor-pointer select-none list-none items-center gap-3 rounded-ctl hover:bg-surface-3/40 max-md:min-h-11 [&::-webkit-details-marker]:hidden">
          {head}
          <CaretRight
            size={12}
            weight="bold"
            aria-hidden
            className="mr-2 shrink-0 text-text-faint transition-transform duration-200 ease-out-quart group-open/w:rotate-90 motion-reduce:transition-none"
          />
        </summary>
        <ul className="mb-2 ml-9 flex flex-col gap-1 text-[13px] text-text-dim">
          {s.names.map((n) => (
            <li key={n} className="[overflow-wrap:anywhere]">
              {n}
            </li>
          ))}
          {more > 0 ? <li className="text-text-faint">e altri {num(more)}</li> : null}
        </ul>
      </details>
    </li>
  );
}

/** Cosa c'è già in GoHighLevel, o quale account è il suo. */
export function GhlWorkBlock({
  ghl,
  reading,
  busy,
  error,
  now,
  onRead,
  onLink,
}: {
  ghl: ResearchGhl;
  reading: boolean;
  busy: Busy;
  error?: ResearchError | null;
  now: Date;
  onRead: () => void;
  onLink: (c: DiscoveryCandidate) => void;
}) {
  const w = ghl.work;
  const full = w?.sections.filter((s) => s.count > 0) ?? [];
  const empty = w?.sections.filter((s) => s.count === 0) ?? [];
  const people = w ? peopleLine(w) : null;
  const connect = ghl.status === 'not_connected' || ghl.status === 'needs_auth';
  return (
    <section aria-label="Lavoro già fatto in GoHighLevel" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold">
          {ghl.locations.length && !w ? 'È uno di questi, in GoHighLevel?' : 'Già fatto in GoHighLevel'}
        </h3>
        {reading ? (
          <span role="status" className="flex items-center gap-2 text-xs text-live">
            <WorkOrb size={20} state="searching" />
            Leggo…
          </span>
        ) : ghl.locations.length && !w ? null : (
          <Button size="sm" variant="ghost" className="max-md:h-11" disabled={busy !== null} onClick={onRead}>
            {w ? 'Rileggi' : 'Riprova'}
          </Button>
        )}
      </div>
      {ghl.status !== 'ok' ? (
        <p role="alert" className="flex items-start gap-2 text-[13px] text-warn">
          <Warning size={15} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {ghl.message}{' '}
            {connect ? (
              <a
                href={CONNECTORS_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="font-semibold text-signal underline underline-offset-4"
              >
                Apri i connettori di claude.ai
              </a>
            ) : null}
          </span>
        </p>
      ) : null}
      {w ? (
        <>
          {full.length ? (
            <ul className="grid grid-cols-1 items-start gap-x-6 @2xl:grid-cols-2">
              {full.map((s) => (
                <WorkRow key={s.kind} s={s} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-dim">L&apos;account è vuoto: si parte da zero.</p>
          )}
          <p className="text-[13px] text-text-dim">
            {people ? `${people}. ` : ''}
            {full.length && empty.length
              ? `Ancora nessuno: ${empty.map((s) => GHL_WORK_LABEL[s.kind][1]).join(', ')}. `
              : ''}
            <span className="text-text-faint">
              Letto {relTime(w.readAt, now)}. Gli agenti lo sanno, così non rifanno ciò che c&apos;è.
            </span>
          </p>
        </>
      ) : ghl.locations.length ? (
        <ul className="flex flex-col gap-2">
          {ghl.locations.map((c) => (
            <li
              key={c.externalId}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-ctl border border-line px-3 py-2.5 text-sm"
            >
              <span className="min-w-0">
                <span className="block font-medium [overflow-wrap:anywhere]">{c.name}</span>
                <span className="block text-xs text-text-dim [overflow-wrap:anywhere]">{c.reason}</span>
              </span>
              <Button
                size="sm"
                className="max-md:h-11"
                disabled={busy !== null || reading}
                aria-label={`Sì, è questo: ${c.name}`}
                onClick={() => onLink(c)}
              >
                {busy === 'link' ? 'Collego…' : 'Sì, è questo'}
              </Button>
            </li>
          ))}
        </ul>
      ) : ghl.status === 'ok' ? (
        <p className="text-sm text-text-dim">{ghl.message}</p>
      ) : null}
      <ErrorLine error={error} />
    </section>
  );
}

const TITLE: Record<ResearchStage, (name: string) => string> = {
  mai: () => 'Ricerca sul cliente',
  riposo: () => 'Ricerca sul cliente',
  in_corso: (n) => `Sto cercando i dati di ${n}`,
  errore: () => 'La ricerca non è riuscita',
  scegli: (n) => `Quale di queste è ${n}?`,
  conferma: () => 'Ho trovato questi dati. Sono giusti?',
  niente: () => 'Sul web non ho trovato niente di sicuro',
};

/** Vista pura del pannello: niente dati e niente effetti, così si prova da sola. */
export function ClientResearchView({
  r,
  name,
  now,
  busy,
  error,
  saved,
  actions,
}: {
  r: ClientResearch | null;
  name: string;
  now: Date;
  busy: Busy;
  error: ResearchError | null;
  saved: string | null;
  actions: ResearchActions;
}) {
  const stage = researchStage(r);
  const reading = r !== null && isResearchActive(r.phase) && r.scope === 'ghl';
  const yours = stage === 'scegli' || stage === 'conferma' || (stage !== 'in_corso' && hasLocationToPick(r));
  const errorAt = (at: ResearchError['at']) => (error?.at === at ? error : null);
  const elapsedMs = r ? Math.max(0, now.getTime() - Date.parse(r.createdAt)) : 0;
  const searchWeb = (hint?: string) => actions.start(hint ? { hint } : {});
  let body: ReactNode = null;
  if (r && stage === 'in_corso')
    body = <Progress r={r} name={name} elapsedMs={elapsedMs} busy={busy} onCancel={actions.cancel} />;
  else if (r?.web && stage === 'conferma')
    body = (
      <FindingsReview
        // dati nuovi, scelte nuove; rileggere GoHighLevel invece non le tocca
        key={r.web.findings.map((f) => `${f.id}${f.value}`).join('|')}
        web={r.web}
        locked={reading}
        busy={busy}
        error={errorAt('confirm')}
        onConfirm={actions.confirm}
        onHint={searchWeb}
      />
    );
  else if (r?.web && stage === 'scegli')
    body = (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-text-dim">{r.web.message}</p>
        <Companies
          companies={r.web.companies}
          busy={busy !== null || reading}
          onPick={(c) => searchWeb(companyHint(c))}
        />
        <HintForm busy={busy !== null || reading} onSearch={searchWeb} />
      </div>
    );
  else if (r && (stage === 'errore' || stage === 'niente'))
    body = (
      <div className="flex flex-col gap-3">
        <p className={`text-sm ${stage === 'errore' ? 'text-warn' : 'text-text-dim'}`}>
          {r.error ?? r.web?.message}
        </p>
        {stage === 'errore' ? (
          <div>
            <Button className="max-md:h-11" disabled={busy !== null || reading} onClick={() => searchWeb()}>
              {busy === 'start' ? 'Avvio…' : 'Riprova'}
            </Button>
          </div>
        ) : (
          <HintForm busy={busy !== null || reading} onSearch={searchWeb} />
        )}
      </div>
    );
  else
    body = (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <p className="max-w-[60ch] text-sm text-text-dim">
          {r?.webReviewedAt
            ? `Dati dal web controllati il ${dateShort(r.webReviewedAt)}.`
            : r?.phase === 'annullato'
              ? 'Ricerca fermata.'
              : 'Cerco sul web sito, servizi, contatti e social, e guardo in GoHighLevel cosa c\u2019è già. Prima di salvare ti chiedo se è giusto.'}
        </p>
        <Button className="max-md:h-11" disabled={busy !== null || reading} onClick={() => searchWeb()}>
          <MagnifyingGlass size={16} aria-hidden />
          {busy === 'start' ? 'Avvio…' : r?.webReviewedAt ? 'Cerca di nuovo' : 'Cerca i suoi dati'}
        </Button>
      </div>
    );
  return (
    <Panel className={yours ? 'border-signal/40' : undefined}>
      <PanelHeader title={TITLE[stage](name)} />
      <div className="@container flex flex-col gap-4 p-4" data-ricerca={stage}>
        {saved ? (
          <p role="status" className="flex items-start gap-2 text-sm font-medium text-ok">
            <CheckCircle size={17} className="mt-0.5 shrink-0" aria-hidden /> {saved}
          </p>
        ) : null}
        <ErrorLine error={errorAt('start') ?? errorAt('cancel')} />
        {body}
        {r?.ghl && stage !== 'in_corso' ? (
          <div className="border-t border-line pt-4">
            <GhlWorkBlock
              ghl={r.ghl}
              reading={reading}
              busy={busy}
              error={errorAt('link')}
              now={now}
              onRead={() => actions.start({ scope: 'ghl' })}
              onLink={actions.link}
            />
          </div>
        ) : reading ? (
          <Progress r={r} name={name} elapsedMs={elapsedMs} busy={busy} onCancel={actions.cancel} />
        ) : null}
      </div>
    </Panel>
  );
}

export function ClientResearchPanel({
  name,
  state,
}: {
  name: string;
  state: ReturnType<typeof useClientResearch>;
}) {
  const slow = useNow();
  const [now, setNow] = useState(slow);
  useEffect(() => setNow(slow), [slow]);
  // «da 12 secondi» scorre solo mentre cerca
  useEffect(() => {
    if (!state.active) return;
    const t = setInterval(() => setNow((n) => new Date(n.getTime() + 1000)), 1000);
    return () => clearInterval(t);
  }, [state.active]);
  return (
    <ClientResearchView
      r={state.research}
      name={name}
      now={now}
      busy={state.busy}
      error={state.error}
      saved={state.saved}
      actions={state.actions}
    />
  );
}
