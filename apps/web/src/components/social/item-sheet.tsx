'use client';

import {
  type ClientAccount,
  type SocialMonth,
  type SocialMonthItem,
  type SocialPostMedia,
  socialDateText,
} from '@hq/core/browser';
import { Badge, Button, buttonClass, Field, Input, Sheet, Skeleton } from '@hq/ui';
import { ArrowSquareOut, Copy } from '@phosphor-icons/react';
import Link from 'next/link';
import { type FormEvent, useEffect, useState } from 'react';
import { useToast } from '@/components/toast';
import type { SocialPostChange } from '@/data/types';
import {
  accountNames,
  askableOut,
  canChange,
  fileName,
  filesOf,
  instantOf,
  itemKind,
  localParts,
  stateText,
  suits,
  TONE_COLOR,
} from '@/lib/social-mese';
import { SocialPostPreview } from './post-preview';

type Can = Parameters<typeof canChange>[2];

/** Foto e video tra cui scegliere: uno solo, o più d'uno per un carosello, nell'ordine in cui si toccano. */
export function FileChoice({
  item,
  files,
  picked,
  onPick,
}: {
  item: SocialMonthItem;
  files: readonly SocialPostMedia[];
  picked: readonly string[];
  onPick: (ids: string[]) => void;
}) {
  const fit = files.filter((f) => suits(item, f));
  const { max } = filesOf(item);
  if (fit.length === 0)
    return (
      <p className="text-sm text-text-dim">
        {item.format === 'reel'
          ? 'Nella cartella del cliente non c’è nessun video MP4.'
          : 'Nella cartella del cliente non ci sono foto JPG o PNG.'}{' '}
        Caricalo su Drive: qui compare entro un’ora.
      </p>
    );
  const toggle = (id: string) => {
    if (max === 1) return onPick([id]);
    if (picked.includes(id)) return onPick(picked.filter((x) => x !== id));
    if (picked.length < max) onPick([...picked, id]);
  };
  return (
    <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
      {fit.map((f) => {
        const at = picked.indexOf(f.driveFileId);
        return (
          <li key={f.driveFileId} className="flex items-center gap-1">
            <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-ctl px-2 text-sm transition-colors hover:bg-surface-3/40">
              <input
                type={max === 1 ? 'radio' : 'checkbox'}
                name="file-uscita"
                checked={at >= 0}
                onChange={() => toggle(f.driveFileId)}
              />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fileName(f.nome)}</span>
              {max > 1 && at >= 0 ? <span className="num text-xs text-text-dim">{at + 1}</span> : null}
            </label>
            {f.url ? (
              <a
                href={f.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Guarda ${fileName(f.nome)} in Drive`}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-ctl text-text-faint hover:text-text"
              >
                <ArrowSquareOut size={16} aria-hidden />
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ChangeForm({
  item,
  busy,
  onSave,
  loadFiles,
}: {
  item: SocialMonthItem;
  busy: boolean;
  onSave: (c: SocialPostChange) => void;
  loadFiles: () => Promise<SocialPostMedia[]>;
}) {
  const start = localParts(item.at);
  // passata, o non uscito quel giorno
  const late = item.state === 'late' || item.state === 'not_published';
  const needsFile = item.files.length === 0;
  // una data già passata non si propone: la sceglie la persona
  const [day, setDay] = useState(late ? '' : start.day);
  const [time, setTime] = useState(start.time);
  const [choosing, setChoosing] = useState(needsFile);
  const [files, setFiles] = useState<SocialPostMedia[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const { min } = filesOf(item);

  // biome-ignore lint/correctness/useExhaustiveDependencies: i file si leggono una volta, quando si aprono
  useEffect(() => {
    if (!choosing || files) return;
    let on = true;
    setFailed(false);
    loadFiles().then(
      (list) => on && setFiles(list),
      () => on && setFailed(true),
    );
    return () => {
      on = false;
    };
  }, [choosing]);

  const at = instantOf(day, time);
  const moved = at !== null && at !== new Date(item.at).toISOString();
  const enough = picked.length >= min;
  const ready = at !== null && (needsFile ? enough : moved || enough) && (picked.length === 0 || enough);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (ready && at) onSave({ ...(moved ? { at } : {}), ...(enough ? { fileIds: picked } : {}) });
  };
  return (
    <form onSubmit={save} className="flex flex-col gap-4 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">
        {late ? 'Scegli una data nuova' : needsFile ? 'Usa un file tuo' : 'Cambia data o file'}
      </h3>
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
        <Field label="Giorno">
          {({ id }) => (
            <Input
              id={id}
              type="date"
              required
              value={day}
              min={localParts(new Date().toISOString()).day}
              onChange={(e) => setDay(e.target.value)}
              className="[color-scheme:dark] max-md:h-11 max-md:text-base"
            />
          )}
        </Field>
        <Field label="Ora">
          {({ id }) => (
            <Input
              id={id}
              type="time"
              required
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="[color-scheme:dark] max-md:h-11 max-md:text-base"
            />
          )}
        </Field>
      </div>
      {choosing ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-xs font-medium text-text-dim">
            {min > 1
              ? 'Immagini del carosello, nell’ordine in cui le tocchi'
              : 'File dalla cartella del cliente'}
          </legend>
          {files ? (
            <FileChoice item={item} files={files} picked={picked} onPick={setPicked} />
          ) : failed ? (
            <p role="alert" className="text-sm text-bad">
              Non riesco a leggere i file del cliente. Chiudi e riapri per riprovare.
            </p>
          ) : (
            <div role="status" aria-label="Leggo i file del cliente" className="flex flex-col gap-2">
              <Skeleton className="h-11" />
              <Skeleton className="h-11" />
            </div>
          )}
        </fieldset>
      ) : (
        <Button className="self-start max-md:h-11" onClick={() => setChoosing(true)}>
          Usa un altro file
        </Button>
      )}
      <div className="flex flex-col gap-2">
        <Button
          type="submit"
          variant={late || needsFile ? 'primary' : 'secondary'}
          className="self-start max-md:h-11 max-md:w-full"
          busy={busy}
          disabled={!ready}
        >
          Salva
        </Button>
        <p className="text-[13px] text-text-dim">Il post si rifà così, e torna da approvare.</p>
      </div>
    </form>
  );
}

/** Un'uscita del mese: cosa esce, a che punto è, cosa si può ancora cambiare. */
export function ItemDetail({
  item,
  month,
  can,
  accounts = [],
  busy,
  onApprove,
  onChange,
  onConfirm,
  loadFiles,
}: {
  item: SocialMonthItem;
  month: SocialMonth;
  can: Can;
  /** Gli account collegati al cliente. */
  accounts?: readonly ClientAccount[];
  busy: 'approve' | 'change' | 'confirm' | null;
  onApprove: (draftIds: string[]) => void;
  onChange: (c: SocialPostChange) => void;
  /** Con la data già passata: `out` = è uscito. */
  onConfirm: (draftIds: string[], out: boolean) => void;
  loadFiles: () => Promise<SocialPostMedia[]>;
}) {
  const toast = useToast();
  const s = stateText(item.state);
  const pending = item.posts.filter((p) => p.state === 'post_ok');
  const ask = askableOut(item, can);
  const missing = item.state === 'not_published';
  const hand = item.posts.some((p) => p.state === 'by_hand');
  const open = item.posts.find((p) => p.state === item.state)?.draftId ?? item.mediaDraftId;
  const link = item.posts.find((p) => p.url)?.url ?? null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.caption);
      toast('Testo copiato.', 'ok');
    } catch {
      toast('Non riesco a copiare: seleziona il testo e copialo.', 'error');
    }
  };
  const confirm =
    ask.length > 0 ? (
      <div className="flex flex-col gap-3 border-t border-line pt-4">
        <div>
          <h3 className="text-sm font-semibold">
            {missing ? 'Lo hai sistemato tu?' : item.state === 'due' ? 'Lo hai già visto?' : 'È uscito?'}
          </h3>
          <p className="mt-1 max-w-[62ch] text-[13px] text-text-dim">
            {missing
              ? 'Se nel frattempo lo hai pubblicato a mano o da GoHighLevel, segnalo: non serve una data nuova.'
              : item.state === 'due'
                ? 'HQ lo controlla da solo entro qualche ora. Se lo sai già, segnalo tu.'
                : 'HQ non ha potuto controllare: guarda sulla pagina del cliente e segnalo qui.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={item.state === 'unchecked' ? 'primary' : 'secondary'}
            className="max-md:h-11 max-md:flex-1"
            busy={busy === 'confirm'}
            disabled={busy !== null}
            onClick={() =>
              onConfirm(
                ask.map((p) => p.draftId),
                true,
              )
            }
          >
            {missing ? 'Sì, ora è uscito' : 'È uscito'}
          </Button>
          {missing ? null : (
            <Button
              className="max-md:h-11 max-md:flex-1"
              disabled={busy !== null}
              onClick={() =>
                onConfirm(
                  ask.map((p) => p.draftId),
                  false,
                )
              }
            >
              Non è uscito
            </Button>
          )}
        </div>
      </div>
    ) : null;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Badge color={TONE_COLOR[s.tone]}>{s.label}</Badge>
        {item.note ? (
          <p className="mt-2 text-sm text-text-dim [overflow-wrap:anywhere]">{item.note}</p>
        ) : null}
      </div>
      <SocialPostPreview
        kind={itemKind(item)}
        when={socialDateText(item.at)}
        caption={item.format === 'story' ? '' : item.caption}
        files={item.files}
        accounts={accountNames(item, accounts)}
      />
      {item.files.length === 0 && item.visualBrief ? (
        <div>
          <p className="text-xs font-medium text-text-dim">
            {item.format === 'reel' ? 'Cosa si vedrà nel video' : 'Cosa si vedrà nell’immagine'}
          </p>
          <p className="mt-1 max-w-[68ch] whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">
            {item.visualBrief}
          </p>
          {item.fromClient ? (
            <p className="mt-1 text-[13px] text-text-dim">Con foto o video già nella cartella del cliente.</p>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {pending.length && can.canPublish ? (
          <Button
            variant="primary"
            className="max-md:h-11 max-md:w-full"
            busy={busy === 'approve'}
            disabled={busy !== null}
            onClick={() => onApprove(pending.map((p) => p.draftId))}
          >
            {pending.length === 1 ? 'Approva il post' : `Approva i ${pending.length} post`}
          </Button>
        ) : null}
        {hand && item.caption ? (
          <Button variant="primary" className="max-md:h-11 max-md:w-full" onClick={() => void copy()}>
            <Copy size={16} aria-hidden />
            Copia il testo
          </Button>
        ) : null}
        {open ? (
          <Link
            href={`/approvazioni?bozza=${encodeURIComponent(open)}`}
            className={buttonClass('secondary', 'md', 'max-md:h-11 max-md:w-full')}
          >
            {pending.length && can.canPublish
              ? 'Correggi il testo o rifiuta'
              : hand
                ? 'Vedi i passi e segna come fatto'
                : 'Apri in Approvazioni'}
          </Link>
        ) : null}
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className={buttonClass('secondary', 'md', 'max-md:h-11 max-md:w-full')}
          >
            Vedi il post
            <ArrowSquareOut size={14} aria-hidden />
          </a>
        ) : null}
      </div>
      {missing ? null : confirm}
      {canChange(item, month, can) ? (
        <ChangeForm item={item} busy={busy === 'change'} onSave={onChange} loadFiles={loadFiles} />
      ) : null}
      {/* non uscito: prima la data nuova, poi il caso in cui ci ha già pensato una persona */}
      {missing ? confirm : null}
    </div>
  );
}

export function ItemSheet({
  item,
  who,
  onClose,
  ...rest
}: Omit<Parameters<typeof ItemDetail>[0], 'item'> & {
  item: SocialMonthItem | null;
  /** Di chi è, dove si vedono più clienti insieme. */
  who?: string | undefined;
  onClose: () => void;
}) {
  // mentre il foglio si chiude il contenuto resta quello di prima, senza un lampo vuoto
  const [last, setLast] = useState(item);
  if (item && item !== last) setLast(item);
  const shown = item ?? last;
  return (
    <Sheet
      open={item !== null}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={shown?.theme ?? 'Uscita'}
      {...(who ? { description: who } : {})}
    >
      {/* dopo una modifica il modulo riparte dai valori nuovi */}
      {shown ? <ItemDetail key={`${shown.ref}:${shown.at}:${shown.state}`} item={shown} {...rest} /> : null}
    </Sheet>
  );
}
