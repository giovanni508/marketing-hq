import { Panel, PanelHeader, StatusLight } from '@hq/ui';
import { DRIVE_LOGIN_FOLDER, type DriveAgencyRow } from '@/lib/drive-agenzia';

const Code = ({ children }: { children: React.ReactNode }) => (
  <code className="rounded-sm bg-surface-3 px-1 py-0.5 font-mono text-xs text-text">{children}</code>
);

/** Per ogni mia agenzia: Drive collegato, da collegare (con il comando esatto) o non configurato dal Capo. */
export function DriveSection({ rows }: { rows: DriveAgencyRow[] }) {
  if (rows.length === 0) return null;
  return (
    <Panel>
      <PanelHeader title="Google Drive" aside="Uno per agenzia" />
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((r) => (
          <li key={r.workspaceId} className="flex flex-col gap-1.5 px-4 py-3" data-testid={`drive-${r.slug}`}>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
              <StatusLight light={r.light} size={10} />
              <span className="font-semibold">{r.name}</span>
              <span className="text-xs text-text-dim">{r.label}</span>
            </p>
            <p className="text-xs leading-relaxed text-text-dim">{r.detail}</p>
            {r.command ? (
              <>
                <p className="text-xs text-text-dim">
                  Da PowerShell, nella cartella <Code>{DRIVE_LOGIN_FOLDER}</Code>:
                </p>
                <code
                  data-testid={`drive-comando-${r.slug}`}
                  className="select-all rounded-ink border-2 border-ink bg-cave-deep px-3 py-2 font-mono text-xs [overflow-wrap:anywhere] text-text"
                >
                  {r.command}
                </code>
                <p className="text-xs text-text-dim">
                  Con il comando unico qui a sinistra te lo chiede da solo, alla fine.
                </p>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
