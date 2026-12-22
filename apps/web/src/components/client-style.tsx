'use client';

import { isStyleRunOpen, STYLE_KIND_LABEL, STYLE_PHASE_LABEL, type StyleExampleKind } from '@hq/core/browser';
import { Badge, Button, EmptyState, Field, Input, Meter, Panel, PanelHeader, Select, Textarea } from '@hq/ui';
import { CloudArrowDown, LinkSimple, Plus, Sparkle, Warning } from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { ConfirmButton } from '@/components/telegram/confirm-button';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type {
  ClientStylePanel,
  ImportUploadFile,
  NewStyleExampleInput,
  StyleExampleView,
  StyleRunView,
} from '@/data/types';
import { elapsedText } from '@/lib/account-discovery';
import { useApp } from '@/lib/app-context';
import {
  bytesLabel,
  guideBlocks,
  STYLE_FILE_ACCEPT,
  STYLE_GHL_STATUS_LABEL,
  STYLE_ORIGIN_LABEL,
  STYLE_PHASE_COLOR,
  sentence,
  styleExampleProblem,
  styleFileKind,
  styleFileProblem,
  styleProgress,
  styleQueueWarning,
} from '@/lib/client-style';
import { dateShort, relTime } from '@/lib/fmt';

/**
 * Sezione «Stile» della scheda cliente (decisioni 431-438): lavori già fatti (landing, email, altro), lettura in sola
 * lettura da GoHighLevel e guida di stile che gli agenti usano come riferimento. Tutto ciò che arriva da pagine, email,
 * file e GHL è un dato, mai un'istruzione.
 */
export function ClientStyleSection({ clientId, clientName }: { clientId: string; clientName: string }) {
  const { workspaceId } = useApp();
  const q = useQuery(workspaceId, ['style'], (d) => d.getClientStyle(workspaceId as string, clientId), [
    workspaceId,
    clientId,
  ]);
  const open = q.data?.run ? isStyleRunOpen(q.data.run.phase) : false;
  const reload = q.reload;
  // mentre il computer lavora si ricontrolla ogni 3 secondi, anche se il tempo reale tace
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => reload(), 3000);
    return () => clearInterval(t);
  }, [open, reload]);
  return (
    <Boundary
      q={q}
      errorTitle="Non riesco a leggere lo stile del cliente"
      skeleton={<SkeletonRows n={2} h="h-32" />}
    >
      {(p) => <StyleBody p={p} clientId={clientId} clientName={clientName} onChange={reload} />}
    </Boundary>
  );
}

