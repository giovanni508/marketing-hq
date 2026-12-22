'use client';

import { cn } from '@hq/ui';
import { Browser, FileText, Table } from '@phosphor-icons/react';
import { useState } from 'react';
import { HtmlPreview } from '@/components/html-preview';
import { Markdown } from '@/components/markdown';
import type { DraftFileView } from '@/data/types';
import { csvRows } from '@/lib/csv-rows';
import { fileTitle } from '@/lib/officina';
import { PayloadView } from './payload';

/** L'icona dice che cosa si apre: l'estensione nel nome non serve. */
const iconOf = (mime: string) => (mime === 'text/html' ? Browser : mime === 'text/csv' ? Table : FileText);

/** I file che la bozza consegna, aperti qui: la pagina come nel browser, i testi da leggere, le tabelle in tabella. */
export function DraftFiles({ files }: { files: readonly DraftFileView[] }) {
  const [picked, setPicked] = useState(0);
  const file = files[picked] ?? files[0];
  if (!file) return null;
  return (
    <section aria-label="File della consegna" className="flex min-w-0 flex-col gap-3">
      {files.length > 1 ? (
        <fieldset className="flex gap-1 overflow-x-auto [scrollbar-width:none]">
          <legend className="sr-only">Quale file guardare</legend>
          {files.map((f, i) => {
            const I = iconOf(f.mime);
            return (
              <button
                key={f.position}
                type="button"
                aria-pressed={f === file}
                title={fileTitle(f.name)}
                onClick={() => setPicked(i)}
                className="inline-flex h-9 min-w-40 items-center gap-1.5 rounded-ctl px-3 text-[13px] font-medium text-text-dim transition-colors hover:text-text aria-pressed:bg-surface-3 aria-pressed:text-text max-md:h-11"
              >
                <I size={15} aria-hidden className="shrink-0" />
                <span className="min-w-0 truncate">{fileTitle(f.name)}</span>
              </button>
            );
          })}
        </fieldset>
      ) : null}
      <OneFile key={file.position} file={file} named={files.length === 1} />
    </section>
  );
}

const SHEET = 'max-h-[min(66dvh,680px)] overflow-auto rounded-card border border-line bg-cave-deep/60';

function OneFile({ file, named }: { file: DraftFileView; named: boolean }) {
  const name = fileTitle(file.name);
  if (file.mime === 'text/html')
    return <HtmlPreview html={file.content} name={name} named={named} className="h-[min(66dvh,680px)]" />;
  if (file.mime === 'text/csv') {
    const [head, ...rows] = csvRows(file.content);
    return head ? (
      // biome-ignore lint/a11y/noNoninteractiveTabindex: una tabella che scorre deve poter ricevere il focus da tastiera
      <div className={SHEET} role="region" aria-label={name} tabIndex={0}>
        <table className="w-full min-w-max border-collapse text-left text-[13px]">
          <thead className="sticky top-0 bg-surface-2">
            <tr>
              {head.map((h, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: colonne senza id, ordine fisso
                <th key={i} scope="col" className="px-3.5 py-2.5 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: righe senza id, ordine fisso
              <tr key={i} className="border-t border-line align-top">
                {head.map((_, c) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: celle senza id, ordine fisso
                  <td key={c} className="max-w-[42ch] px-3.5 py-2 text-text-dim">
                    {r[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : null;
  }
  if (file.mime === 'application/json') {
    let data: unknown = null;
    try {
      data = JSON.parse(file.content);
    } catch {
      data = null;
    }
    if (data != null)
      return (
        <div className={cn(SHEET, 'px-4 py-3')}>
          <PayloadView payload={data} />
        </div>
      );
  }
  return (
    <div className={cn(SHEET, 'px-5 py-4')}>
      {file.mime === 'text/markdown' ? (
        <Markdown>{file.content}</Markdown>
      ) : (
        <p className="max-w-[72ch] whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">
          {file.content}
        </p>
      )}
    </div>
  );
}
