'use client';

import type { Draft } from '@hq/core/browser';
import { GoogleDriveLogo, Warning } from '@phosphor-icons/react';
import { type DriveFileLink, draftDriveState, runDriveState } from '@/lib/drive-trace';
import { dateTime } from '@/lib/fmt';

function Links({ links }: { links: DriveFileLink[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {links.map((l) => (
        <li key={l.url} className="min-w-0">
          <a
            href={l.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-8 max-w-full items-center gap-1.5 break-all font-semibold text-signal underline underline-offset-4"
          >
            <GoogleDriveLogo size={14} aria-hidden className="shrink-0" />
            {l.name}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Missing({ message, detail }: { message: string; detail?: string }) {
  return (
    <p
      role="alert"
      className="flex gap-2 rounded-ctl border border-bad/60 bg-bad/10 p-2.5 text-sm font-medium text-bad"
    >
      <Warning size={16} weight="fill" aria-hidden className="mt-0.5 shrink-0" />
      <span>
        {message}
        {detail ? <span className="mt-0.5 block text-xs font-normal opacity-90">{detail}</span> : null}
      </span>
    </p>
  );
}

/** Drive di una bozza in Approvazioni: scheda, file ed esito, oppure l'avviso rosso (decisioni 447-452). */
export function DraftDriveSection({ draft, deciderName }: { draft: Draft; deciderName: string | null }) {
  const s = draftDriveState(draft);
  return (
    <section aria-label="Su Drive" className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-text-dim">Su Drive</h3>
      {s.missing ? <Missing message={s.missing} /> : <Links links={s.links} />}
      {s.outcome === 'waiting' ? (
        <p className="text-xs text-warn">
          Esito non ancora su Drive: lo scrive il computer HQ di {deciderName ?? 'chi ha deciso'} appena è
          acceso (dopo un&rsquo;ora, anche quello del Capo).
        </p>
      ) : s.outcome === 'saved' && draft.outcomeFileAt ? (
        <p className="text-xs text-text-dim">Esito salvato su Drive il {dateTime(draft.outcomeFileAt)}.</p>
      ) : null}
    </section>
  );
}

/** Drive di una run finita in Live: file salvati e, se qualcosa è rimasto solo in HQ, l'avviso rosso. */
export function RunDriveBox({ output, hasClient }: { output: unknown; hasClient: boolean }) {
  const s = runDriveState(output, hasClient);
  if (!s || (s.links.length === 0 && !s.missing)) return null;
  return (
    <div
      data-testid="run-drive"
      className="flex flex-col gap-2 rounded-ctl border border-line bg-surface-2 p-3"
    >
      <p className="text-xs font-semibold text-text-dim">Su Drive</p>
      {s.missing ? (
        <Missing message={s.missing.message} detail={`Rimasti solo in HQ: ${s.missing.titles.join(', ')}.`} />
      ) : null}
      {s.links.length > 0 ? <Links links={s.links} /> : null}
    </div>
  );
}
