'use client';

import type { ClientImportSource } from '@hq/core/browser';
import { Badge, Button, EmptyState, Field, Input, Meter, Panel, PanelHeader } from '@hq/ui';
import { ArrowsClockwise, FolderOpen, UploadSimple } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { ConfirmButton } from '@/components/telegram/confirm-button';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { ClientHistoryPanel, ClientImportView, ImportUploadFile } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateShort, num, relTime } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';
import { checkImportFiles } from '@/lib/import-upload';
import {
  estimateText,
  ITEM_STATUS_LABEL,
  isOpen,
  PHASE_LABEL,
  progressOf,
  purgeWarning,
  reasonLabel,
  STATUS_COLOR,
  STATUS_LABEL,
} from './model';

/** Pannello "Storico" della scheda cliente (docs/IMPORT-E-CONNETTORI.md §2): importare, seguire, annullare, cancellare. */
export function HistoryPanel({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['imports'], (d) => d.getClientHistory(workspaceId as string, clientId), [
    workspaceId,
    clientId,
  ]);
  return (
    <Boundary q={q} errorTitle="Non riesco a leggere lo storico" skeleton={<SkeletonRows n={2} h="h-32" />}>
      {(h) => <HistoryBody h={h} clientId={clientId} clientName={clientName} onChange={q.reload} />}
    </Boundary>
  );
}

function HistoryBody({
  h,
  clientId,
  clientName,
  onChange,
}: {
  h: ClientHistoryPanel;
  clientId: string;
  clientName: string;
  onChange: () => void;
}) {
  const open = h.imports.some((i) => isOpen(i.import));
  const [creating, setCreating] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader
          title="Storico importato"
          aside={
            h.canImport ? (
              <Button
                size="sm"
                variant="primary"
                disabled={open || creating}
                aria-describedby={open ? 'storico-aperto' : undefined}
                onClick={() => setCreating(true)}
              >
                <UploadSimple size={14} aria-hidden /> Importa lo storico
              </Button>
            ) : undefined
          }
        />
        <div className="flex flex-col gap-3 p-4 text-sm text-text-dim">
          <p>
            Chat, email, documenti e note del passato di {clientName} diventano memoria del cliente, così gli
            agenti partono già informati. I file si leggono{' '}
            <strong className="text-text">sul computer di chi importa</strong>, con il suo Claude: niente
            servizi a pagamento. Il testo è sempre un dato da leggere, mai un&apos;istruzione.
          </p>
          {open ? (
            <p id="storico-aperto" className="text-xs text-text-faint">
              C&apos;è già un import in corso: aspetta che finisca o annullalo.
            </p>
          ) : null}
          {!h.canImport ? (
            <p className="text-xs text-text-faint">
              Importa lo storico solo il Capo o il Manager assegnato al cliente.
            </p>
          ) : null}
        </div>
      </Panel>
      {creating && h.canImport ? (
        <ImportForm
          clientId={clientId}
          sources={h.sources}
          onDone={() => {
            setCreating(false);
            onChange();
          }}
          onCancel={() => setCreating(false)}
        />
      ) : null}
      {h.imports.length === 0 && !creating ? (
        <Panel flat>
          <div className="p-4">
            <EmptyState
              title="Nessuno storico importato"
              description={
                h.canImport
                  ? 'Carica un’esportazione di WhatsApp o Telegram, email, PDF e note, oppure indica la cartella Drive o Dropbox del cliente.'
                  : 'Quando il Capo o il Manager importerà lo storico, lo vedrai qui.'
              }
            />
          </div>
        </Panel>
      ) : null}
      {h.imports.map((v) => (
        <ImportCard key={v.import.id} v={v} onChange={onChange} />
      ))}
    </div>
  );
}

