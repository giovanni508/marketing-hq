'use client';

import {
  CLIENT_PROFILE_LIMITS,
  type ClientProfilePatch,
  type ClientProfileView,
  currentOffers,
} from '@hq/core/browser';
import { Badge, Button, Field, Input, Panel, PanelHeader, Textarea } from '@hq/ui';
import { Plus, X } from '@phosphor-icons/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import {
  competitorRows,
  competitorsPatch,
  isComposite,
  isEmptyField,
  newCompetitorRow,
  newOfferRow,
  newPriceRow,
  offerRows,
  offersPatch,
  offerWhen,
  PROFILE_FIELDS,
  PROFILE_LABEL,
  type ProfileField,
  type ProfileResult,
  priceEntries,
  priceLabel,
  priceRows,
  pricesPatch,
  priceText,
  romeDay,
  servicesPatch,
  voicePatch,
} from '@/lib/client-profile';
import { useNow } from '@/lib/hooks';

/**
 * Il profilo del cliente, scrivibile dalla scheda (decisione 540). Ogni voce ha il suo «Modifica» e si salva da sola:
 * chi corregge il listino non riscrive il resto, e due persone su voci diverse non si pestano i piedi.
 */
export function ClientProfilePanel({
  clientId,
  description,
}: {
  clientId: string;
  description: string | null;
}) {
  const { workspaceId } = useApp();
  const ds = useDataSource();
  const toast = useToast();
  const today = romeDay(useNow());
  const q = useQuery(workspaceId, ['clients'], (d) => d.getClientProfile(workspaceId as string, clientId), [
    workspaceId,
    clientId,
  ]);

  const save = async (patch: ClientProfilePatch) => {
    if (!workspaceId) return;
    await ds.updateClientProfile(workspaceId, clientId, patch);
    await q.refresh();
    toast('Salvato. Gli agenti lo usano dal prossimo lavoro.', 'ok');
  };

  return (
    <Panel>
      <PanelHeader title="Profilo" />
      <Boundary
        q={q}
        errorTitle="Non riesco a leggere il profilo"
        skeleton={
          <div className="p-4">
            <SkeletonRows n={5} h="h-12" />
          </div>
        }
      >
        {(p) => <ProfileFields p={p} description={description} today={today} save={save} />}
      </Boundary>
    </Panel>
  );
}

export function ProfileFields({
  p,
  description,
  today,
  save,
}: {
  p: ClientProfileView;
  description: string | null;
  /** `AAAA-MM-GG`: dice quali offerte sono scadute. */
  today: string;
  save: (patch: ClientProfilePatch) => Promise<void>;
}) {
  const [editing, setEditing] = useState<ProfileField | null>(null);
  const openers = useRef(new Map<ProfileField, HTMLButtonElement>());
  const last = useRef<ProfileField | null>(null);
  // il modulo si chiude e il suo pulsante torna: la tastiera riparte da lì, non da capo pagina
  useEffect(() => {
    if (editing) last.current = editing;
    else if (last.current) {
      openers.current.get(last.current)?.focus({ preventScroll: true });
      last.current = null;
    }
  }, [editing]);

  return (
    <>
      <p className="max-w-[70ch] px-4 pt-3 text-[13px] text-text-dim">
        Gli agenti leggono queste voci prima di ogni lavoro per questo cliente.
        {p.canEdit ? '' : ' Le cambiano il Capo o il Manager del cliente.'}
      </p>
      <ul className="flex flex-col divide-y divide-line px-4">
        {description ? (
          <Row label="Di cosa si occupa">
            <p className="max-w-[62ch] leading-relaxed">{description}</p>
          </Row>
        ) : null}
        {PROFILE_FIELDS.map((f) => {
          const empty = isEmptyField(p, f);
          if (editing === f)
            return (
              <li key={f} className="py-4">
                <h3 className="mb-3 text-sm font-semibold">{PROFILE_LABEL[f]}</h3>
                <Editor field={f} p={p} save={save} close={() => setEditing(null)} />
              </li>
            );
          return (
            <Row
              key={f}
              label={PROFILE_LABEL[f]}
              action={
                p.canEdit ? (
                  <Button
                    size="sm"
                    ref={(el) => {
                      if (el) openers.current.set(f, el);
                      else openers.current.delete(f);
                    }}
                    onClick={() => setEditing(f)}
                    aria-label={`${empty ? 'Scrivi' : 'Modifica'}: ${PROFILE_LABEL[f].toLowerCase()}`}
                    className="max-md:min-h-11 max-md:px-4"
                  >
                    {empty ? 'Scrivi' : 'Modifica'}
                  </Button>
                ) : null
              }
            >
              {empty ? (
                <p className="text-text-dim">Non ancora scritto.</p>
              ) : (
                <Value field={f} p={p} today={today} />
              )}
            </Row>
          );
        })}
      </ul>
    </>
  );
}

