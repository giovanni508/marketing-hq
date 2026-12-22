'use client';

import { buttonClass, Panel, PanelHeader, StatusLight } from '@hq/ui';
import Link from 'next/link';
import { useArrival } from '@/components/use-arrival';
import { DRIVE_LOGIN_FOLDER, type DriveAgencyRow } from '@/lib/drive-agenzia';

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded-sm bg-surface-3 px-1 py-0.5 font-mono text-xs text-text">{children}</code>
);

/** Per ogni mia agenzia: Drive collegato, da collegare (con il comando esatto) o non configurato dal Capo. */
export function DriveSection({
  rows,
  currentId = null,
}: {
  rows: DriveAgencyRow[];
  /** L'agenzia aperta adesso: la pagina Team mostra solo quella. */
  currentId?: string | null;
}) {
  const shown = rows.length > 0;
  // da Connessioni si arriva qui con #google-drive
  const box = useArrival('google-drive', shown);
  if (!shown) return null;
  return (
    <Panel ref={box} id="google-drive" tabIndex={-1} className="scroll-mt-4 outline-none">
      <PanelHeader title="Google Drive" aside="Uno per agenzia" />
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((r) => (
          <li key={r.workspaceId} className="flex flex-col gap-1.5 px-4 py-3" data-testid={`drive-${r.slug}`}>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
              <StatusLight light={r.light} size={10} />
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{r.name}</span>
              <span className="text-xs text-text-dim">{r.label}</span>
            </p>
            <p className="text-xs leading-relaxed text-text-dim">
              {r.detail}
              {r.yours && r.workspaceId !== currentId
                ? ' Prima passa a questa agenzia, in alto a sinistra.'
                : ''}
            </p>
            {r.yours && r.workspaceId === currentId ? (
              <Link
                href="/team#google-drive"
                className={buttonClass('secondary', 'sm', 'self-start max-md:h-11')}
              >
                Configura Google Drive
              </Link>
            ) : null}
            {r.command ? (
              <>
                <p className="text-xs text-text-dim">
                  Da PowerShell, nella cartella <Code>{DRIVE_LOGIN_FOLDER}</Code>:
                </p>
                <code
                  data-testid={`drive-comando-${r.slug}`}
                  className="select-all rounded-ctl border border-line bg-cave-deep px-3 py-2 font-mono text-xs [overflow-wrap:anywhere] text-text"
                >
                  {r.command}
                </code>
                <p className="text-xs text-text-dim">
                  Con il comando unico di questa pagina te lo chiede da solo, alla fine.
                </p>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