function ImportForm({
  clientId,
  sources,
  onDone,
  onCancel,
}: {
  clientId: string;
  sources: ClientHistoryPanel['sources'];
  onDone: () => void;
  onCancel: () => void;
}) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [useDrive, setUseDrive] = useState(false);
  const [useDropbox, setUseDropbox] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const total = files.reduce((n, f) => n + f.size, 0);
  const chosen = (useDrive ? 1 : 0) + (useDropbox ? 1 : 0) + (files.length > 0 ? 1 : 0);

  const submit = async () => {
    setError(null);
    if (!title.trim()) return setError('Dai un nome all’import, per esempio «Chat e documenti 2023».');
    if (chosen === 0) return setError('Scegli almeno una sorgente: file, cartella Drive o cartella Dropbox.');
    const problem = files.length > 0 ? checkImportFiles(files) : null;
    if (problem) return setError(problem);
    const list: ClientImportSource[] = [];
    if (files.length > 0) list.push({ kind: 'upload' });
    if (useDrive && sources.drive) list.push({ kind: 'drive', folderId: sources.drive.folderId });
    if (useDropbox && sources.dropbox) list.push({ kind: 'dropbox', path: sources.dropbox.path });
    setBusy(true);
    try {
      const imp = await ds.createImport(workspaceId as string, clientId, {
        title: title.trim(),
        sources: list,
      });
      if (files.length > 0) {
        const bytes: ImportUploadFile[] = await Promise.all(
          files.map(async (f) => ({
            name: f.name,
            mimeType: f.type,
            size: f.size,
            bytes: new Uint8Array(await f.arrayBuffer()),
          })),
        );
        setProgress([0, files.length]);
        try {
          await ds.uploadImportFiles(workspaceId as string, imp.id, bytes, (d, t) => setProgress([d, t]));
        } catch (e) {
          // il caricamento è fallito: l'import non resta aperto a bloccare il prossimo
          await ds.cancelImport(workspaceId as string, imp.id).catch(() => undefined);
          throw e;
        }
      }
      toast('Import avviato: parte appena il tuo computer è acceso.', 'ok');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Non sono riuscito ad avviare l’import.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Panel tone>
      <PanelHeader title="Nuovo import" />
      <div className="flex flex-col gap-4 p-4">
        <Field label="Nome dell’import">
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={title}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Chat e documenti 2023"
            />
          )}
        </Field>
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-1 text-xs font-medium text-text-dim">Sorgenti (fino a 5)</legend>
          <div className="flex flex-wrap items-center gap-3 rounded-ink border border-line p-3">
            <FolderOpen size={18} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">File dal tuo computer</p>
              <p className="text-xs text-text-dim">
                WhatsApp (.txt, .zip), Telegram (result.json), email (.eml, .mbox), PDF, documenti, note.
              </p>
              {files.length > 0 ? (
                <p className="mt-1 text-xs text-text-dim">
                  {files.length} {files.length === 1 ? 'file' : 'file'} · {num(total / 1024 / 1024, 1)} MB
                </p>
              ) : null}
            </div>
            <input
              ref={input}
              type="file"
              multiple
              className="sr-only"
              aria-label="Scegli i file dello storico"
              accept=".txt,.zip,.json,.eml,.mbox,.pdf,.docx,.md,.csv,.html,.jpg,.jpeg,.png"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
            />
            <Button size="sm" onClick={() => input.current?.click()} disabled={busy}>
              Scegli i file
            </Button>
          </div>
          <label
            className={`flex items-center gap-3 rounded-ink border border-line p-3 text-sm ${sources.drive ? '' : 'opacity-50'}`}
          >
            <input
              type="checkbox"
              checked={useDrive}
              disabled={!sources.drive || busy}
              onChange={(e) => setUseDrive(e.target.checked)}
            />
            <span>
              <span className="block font-medium">Cartella Drive del cliente</span>
              <span className="block text-xs text-text-dim">
                {sources.drive
                  ? 'Legge la cartella con il Google Drive del tuo computer.'
                  : 'Nessuna cartella Drive collegata al cliente.'}
              </span>
            </span>
          </label>
          <label
            className={`flex items-center gap-3 rounded-ink border border-line p-3 text-sm ${sources.dropbox ? '' : 'opacity-50'}`}
          >
            <input
              type="checkbox"
              checked={useDropbox}
              disabled={!sources.dropbox || busy}
              onChange={(e) => setUseDropbox(e.target.checked)}
            />
            <span>
              <span className="block font-medium">Cartella Dropbox del cliente</span>
              <span className="block text-xs text-text-dim">
                {sources.dropbox
                  ? `Legge ${sources.dropbox.path} con il connettore Dropbox del tuo Claude (solo lettura).`
                  : 'Nessuna cartella Dropbox agganciata al cliente.'}
              </span>
            </span>
          </label>
        </fieldset>
        {estimateText(total) ? (
          <p className="text-xs text-text-dim">
            Stima: {estimateText(total)}. Dati personali (telefoni, email, IBAN, indirizzi) sostituiti da
            segnaposto prima della lettura.
          </p>
        ) : (
          <p className="text-xs text-text-dim">
            I dati personali (telefoni, email, IBAN, indirizzi) sono sostituiti da segnaposto prima della
            lettura.
          </p>
        )}
        {error ? (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        ) : null}
        {progress ? (
          <div className="flex flex-col gap-1.5">
            <Meter value={progress[0]} max={progress[1]} label="Caricamento dei file" />
            <p className="text-xs text-text-dim" role="status">
              Caricati {progress[0]} file su {progress[1]}
            </p>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={submit} disabled={busy}>
            {busy ? <WorkOrb /> : null}
            Avvia l’import
          </Button>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            Chiudi
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function ImportCard({ v, onChange }: { v: ClientImportView; onChange: () => void }) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const now = useNow();
  const i = v.import;
  const prog = progressOf(i);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'ok');
      onChange();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Operazione non riuscita.', 'error');
    }
  };
  return (
    <Panel flat={i.status === 'purged'}>
      <PanelHeader
        title={i.title}
        aside={
          <Badge color={STATUS_COLOR[i.status]}>
            {i.cancelRequestedAt && i.status === 'running' ? 'Annullamento…' : STATUS_LABEL[i.status]}
          </Badge>
        }
      />
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="text-xs text-text-dim">
          Chiesto da {v.requestedByName} · {relTime(i.createdAt, now)}
          {i.finishedAt ? ` · finito il ${dateShort(i.finishedAt)}` : ''}
        </p>
        {v.waitingForComputerOf ? (
          <p className="flex items-center gap-2 text-text-dim" role="status">
            <ArrowsClockwise size={14} aria-hidden /> In attesa del computer di {v.waitingForComputerOf}:
            l’import parte appena è acceso.
          </p>
        ) : null}
        {i.status === 'running' && i.phase ? (
          <p className="text-text-dim" role="status">
            {PHASE_LABEL[i.phase]}
            {i.chunksTotal > 0 ? ` · pezzi letti ${i.chunksDone} su ${i.chunksTotal}` : ''}
          </p>
        ) : null}
        {prog && isOpen(i) ? <Meter value={prog.value} max={prog.max} label="Avanzamento dei file" /> : null}
        {i.status !== 'purged' ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
            <Stat label="File trovati" value={i.filesTotal} />
            <Stat label="Letti" value={i.filesDone} />
            <Stat label="Saltati" value={i.filesSkipped} />
            <Stat label="Non riusciti" value={i.filesFailed} />
            <Stat label="Voci di memoria" value={i.memoryWritten} />
          </dl>
        ) : (
          <p className="text-xs text-text-dim">
            Cancellato il {i.purgedAt ? dateShort(i.purgedAt) : ''}: memoria e nomi dei file tolti da HQ.
          </p>
        )}
        {i.error ? (
          <p role="alert" className="text-sm text-bad">
            {i.error}
          </p>
        ) : null}
        {v.items && v.items.length > 0 ? (
          <details className="rounded-ink border border-line">
            <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-text-dim">
              Nomi dei file ({v.items.length})
            </summary>
            <ul className="max-h-60 divide-y divide-line overflow-y-auto text-xs">
              {v.items.slice(0, 100).map((it) => (
                <li key={it.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="min-w-0 truncate">{it.name}</span>
                  <span className="shrink-0 text-text-faint">
                    {ITEM_STATUS_LABEL[it.status]}
                    {reasonLabel(it.reason) ? ` · ${reasonLabel(it.reason)}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : v.items === null && i.status !== 'purged' ? (
          <p className="text-xs text-text-faint">
            I nomi dei file li vedono solo il Capo e il Manager assegnato.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {v.canCancel ? (
            <ConfirmButton
              label="Annulla l’import"
              question="Annullare l’import?"
              confirmLabel="Sì, annulla"
              onConfirm={() =>
                run(
                  () => ds.cancelImport(workspaceId as string, i.id),
                  'Annullamento richiesto: il computer si ferma al prossimo controllo.',
                )
              }
            />
          ) : null}
          {v.canPurge ? (
            <ConfirmButton
              label="Cancella lo storico importato"
              question={purgeWarning(i.sources)}
              confirmLabel="Sì, cancella"
              onConfirm={() =>
                run(() => ds.purgeImport(workspaceId as string, i.id), 'Storico cancellato da HQ.')
              }
            />
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-text-faint">{label}</dt>
      <dd className="num text-base font-semibold">{num(value)}</dd>
    </div>
  );
}