/** Etichetta, valore e pulsante: su telefono il valore va sotto, a tutta larghezza. */
function Row({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1.5 py-4 text-sm @2xl:grid-cols-[9rem_minmax(0,1fr)_auto]">
      <h3 className="self-center text-[13px] font-medium text-text-dim @2xl:self-start @2xl:pt-0.5">
        {label}
      </h3>
      <div className="min-w-0 [overflow-wrap:anywhere] @max-2xl:order-last @max-2xl:col-span-2">
        {children}
      </div>
      <div>{action}</div>
    </li>
  );
}

function Value({ field, p, today }: { field: ProfileField; p: ClientProfileView; today: string }) {
  if (field === 'brandVoice')
    return <p className="max-w-[62ch] whitespace-pre-line leading-relaxed">{p.brandVoice}</p>;
  if (field === 'services')
    return (
      <ul className="flex flex-wrap gap-1.5">
        {p.services.map((s) => (
          <li key={s}>
            <Badge>{s}</Badge>
          </li>
        ))}
      </ul>
    );
  if (field === 'priceList')
    return (
      <dl className="flex max-w-md flex-col gap-1.5">
        {priceEntries(p.priceList).map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt>{priceLabel(k)}</dt>
            <dd className="num text-right font-medium">{priceText(v)}</dd>
          </div>
        ))}
      </dl>
    );
  if (field === 'competitors')
    return (
      <ul className="flex flex-col gap-1.5">
        {p.competitors.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: elenco solo da leggere, i doppioni sono possibili
          <li key={`${i}-${c.name}`}>
            {c.name}
            {c.website && /^https?:\/\//.test(c.website) ? (
              <>
                {', '}
                <a
                  href={c.website}
                  target="_blank"
                  rel="noreferrer"
                  className="text-text-dim underline underline-offset-4 hover:text-text"
                >
                  {c.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    );
  const valid = new Set(currentOffers(p.offers, today));
  return (
    <ul className="flex flex-col gap-3">
      {p.offers.map((o, i) => {
        const when = offerWhen(o, today);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: elenco solo da leggere, i doppioni sono possibili
          <li key={`${i}-${o.title}`} className={valid.has(o) ? '' : 'text-text-dim'}>
            <p className="font-medium">
              {o.title}
              {o.price ? <span className="num font-normal">, {o.price}</span> : null}
            </p>
            {when ? (
              <p className={`text-[13px] ${when.expired ? 'text-warn' : 'text-text-dim'}`}>
                {when.expired ? `${when.text}: gli agenti non la usano più` : when.text}
              </p>
            ) : null}
            {o.details ? (
              <p className="mt-0.5 max-w-[62ch] whitespace-pre-line text-[13px] text-text-dim">{o.details}</p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

type EditorProps = {
  p: ClientProfileView;
  save: (patch: ClientProfilePatch) => Promise<void>;
  close: () => void;
};

function Editor({ field, ...rest }: EditorProps & { field: ProfileField }) {
  if (field === 'brandVoice') return <VoiceForm {...rest} />;
  if (field === 'services') return <ServicesForm {...rest} />;
  if (field === 'priceList') return <PricesForm {...rest} />;
  if (field === 'offers') return <OffersForm {...rest} />;
  return <CompetitorsForm {...rest} />;
}

/** Cornice comune: controlla, salva, dice cosa non va. Il primo campo prende il fuoco quando si apre. */
function FormShell({
  read,
  save,
  close,
  children,
}: {
  read: () => ProfileResult;
  save: EditorProps['save'];
  close: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('textarea, input')?.focus({ preventScroll: true });
  }, []);

  const submit = async () => {
    const r = read();
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save(r.patch);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Non sono riuscito a salvare. Riprova.');
      setBusy(false);
    }
  };

  return (
    <form
      ref={box}
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {children}
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy} className="max-md:min-h-11">
          {busy ? <WorkOrb /> : null}
          {busy ? 'Salvo…' : 'Salva'}
        </Button>
        <Button type="button" variant="ghost" onClick={close} disabled={busy} className="max-md:min-h-11">
          Annulla
        </Button>
      </div>
    </form>
  );
}

function VoiceForm({ p, ...shell }: EditorProps) {
  const [text, setText] = useState(p.brandVoice ?? '');
  return (
    <FormShell {...shell} read={() => voicePatch(text)}>
      <Field label="Come parla il cliente" hint="Per esempio: diretto, dà del tu, niente inglesismi.">
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            value={text}
            rows={5}
            maxLength={CLIENT_PROFILE_LIMITS.brandVoice}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
    </FormShell>
  );
}

function ServicesForm({ p, ...shell }: EditorProps) {
  const [text, setText] = useState(p.services.join('\n'));
  return (
    <FormShell {...shell} read={() => servicesPatch(text)}>
      <Field label="Cosa vende" hint="Un servizio per riga.">
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            aria-describedby={describedBy}
            value={text}
            rows={6}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
    </FormShell>
  );
}

/** Righe che si aggiungono e si tolgono; quella nuova prende il fuoco. */
function useRows<T extends { id: string }>(start: () => T[], blank: () => T) {
  const box = useRef<HTMLDivElement>(null);
  const added = useRef<string | null>(null);
  const [rows, setRows] = useState<T[]>(() => {
    const r = start();
    return r.length ? r : [blank()];
  });
  useEffect(() => {
    if (!added.current || !rows.some((r) => r.id === added.current)) return;
    box.current?.querySelector<HTMLElement>(`[data-riga="${added.current}"] input`)?.focus();
    added.current = null;
  }, [rows]);
  return {
    box,
    rows,
    set: (id: string, change: Partial<T>) =>
      setRows((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r))),
    remove: (id: string) => setRows((all) => all.filter((r) => r.id !== id)),
    add: () => {
      const r = blank();
      added.current = r.id;
      setRows((all) => [...all, r]);
    },
  };
}

function RemoveRow({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      aria-label={name.trim() ? `Togli «${name.trim()}»` : 'Togli questa riga'}
      onClick={onClick}
      className="h-10 w-10 shrink-0 px-0 max-md:h-11 max-md:w-11"
    >
      <X size={16} aria-hidden />
    </Button>
  );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" size="sm" onClick={onClick} className="self-start max-md:min-h-11">
      <Plus size={15} aria-hidden />
      {label}
    </Button>
  );
}

function PricesForm({ p, ...shell }: EditorProps) {
  const r = useRows(() => priceRows(p.priceList), newPriceRow);
  return (
    <FormShell {...shell} read={() => pricesPatch(r.rows)}>
      <div ref={r.box} className="flex max-w-2xl flex-col gap-2">
        {r.rows.map((x, i) => (
          <div
            key={x.id}
            data-riga={x.id}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)_auto] items-center gap-2"
          >
            <Input
              aria-label={`Voce ${i + 1}`}
              placeholder="Prima visita"
              value={x.label}
              maxLength={120}
              onChange={(e) => r.set(x.id, { label: e.target.value })}
              className="max-md:h-11"
            />
            {isComposite(x) ? (
              <p className="text-[13px] text-text-dim">{x.value}</p>
            ) : (
              <Input
                aria-label={`Prezzo ${i + 1}`}
                placeholder="60 €"
                value={x.value}
                maxLength={200}
                onChange={(e) => r.set(x.id, { value: e.target.value })}
                className="max-md:h-11"
              />
            )}
            <RemoveRow name={x.label} onClick={() => r.remove(x.id)} />
          </div>
        ))}
        <AddRow label="Aggiungi una voce" onClick={r.add} />
      </div>
    </FormShell>
  );
}

function CompetitorsForm({ p, ...shell }: EditorProps) {
  const r = useRows(() => competitorRows(p.competitors), newCompetitorRow);
  return (
    <FormShell {...shell} read={() => competitorsPatch(r.rows)}>
      <div ref={r.box} className="flex max-w-3xl flex-col gap-3">
        {r.rows.map((x, i) => (
          <div key={x.id} data-riga={x.id} className="flex items-start gap-2">
            <div className="grid min-w-0 flex-1 gap-2 @xl:grid-cols-2">
              <Input
                aria-label={`Nome del concorrente ${i + 1}`}
                placeholder="Nome"
                value={x.name}
                maxLength={120}
                onChange={(e) => r.set(x.id, { name: e.target.value })}
                className="max-md:h-11"
              />
              <Input
                aria-label={`Sito del concorrente ${i + 1}`}
                placeholder="Sito (facoltativo)"
                type="url"
                inputMode="url"
                value={x.website}
                maxLength={500}
                onChange={(e) => r.set(x.id, { website: e.target.value })}
                className="max-md:h-11"
              />
            </div>
            <RemoveRow name={x.name} onClick={() => r.remove(x.id)} />
          </div>
        ))}
        <AddRow label="Aggiungi un concorrente" onClick={r.add} />
      </div>
    </FormShell>
  );
}

function OffersForm({ p, ...shell }: EditorProps) {
  const r = useRows(() => offerRows(p.offers), newOfferRow);
  return (
    <FormShell {...shell} read={() => offersPatch(r.rows)}>
      <div ref={r.box} className="flex max-w-3xl flex-col gap-3">
        {r.rows.map((x, i) => (
          <fieldset
            key={x.id}
            data-riga={x.id}
            className="flex flex-col gap-3 rounded-ctl border border-line p-3"
          >
            <legend className="sr-only">Offerta {i + 1}</legend>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label="Offerta">
                  {({ id }) => (
                    <Input
                      id={id}
                      placeholder="Prima visita gratuita"
                      value={x.title}
                      maxLength={160}
                      onChange={(e) => r.set(x.id, { title: e.target.value })}
                      className="max-md:h-11"
                    />
                  )}
                </Field>
              </div>
              <RemoveRow name={x.title} onClick={() => r.remove(x.id)} />
            </div>
            <div className="grid gap-3 @xl:grid-cols-2">
              <Field label="Prezzo (facoltativo)">
                {({ id }) => (
                  <Input
                    id={id}
                    placeholder="69 € invece di 79 €"
                    value={x.price}
                    maxLength={100}
                    onChange={(e) => r.set(x.id, { price: e.target.value })}
                    className="max-md:h-11"
                  />
                )}
              </Field>
              <Field label="Ultimo giorno (facoltativo)">
                {({ id }) => (
                  <Input
                    id={id}
                    type="date"
                    value={x.endsOn}
                    onChange={(e) => r.set(x.id, { endsOn: e.target.value })}
                    className="max-md:h-11"
                  />
                )}
              </Field>
            </div>
            <Field label="Condizioni (facoltative)">
              {({ id }) => (
                <Textarea
                  id={id}
                  placeholder="Solo nuovi clienti, massimo 20 posti"
                  value={x.details}
                  rows={2}
                  maxLength={1000}
                  onChange={(e) => r.set(x.id, { details: e.target.value })}
                  className="min-h-16"
                />
              )}
            </Field>
          </fieldset>
        ))}
        <AddRow label="Aggiungi un’offerta" onClick={r.add} />
      </div>
    </FormShell>
  );
}
