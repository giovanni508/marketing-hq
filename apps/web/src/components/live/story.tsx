'use client';

import type { AgentCatalogEntry } from '@hq/core/browser';
import { Balloon, cn } from '@hq/ui';
import {
  Archive,
  Browser,
  CheckCircle,
  Database,
  FileText,
  GlobeSimple,
  type Icon,
  PuzzlePiece,
  Warning,
  Wrench,
  XCircle,
} from '@phosphor-icons/react';
import { timeOnly } from '@/lib/fmt';
import type { StepIcon, StoryItem } from './logic';

const ICONS: Record<StepIcon, Icon> = {
  web: GlobeSimple,
  browser: Browser,
  memoria: Archive,
  file: FileText,
  dati: Database,
  skill: PuzzlePiece,
  altro: Wrench,
};

/** Il racconto di un lavoro, dall'alto in basso: fasi, ciò che l'agente dice, passi, giudizio del revisore. */
export function Story({ items, agent }: { items: StoryItem[]; agent: AgentCatalogEntry }) {
  return items.map((it) => (
    <li key={it.id} className={cn('flex gap-3', it.kind === 'fase' && 'mt-2 first:mt-0')}>
      <time
        dateTime={it.at}
        className="num w-[3.4rem] shrink-0 pt-[3px] text-right text-[11px] text-text-faint max-sm:hidden"
      >
        {timeOnly(it.at)}
      </time>
      <div className="min-w-0 flex-1">
        <Item it={it} agent={agent} />
      </div>
    </li>
  ));
}

function Item({ it, agent }: { it: StoryItem; agent: AgentCatalogEntry }) {
  switch (it.kind) {
    case 'fase':
      return <h3 className="text-[15px] font-semibold text-text">{it.text}</h3>;
    case 'detto':
      return (
        <Balloon accent={agent.color} className="text-sm" tail={false}>
          {it.text ? <span className="whitespace-pre-line [overflow-wrap:anywhere]">{it.text}</span> : null}
          {it.block ? (
            <>
              {it.text ? null : <span>Ho finito: la consegna è pronta.</span>}
              <Technical label="Consegna grezza">{it.block}</Technical>
            </>
          ) : null}
        </Balloon>
      );
    case 'passo': {
      const I = ICONS[it.icon];
      return (
        <p className="flex items-center gap-2 text-sm text-text-dim">
          <I size={16} aria-hidden className="shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {it.text}
            {it.times > 1 ? <span className="num text-text-faint">, {it.times} volte</span> : null}
          </span>
        </p>
      );
    }
    case 'voto':
      return (
        <div
          className={cn(
            'rounded-card border px-3.5 py-3 text-sm',
            it.passed ? 'border-ok/35 bg-ok-surface/60' : 'border-warn/40 bg-warn-surface/60',
          )}
        >
          <p className="flex items-start gap-2">
            {it.passed ? (
              <CheckCircle size={18} weight="fill" aria-hidden className="mt-px shrink-0 text-ok" />
            ) : (
              <Warning size={18} weight="fill" aria-hidden className="mt-px shrink-0 text-warn" />
            )}
            <span className="min-w-0">
              <span className="font-semibold">
                {it.passed ? 'Il revisore approva. ' : 'Il revisore rimanda. '}
              </span>
              {it.text}
            </span>
          </p>
          {it.issues.length ? (
            <ul className="mt-2 list-disc space-y-1 pl-10 text-[13px] text-text-dim">
              {it.issues.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ) : null}
          {it.scores.length ? (
            <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 pl-[26px] text-[13px] text-text-dim">
              {it.scores.map((s) => (
                <div key={s.label} className="flex items-baseline gap-1.5">
                  <dt>{s.label}</dt>
                  <dd className="num font-semibold text-text">{s.value.toFixed(1).replace('.', ',')}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      );
    case 'nota':
      return (
        <div
          className={cn(
            'text-sm',
            it.tone === 'errore'
              ? 'text-bad-text'
              : it.tone === 'avviso'
                ? 'text-warn-text'
                : 'text-text-dim',
          )}
        >
          <p className="flex items-start gap-2 [overflow-wrap:anywhere]">
            {it.tone === 'errore' ? (
              <XCircle size={16} weight="fill" aria-hidden className="mt-0.5 shrink-0" />
            ) : it.tone === 'avviso' ? (
              <Warning size={16} weight="fill" aria-hidden className="mt-0.5 shrink-0" />
            ) : null}
            <span className="min-w-0">{it.text}</span>
          </p>
          {it.note ? <p className="mt-0.5 pl-6 text-xs opacity-90">{it.note}</p> : null}
          {it.link ? (
            <a
              href={it.link.href}
              target="_blank"
              rel="noreferrer noopener"
              className="mt-0.5 inline-block text-[13px] font-medium text-text underline underline-offset-4"
            >
              {it.link.label}
            </a>
          ) : null}
        </div>
      );
  }
}

export function Technical({ label, children }: { label: string; children: string }) {
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer select-none font-medium text-text-dim max-md:inline-flex max-md:min-h-11 max-md:items-center">
        {label}
      </summary>
      <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-ctl border border-line bg-cave-deep/70 p-2.5 font-mono text-[11px] text-text-dim">
        {children}
      </pre>
    </details>
  );
}