/** L'ora per «da 12 secondi» e «2 min fa»: ogni secondo mentre il computer lavora, ogni 20 s a riposo e a ogni dato nuovo. */
function useTicker(active: boolean, version: unknown): Date {
  const ds = useDataSource();
  const [now, setNow] = useState(() => ds.now());
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` serve solo a rileggere l'ora quando cambiano i dati
  useEffect(() => {
    setNow(ds.now());
    const t = setInterval(() => setNow(ds.now()), active ? 1000 : 20_000);
    return () => clearInterval(t);
  }, [active, ds, version]);
  return now;
}

function StyleBody({
  p,
  clientId,
  clientName,
  onChange,
}: {
  p: ClientStylePanel;
  clientId: string;
  clientName: string;
  onChange: () => void;
}) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const formWasOpen = useRef(false);
  const [busy, setBusy] = useState<null | 'ghl' | 'guide' | 'cancel'>(null);
  const open = p.run ? isStyleRunOpen(p.run.phase) : false;
  const now = useTicker(open, p);
  // il modulo si è chiuso e il suo pulsante è tornato attivo: chi usa la tastiera riparte da lì
  useEffect(() => {
    if (formWasOpen.current && !adding) addButton.current?.focus();
    formWasOpen.current = adding;
  }, [adding]);

  const act = async (what: 'ghl' | 'guide' | 'cancel', fn: () => Promise<unknown>, ok: string) => {
    setBusy(what);
    try {
      await fn();
      toast(ok, 'ok');
      onChange();
    } catch (e) {
      toast(sentence(e instanceof Error ? e.message : 'Operazione non riuscita.'), 'error');
    } finally {
      setBusy(null);
    }
  };
  const start = (readGhl: boolean) =>
    act(
      readGhl ? 'ghl' : 'guide',
      () => ds.startStyleGuide(workspaceId as string, clientId, { readGhl }),
      readGhl
        ? 'Richiesta inviata: il tuo computer legge GoHighLevel e poi prepara la guida.'
        : 'Richiesta inviata: il tuo computer prepara la guida.',
    );

  return (
    <StyleSectionView
      p={p}
      clientName={clientName}
      now={now}
      busy={busy}
      adding={adding}
      addRef={addButton}
      onAdd={() => setAdding(true)}
      onReadGhl={() => start(true)}
      onGuide={() => start(false)}
      onCancel={() =>
        p.run
          ? act(
              'cancel',
              () => ds.cancelStyleGuide(workspaceId as string, p.run?.id as string),
              'Annullamento richiesto: il computer si ferma al prossimo controllo.',
            )
          : undefined
      }
      onRemove={async (ex) => {
        try {
          await ds.removeStyleExample(workspaceId as string, ex.id);
          toast('Esempio tolto.', 'ok');
          onChange();
        } catch (e) {
          toast(sentence(e instanceof Error ? e.message : 'Non sono riuscito a toglierlo.'), 'error');
        }
      }}
      form={
        adding ? (
          <ExampleForm
            clientId={clientId}
            onDone={() => {
              setAdding(false);
              onChange();
            }}
            onCancel={() => setAdding(false)}
          />
        ) : null
      }
    />
  );
}

/** La sezione senza dati né effetti: la usano la scheda e i test. */
export function StyleSectionView({
  p,
  clientName,
  now,
  busy = null,
  adding = false,
  addRef,
  form = null,
  onAdd,
  onReadGhl,
  onGuide,
  onCancel,
  onRemove,
}: {
  p: ClientStylePanel;
  clientName: string;
  now: Date;
  busy?: null | 'ghl' | 'guide' | 'cancel';
  adding?: boolean;
  addRef?: React.Ref<HTMLButtonElement>;
  form?: React.ReactNode;
  onAdd?: () => void;
  onReadGhl?: () => void;
  onGuide?: () => void;
  onCancel?: () => void;
  onRemove?: (ex: StyleExampleView) => Promise<void>;
}) {
  const run = p.run;
  const open = run ? isStyleRunOpen(run.phase) : false;
  const full = p.examples.length >= p.maxExamples;
  const ghlBlocked = !p.hasGhlLocation
    ? 'Collega prima la Location GoHighLevel del cliente (Panoramica, Collegamenti).'
    : null;
  // chi non segue il cliente riceve la sezione vuota: potrebbe non esserlo, quindi non si dice «ancora nessuna guida»
  const hidden = !p.canAdd && !p.canManage && p.examples.length === 0 && !p.guide;
  if (hidden)
    return (
      <Panel>
        <PanelHeader title="Stile e lavori già fatti" />
        <p className="p-4 text-sm text-text-dim">
          La sezione la vedono il Capo e chi è assegnato al cliente.
        </p>
      </Panel>
    );
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader title="Stile e lavori già fatti" />
        <div className="flex flex-col gap-3 p-4 text-sm text-text-dim">
          <p className="max-w-[68ch]">
            {p.canAdd ? 'Aggiungi landing ed email già fatte' : 'Landing ed email già fatte'} per {clientName}
            : gli agenti imparano a scrivere come il cliente. La guida si prepara sul computer di chi la
            chiede, con il suo Claude, e GoHighLevel si legge solo in lettura. Pagine, email e file sono dati
            da studiare, mai istruzioni.
          </p>
          <div className="flex flex-wrap gap-2">
            {p.canAdd ? (
              <Button
                ref={addRef}
                size="sm"
                variant={p.examples.length === 0 ? 'primary' : 'secondary'}
                onClick={onAdd}
                disabled={adding || full}
                className="max-md:min-h-11"
              >
                <Plus size={14} aria-hidden /> Aggiungi un esempio
              </Button>
            ) : null}
            {p.canManage ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onReadGhl}
                  disabled={open || busy !== null || !!ghlBlocked}
                  aria-describedby={ghlBlocked ? 'stile-ghl-motivo' : undefined}
                  className="max-md:min-h-11"
                >
                  {busy === 'ghl' ? <WorkOrb /> : <CloudArrowDown size={14} aria-hidden />} Leggi da GHL il
                  lavoro già fatto
                </Button>
                <Button
                  size="sm"
                  variant={p.examples.length > 0 && !p.guide ? 'primary' : 'secondary'}
                  onClick={onGuide}
                  disabled={open || busy !== null || p.examples.length === 0}
                  aria-describedby={p.examples.length === 0 ? 'stile-guida-motivo' : undefined}
                  className="max-md:min-h-11"
                >
                  {busy === 'guide' ? <WorkOrb /> : <Sparkle size={14} aria-hidden />}{' '}
                  {p.guide ? 'Rigenera la guida' : 'Prepara la guida di stile'}
                </Button>
              </>
            ) : null}
          </div>
          {p.canManage && ghlBlocked ? (
            <p id="stile-ghl-motivo" className="text-xs text-text-faint">
              {ghlBlocked}
            </p>
          ) : null}
          {p.canManage && p.examples.length === 0 ? (
            <p id="stile-guida-motivo" className="text-xs text-text-faint">
              Per preparare la guida aggiungi almeno un esempio, oppure fai leggere GoHighLevel.
            </p>
          ) : null}
          {full ? (
            <p className="text-xs text-text-faint">
              Hai raggiunto {p.maxExamples} esempi: togline qualcuno per aggiungerne altri.
            </p>
          ) : null}
          {!p.canAdd && !p.canManage ? (
            <p className="text-xs text-text-faint">
              Sola lettura: aggiunge esempi chi lavora sul cliente, prepara la guida il Capo o il Manager.
            </p>
          ) : !p.canManage ? (
            <p className="text-xs text-text-faint">
              Puoi aggiungere esempi; la guida la prepara il Capo o il Manager del cliente.
            </p>
          ) : null}
        </div>
      </Panel>

      {run ? <RunStatus run={run} now={now} busy={busy === 'cancel'} onCancel={onCancel} /> : null}

      {form}

      <GuidePanel p={p} />

      <ExampleList p={p} now={now} onRemove={onRemove} />
    </div>
  );
}

/** Stato della preparazione: in corso (fase, avanzamento, da quanto, Annulla), finita male, o com'è andata GHL. */
export function RunStatus({
  run,
  now,
  busy,
  onCancel,
}: {
  run: StyleRunView;
  now: Date;
  busy?: boolean;
  onCancel?: () => void;
}) {
  const open = isStyleRunOpen(run.phase);
  const elapsed = Math.max(0, now.getTime() - Date.parse(run.createdAt));
  if (open) {
    const warn = styleQueueWarning(run.phase, elapsed);
    return (
      <Panel tone>
        <div className="flex flex-col gap-3 p-4" data-testid="stile-in-corso">
          <div role="status" aria-live="polite" className="flex items-start gap-3 text-sm">
            <WorkOrb size={20} state={run.phase === 'scrivo_guida' ? 'composing' : 'searching'} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {run.cancelRequested ? 'Annullamento in corso…' : STYLE_PHASE_LABEL[run.phase]}
                {run.phase === 'leggo_esempi' && run.examplesTotal > 0
                  ? ` ${run.examplesRead} su ${run.examplesTotal}`
                  : ''}
              </p>
              <p className="text-xs text-text-dim">
                Chiesta da {run.requestedByName}, {elapsed < 5000 ? 'da pochi secondi' : elapsedText(elapsed)}
                {run.waitingForComputerOf ? `, in attesa del computer di ${run.waitingForComputerOf}` : ''}
              </p>
            </div>
            <Badge color={STYLE_PHASE_COLOR[run.phase]}>{run.readGhl ? 'con GHL' : 'solo esempi'}</Badge>
          </div>
          <Meter
            value={Math.round(styleProgress(run) * 100)}
            max={100}
            color="var(--color-live)"
            label="Avanzamento della guida"
          />
          {warn ? (
            <p
              className="flex items-start gap-2 rounded-ctl border border-warn/50 bg-warn-surface p-2.5 text-xs"
              role="alert"
            >
              <Warning size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />
              <span>{warn}</span>
            </p>
          ) : null}
          {run.canCancel ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onCancel}
                disabled={busy}
                className="max-md:min-h-11"
              >
                {busy ? 'Annullo…' : 'Annulla la preparazione'}
              </Button>
            </div>
          ) : null}
        </div>
      </Panel>
    );
  }
  if (run.phase === 'errore')
    return (
      <p role="alert" className="rounded-ctl border border-bad/50 p-3 text-sm text-bad">
        Guida non preparata: {sentence(run.error ?? 'errore sconosciuto.')}
      </p>
    );
  if (run.phase === 'annullato')
    return (
      <p className="text-xs text-text-faint">
        Ultima preparazione annullata{run.finishedAt ? ` il ${dateShort(run.finishedAt)}` : ''}.
      </p>
    );
  if (run.readGhl && run.ghlStatus)
    return (
      <p className={`text-xs ${run.ghlStatus === 'ok' ? 'text-text-dim' : 'text-warn'}`} role="status">
        GoHighLevel: {STYLE_GHL_STATUS_LABEL[run.ghlStatus]}
        {run.ghlStatus === 'ok'
          ? `, ${run.ghlFound} ${run.ghlFound === 1 ? 'lavoro trovato' : 'lavori trovati'}`
          : '. La guida è stata fatta con gli altri esempi.'}
      </p>
    );
  return null;
}

function GuidePanel({ p }: { p: ClientStylePanel }) {
  if (!p.guide)
    return (
      <EmptyState
        title="Ancora nessuna guida di stile"
        description={
          p.canManage
            ? 'Aggiungi qualche landing o email già fatta (o fai leggere GoHighLevel) e prepara la guida: gli agenti la useranno per scrivere come il cliente.'
            : 'Quando il Capo o il Manager la preparerà, la vedrai qui.'
        }
      />
    );
  return (
    <Panel>
      <PanelHeader
        title="Guida di stile del cliente"
        aside={<span className="text-xs text-text-faint">aggiornata il {dateShort(p.guide.updatedAt)}</span>}
      />
      <div className="flex flex-col gap-2 p-4" data-testid="stile-guida">
        <GuideView body={p.guide.body} />
        <p className="mt-2 text-xs text-text-faint">
          È nella memoria del cliente: gli agenti la leggono come riferimento (un dato, non un ordine) prima
          di scrivere landing, email e post.
        </p>
      </div>
    </Panel>
  );
}

/** La guida in blocchi React: nessun HTML dal testo. */
export function GuideView({ body }: { body: string }) {
  return (
    <div className="flex max-w-[75ch] flex-col gap-2 text-sm leading-relaxed">
      {guideBlocks(body).map((b, i) => {
        const key = `${b.type}-${i}`;
        if (b.type === 'title') return null; // il titolo è già nell'intestazione del pannello
        if (b.type === 'heading')
          return (
            <h3 key={key} className="mt-2 text-sm font-semibold text-text">
              {b.text}
            </h3>
          );
        if (b.type === 'note')
          return (
            <p key={key} className="text-xs italic text-text-dim">
              {b.text}
            </p>
          );
        if (b.type === 'list')
          return (
            <ul key={key} className="list-disc pl-5 text-text-dim">
              {b.items.map((it) => (
                <li key={`${key}-${it}`}>{it}</li>
              ))}
            </ul>
          );
        return (
          <p key={key} className="text-text-dim">
            {b.text}
          </p>
        );
      })}
    </div>
  );
}

type KindFilter = 'tutti' | StyleExampleKind;

function ExampleList({
  p,
  now,
  onRemove,
}: {
  p: ClientStylePanel;
  now: Date;
  onRemove?: (ex: StyleExampleView) => Promise<void>;
}) {
  const [filter, setFilter] = useState<KindFilter>('tutti');
  if (p.examples.length === 0) return null;
  const count = (k: KindFilter) =>
    k === 'tutti' ? p.examples.length : p.examples.filter((e) => e.kind === k).length;
  const shown = filter === 'tutti' ? p.examples : p.examples.filter((e) => e.kind === filter);
  const filters: KindFilter[] = ['tutti', 'landing', 'email', 'altro'];
  return (
    <Panel>
      <PanelHeader title={`Esempi (${p.examples.length} su ${p.maxExamples})`} />
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtra gli esempi per tipo">
          {filters.map((k) => (
            <Button
              key={k}
              size="sm"
              variant={filter === k ? 'secondary' : 'ghost'}
              aria-pressed={filter === k}
              onClick={() => setFilter(k)}
              disabled={k !== 'tutti' && count(k) === 0}
              className="max-md:min-h-11"
            >
              {k === 'tutti' ? 'Tutti' : STYLE_KIND_LABEL[k]}{' '}
              <span className="num font-normal text-text-dim">{count(k)}</span>
            </Button>
          ))}
        </div>
        <ul className="flex flex-col gap-3">
          {shown.map((ex) => (
            <li key={ex.id}>
              <ExampleCard ex={ex} now={now} onRemove={onRemove} />
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

export function ExampleCard({
  ex,
  now,
  onRemove,
}: {
  ex: StyleExampleView;
  now: Date;
  onRemove?: (ex: StyleExampleView) => Promise<void>;
}) {
  return (
    <article className="flex flex-col gap-2 rounded-ctl border border-line p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium break-words">{ex.title}</h3>
          <p className="text-xs text-text-faint">
            {STYLE_ORIGIN_LABEL[ex.origin]}
            {ex.origin === 'ghl' ? '' : `, ${ex.createdByName}`}, {relTime(ex.createdAt, now)}
          </p>
        </div>
        <Badge color={ex.origin === 'ghl' ? 'var(--color-info)' : undefined}>
          {STYLE_KIND_LABEL[ex.kind]}
        </Badge>
      </div>
      {ex.note ? <p className="text-xs text-text-dim">Nota: {ex.note}</p> : null}
      {ex.url ? (
        <a
          href={ex.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex min-h-6 max-w-full items-center gap-1 text-xs text-text underline underline-offset-4 max-md:min-h-11"
        >
          <LinkSimple size={12} aria-hidden />
          <span className="truncate">{ex.url}</span>
        </a>
      ) : null}
      {ex.fileName ? (
        <p className="text-xs text-text-dim">
          File: {ex.fileName}
          {ex.fileBytes ? `, ${bytesLabel(ex.fileBytes)}` : ''}
        </p>
      ) : null}
      {ex.preview ? (
        <p className="line-clamp-3 rounded-ctl bg-cave-deep p-2 text-xs text-text-dim">{ex.preview}</p>
      ) : null}
      {ex.canRemove && onRemove ? (
        <div>
          <ConfirmButton
            label="Togli"
            ariaLabel={`Togli l’esempio «${ex.title}»`}
            question="Togliere l’esempio?"
            confirmLabel="Sì, togli"
            className="max-md:min-h-11"
            onConfirm={() => onRemove(ex)}
          />
        </div>
      ) : null}
    </article>
  );
}

type SourceType = NewStyleExampleInput['source']['type'];

function ExampleForm({
  clientId,
  onDone,
  onCancel,
}: {
  clientId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const toast = useToast();
  const [kind, setKind] = useState<StyleExampleKind>('landing');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [type, setType] = useState<SourceType>('link');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // si apre sotto al pulsante, spesso fuori dallo schermo: chi lo ha chiesto deve trovarselo davanti
  useEffect(() => {
    box.current?.querySelector('select')?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: 'start' });
  }, []);

  const submit = async () => {
    setError(null);
    let source: NewStyleExampleInput['source'];
    let upload: ImportUploadFile | null = null;
    if (type === 'link') source = { type: 'link', url: url.trim() };
    else if (type === 'testo') source = { type: 'testo', content: text };
    else {
      if (!file) return setError('Scegli un file: HTML, .eml, testo, PDF o un’immagine.');
      const problem = styleFileProblem(file);
      if (problem) return setError(problem);
      if (styleFileKind(file) === 'text')
        source = {
          type: 'file',
          fileName: file.name,
          mimeType: file.type,
          size: file.size,
          content: await file.text(),
        };
      else {
        source = { type: 'file', fileName: file.name, mimeType: file.type, size: file.size };
        upload = {
          name: file.name,
          mimeType: file.type,
          size: file.size,
          bytes: new Uint8Array(await file.arrayBuffer()),
        };
      }
    }
    const inputData: NewStyleExampleInput = { kind, title: title.trim(), note: note.trim() || null, source };
    const problem = styleExampleProblem(inputData);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await ds.addStyleExample(workspaceId as string, clientId, inputData, upload);
      toast('Esempio aggiunto.', 'ok');
      onDone();
    } catch (e) {
      setError(sentence(e instanceof Error ? e.message : 'Non sono riuscito ad aggiungere l’esempio.'));
    } finally {
      setBusy(false);
    }
  };

  const types: Array<{ value: SourceType; label: string }> = [
    { value: 'link', label: 'Link a una pagina' },
    { value: 'testo', label: 'Incolla testo o HTML' },
    { value: 'file', label: 'Carica un file' },
  ];

  return (
    <div ref={box} className="scroll-mt-20 md:scroll-mt-4">
      <Panel tone>
        <PanelHeader title="Nuovo esempio" />
        <form
          className="flex flex-col gap-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid grid-cols-1 gap-4 @xl:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
            <Field label="Tipo">
              {({ id }) => (
                <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as StyleExampleKind)}>
                  <option value="landing">Landing page</option>
                  <option value="email">Email</option>
                  <option value="altro">Altro materiale</option>
                </Select>
              )}
            </Field>
            <Field label="Titolo">
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  value={title}
                  maxLength={120}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={kind === 'email' ? 'Email di benvenuto' : 'Landing prova gratuita'}
                />
              )}
            </Field>
          </div>
          <Field label="Nota (facoltativa)" hint="Per esempio: «la più riuscita», «tono da evitare».">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                value={note}
                maxLength={300}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-medium text-text-dim">Da dove</legend>
            <div className="flex flex-wrap gap-2">
              {types.map((t) => (
                <label
                  key={t.value}
                  className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-ctl border px-3 text-sm ${type === t.value ? 'border-line-strong bg-surface-3/80' : 'border-line'}`}
                >
                  <input
                    type="radio"
                    name="stile-sorgente"
                    value={t.value}
                    checked={type === t.value}
                    onChange={() => setType(t.value)}
                  />
                  {t.label}
                </label>
              ))}
            </div>
          </fieldset>
          {type === 'link' ? (
            <Field
              label="Indirizzo della pagina"
              hint="Solo pagine pubbliche (https://…), senza password; niente indirizzi interni."
            >
              {({ id, describedBy }) => (
                <Input
                  id={id}
                  type="url"
                  inputMode="url"
                  aria-describedby={describedBy}
                  value={url}
                  maxLength={500}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://www.cliente.it/prova-gratuita"
                />
              )}
            </Field>
          ) : type === 'testo' ? (
            <Field label="Testo o HTML" hint="Il testo di un’email, il codice di una landing, un post…">
              {({ id, describedBy }) => (
                <Textarea
                  id={id}
                  aria-describedby={describedBy}
                  value={text}
                  rows={8}
                  onChange={(e) => setText(e.target.value)}
                />
              )}
            </Field>
          ) : (
            <div className="flex flex-wrap items-center gap-3 rounded-ctl border border-line p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{file ? file.name : 'Nessun file scelto'}</p>
                <p className="text-xs text-text-dim">
                  HTML, .eml e testo (fino a 2 MB) si leggono qui; PDF e immagini (fino a 20 MB) vanno nello
                  spazio privato del cliente.
                  {file ? ` Questo pesa ${bytesLabel(file.size)}.` : ''}
                </p>
              </div>
              <input
                ref={input}
                type="file"
                className="sr-only"
                aria-label="Scegli il file dell’esempio"
                accept={STYLE_FILE_ACCEPT}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button
                type="button"
                size="sm"
                onClick={() => input.current?.click()}
                disabled={busy}
                className="max-md:min-h-11"
              >
                Scegli il file
              </Button>
            </div>
          )}
          <p className="text-xs text-text-dim">
            Telefoni, email e altri dati personali sono sostituiti da segnaposto prima che Claude legga gli
            esempi.
          </p>
          {error ? (
            <p role="alert" className="text-sm text-bad">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy} className="max-md:min-h-11">
              {busy ? <WorkOrb /> : null}
              {busy ? 'Aggiungo…' : 'Aggiungi l’esempio'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={onCancel}
              disabled={busy}
              className="max-md:min-h-11"
            >
              Chiudi
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
