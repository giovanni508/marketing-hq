import type { SocialPostMedia } from '@hq/core/browser';
import { ArrowSquareOut, FilmStrip, Image as Picture } from '@phosphor-icons/react';
import { fileName } from '@/lib/social-mese';

/** I file di un'uscita, nell'ordine in cui escono: si aprono in Drive. */
export function SocialFiles({ files }: { files: readonly SocialPostMedia[] }) {
  return (
    <ul className="flex flex-col divide-y divide-line">
      {files.map((f) => {
        const Icon = f.tipo.startsWith('video/') ? FilmStrip : Picture;
        const inside = (
          <>
            <Icon size={20} className="shrink-0 text-text-dim" aria-hidden />
            <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{fileName(f.nome)}</span>
          </>
        );
        return (
          <li key={f.driveFileId}>
            {f.url ? (
              <a
                href={f.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Apri ${fileName(f.nome)} in Drive`}
                className="-mx-2 flex min-h-11 items-center gap-3 rounded-ctl px-2 py-2 transition-colors hover:bg-surface-3/40"
              >
                {inside}
                <ArrowSquareOut size={14} className="shrink-0 text-text-faint" aria-hidden />
              </a>
            ) : (
              <span className="flex min-h-11 items-center gap-3 py-2">{inside}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Un post come lo leggerà chi lo vede: dove e quando esce, il testo, i file. */
export function SocialPostPreview({
  kind,
  when,
  caption,
  files,
  accounts,
}: {
  /** «Reel su Facebook e Instagram». */
  kind: string;
  /** «martedì 5 gennaio alle 18:00». */
  when: string;
  caption: string;
  files: readonly SocialPostMedia[];
  /** Nomi degli account con cui esce. */
  accounts?: readonly string[];
}) {
  return (
    <section aria-label="Anteprima del post" className="flex flex-col gap-3">
      <p className="text-sm">
        <span className="font-semibold">{kind}</span>
        <span className="block text-text-dim">
          {when}
          {accounts?.length ? `, con ${[...new Set(accounts)].join(' e ')}` : ''}
        </span>
      </p>
      {caption ? (
        <p className="max-w-[68ch] whitespace-pre-wrap rounded-card border border-line bg-cave-deep/45 px-4 py-3.5 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
          {caption}
        </p>
      ) : (
        <p className="text-[13px] text-text-dim">Senza testo: nelle storie va dentro l’immagine.</p>
      )}
      {files.length > 0 ? <SocialFiles files={files} /> : null}
    </section>
  );
}
