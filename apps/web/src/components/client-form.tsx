'use client';

import { AGENT_CATALOG, DEFAULT_ENABLED_AGENTS } from '@hq/core/browser';
import {
  Balloon,
  Button,
  buttonClass,
  EmptyState,
  Field,
  Input,
  LightBurst,
  Panel,
  Select,
  Textarea,
  Toggle,
} from '@hq/ui';
import { CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccountDiscoveryPanel } from '@/components/account-discovery';
import { Boundary, SkeletonRows } from '@/components/common';
import { SectorOptions } from '@/components/sector-options';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { ClientDetail, CreateClientResult } from '@/data/types';
import { useApp } from '@/lib/app-context';
import {
  type ClientFormErrors,
  type ClientFormField,
  type ClientFormValues,
  EMPTY_CLIENT_FORM,
  explainCreateError,
  slugifyName,
  validateClientForm,
} from '@/lib/client-form';
import { ROLE_LABEL } from '@/lib/fmt';

const fid = (f: ClientFormField) => `cf-${f}`;
const nameOf = (slug: string) => AGENT_CATALOG.find((a) => a.slug === slug)?.name ?? slug;

/** "Dove trovo l'id?": un'apertura nativa (tastiera e screen reader gratis), bersaglio da 44 px su telefono. */
function Where({ label = 'Dove trovo questo codice?', children }: { label?: string; children: ReactNode }) {
  return (
    <details className="group text-xs text-text-dim">
      <summary className="inline-flex min-h-11 cursor-pointer select-none items-center gap-1 rounded-ctl text-text-dim underline-offset-4 hover:text-text hover:underline md:min-h-8">
        <CaretRight
          size={12}
          className="transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
          aria-hidden
        />
        {label}
      </summary>
      <p className="max-w-[60ch] pb-1 pl-4 leading-relaxed">{children}</p>
    </details>
  );
}

/**
 * Una parte facoltativa del modulo: chiusa finché non serve. Si apre da sola se dentro c'è un errore, e i campi
 * restano nel modulo anche da chiusa (niente dati persi, la ricerca degli account continua).
 */
function Extra({
  title,
  note,
  invalid,
  children,
}: {
  title: string;
  /** Cosa c'è già dentro, a sezione chiusa. */
  note: string;
  invalid: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (invalid) setOpen(true);
  }, [invalid]);
  return (
    <details
      className="group/extra"
      open={open || invalid}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="flex min-h-14 cursor-pointer select-none list-none items-center gap-3 px-4 py-2 text-sm hover:bg-surface-3/30 [&::-webkit-details-marker]:hidden">
        <CaretRight
          size={13}
          weight="bold"
          aria-hidden
          className="shrink-0 text-text-dim transition-transform duration-200 ease-out-quart group-open/extra:rotate-90 motion-reduce:transition-none"
        />
        <h2 className="flex-1 font-semibold">{title}</h2>
        <span
          className={`max-w-[55%] truncate text-right text-xs ${invalid ? 'text-bad' : 'text-text-faint'}`}
        >
          {invalid ? 'Da correggere' : note}
        </span>
      </summary>
      <div className="px-4 pb-4 pt-1">{children}</div>
    </details>
  );
}

/** Chi arriva su un campo con Tab non lo trova mai sotto la barra di «Crea il cliente», che resta in fondo. */
const CLEAR_OF_BAR =
  '[&_input]:scroll-mb-32 [&_select]:scroll-mb-32 [&_summary]:scroll-mb-32 [&_textarea]:scroll-mb-32 max-md:[&_input]:scroll-mb-48 max-md:[&_select]:scroll-mb-48 max-md:[&_summary]:scroll-mb-48 max-md:[&_textarea]:scroll-mb-48';

const count = (n: number) => (n === 0 ? 'Facoltativo' : n === 1 ? '1 compilato' : `${n} compilati`);

/** Il modulo "Nuovo cliente" (decisione 276): prima l'indispensabile, il resto si apre; obbligatorio solo il nome. */
export function ClientForm() {
  const ds = useDataSource();
  const toast = useToast();
  const router = useRouter();
  const { workspaceId, role, session } = useApp();
  const [v, setV] = useState<ClientFormValues>(EMPTY_CLIENT_FORM);
  const [errors, setErrors] = useState<ClientFormErrors>({});
  const [busy, setBusy] = useState(false);
  const [research, setResearch] = useState(true);
  const alertRef = useRef<HTMLParagraphElement>(null);

  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const sectors = useQuery(workspaceId, [], (d) => d.listSectors(workspaceId as string), [workspaceId]);
  const team = useQuery(workspaceId, ['settings'], (d) => d.getTeam(workspaceId as string), [workspaceId]);
  const taken = useMemo(() => (clients.data ?? []).map((c) => c.client.slug), [clients.data]);

  const canCreate = role === 'capo' || role === 'manager';
  const isCapo = role === 'capo';
  const simulated = session?.simulated === true;
  const set = <K extends keyof ClientFormValues>(k: K, val: ClientFormValues[K]) => {
    setV((s) => ({ ...s, [k]: val }));
    if (k in errors) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  // porta lo sguardo e la tastiera sul primo campo con un errore
  const firstError = useRef<ClientFormField | null>(null);
  useEffect(() => {
    const f = firstError.current;
    if (!f) return;
    firstError.current = null;
    if (f === 'form') return alertRef.current?.focus({ preventScroll: true });
    const el = document.getElementById(fid(f));
    el?.focus({ preventScroll: true });
    // al centro: in fondo allo schermo il campo (o il suo errore) resterebbe sotto la barra del salvataggio
    el?.scrollIntoView({ block: 'center' });
  });

  if (!canCreate && role)
    return (
      <EmptyState
        title="Solo il Capo e i Manager creano i clienti"
        description={`Sei ${ROLE_LABEL[role]}: chiedi al Capo o a un Manager di creare il cliente, poi ti assegneranno.`}
        action={
          <Link href="/clienti" className={buttonClass('secondary')}>
            Torna ai clienti
          </Link>
        }
      />
    );

  async function submit() {
    if (!workspaceId || busy) return;
    const r = validateClientForm(v, { takenSlugs: taken, canAssign: isCapo });
    if (!r.input) {
      setErrors(r.errors);
      firstError.current = (Object.keys(r.errors)[0] as ClientFormField) ?? null;
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      const res: CreateClientResult = await ds.createClient(workspaceId, r.input);
      toast(`Cliente creato: ${res.client.name}.`, 'ok');
      // se non parte il cliente c'è lo stesso: la ricerca si chiede dalla scheda
      if (research) await ds.startClientResearch(workspaceId, res.client.id).catch(() => null);
      router.push(`/clienti/${res.client.slug}?creato=${res.drive}`);
    } catch (e) {
      const x = explainCreateError(e instanceof Error ? e.message : '');
      setErrors({ [x.field]: x.message });
      // il messaggio resta nella barra del salvataggio, sempre in vista, finché non si riprova
      firstError.current = x.field;
      setBusy(false);
    }
  }

  const slugPreview = slugifyName(v.name);
  // l'indirizzo dal nome è già di un altro cliente: il DB ci mette un numero in fondo
  const slugTaken = !!v.name.trim() && taken.includes(slugPreview);
  const typed = v.name.trim().toLowerCase();
  const twin = !!typed && (clients.data ?? []).some((c) => c.client.name.trim().toLowerCase() === typed);
  const linked = ['ghlLocation', 'metaAdAccount', 'metaPage', 'metaInstagram'] as const;
  const folders = ['driveFolder', 'dropboxFolder'] as const;
  const memberChoices = (team.data?.members ?? []).filter((m) => m.member.role !== 'viewer');

  return (
    <Boundary
      q={sectors}
      errorTitle="Non riesco a caricare i settori"
      skeleton={<SkeletonRows n={3} h="h-40" />}
    >
      {() => (
        <form
          noValidate
          aria-label="Nuovo cliente"
          className={`flex max-w-4xl flex-col gap-4 ${CLEAR_OF_BAR}`}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Panel>
            <div className="grid grid-cols-1 gap-4 p-4 @xl:grid-cols-2 @xl:p-5">
              <div className="@xl:col-span-2">
                <Field
                  label="Nome del cliente"
                  htmlFor={fid('name')}
                  error={errors.name}
                  hint={
                    twin ? (
                      <span role="status" className="text-warn">
                        C&apos;è già un cliente con questo nome: se lo crei ne avrai due.
                      </span>
                    ) : undefined
                  }
                >
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      value={v.name}
                      maxLength={120}
                      autoComplete="off"
                      required
                      aria-required
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      placeholder="Per esempio Pizzeria Ancora"
                      className="h-12 text-base"
                      onChange={(e) => set('name', e.target.value)}
                    />
                  )}
                </Field>
              </div>
              <Field
                label="Settore"
                htmlFor={fid('sectorId')}
                error={errors.sectorId}
                hint="Se non lo sai, lascia «Da definire»."
              >
                {({ id, describedBy, invalid }) => (
                  <Select
                    id={id}
                    value={v.sectorId}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    onChange={(e) => set('sectorId', e.target.value)}
                  >
                    <SectorOptions sectors={sectors.data ?? []} />
                  </Select>
                )}
              </Field>
              <div>
                <Field label="Sito del cliente" htmlFor={fid('website')} error={errors.website}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      type="url"
                      inputMode="url"
                      value={v.website}
                      autoComplete="off"
                      placeholder="https://www.pizzeria-ancora.it"
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      onChange={(e) => set('website', e.target.value)}
                    />
                  )}
                </Field>
              </div>
              <div className="@xl:col-span-2">
                <Field
                  label="Note"
                  htmlFor={fid('notes')}
                  error={errors.notes}
                  hint="Cosa fa, a chi si rivolge, cosa vuole ottenere."
                >
                  {({ id, describedBy, invalid }) => (
                    <Textarea
                      id={id}
                      value={v.notes}
                      rows={3}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      onChange={(e) => set('notes', e.target.value)}
                    />
                  )}
                </Field>
              </div>
              <div className="flex items-start justify-between gap-4 border-t border-line pt-4 @xl:col-span-2">
                <div className="min-w-0 text-sm">
                  <p className="font-medium">Cerca subito i suoi dati</p>
                  <p id="cf-ricerca" className="mt-0.5 max-w-[60ch] text-[13px] text-text-dim">
                    Guardo sul web sito, servizi, contatti e social, e in GoHighLevel il lavoro già fatto. Poi
                    ti chiedo se è giusto.
                  </p>
                </div>
                <Toggle checked={research} onCheckedChange={setResearch} label="Cerca subito i suoi dati" />
              </div>
            </div>
          </Panel>

          <Panel className="divide-y divide-line overflow-hidden">
            <Extra
              title="Account e collegamenti"
              note={count(linked.filter((k) => v[k].trim()).length)}
              invalid={linked.some((k) => !!errors[k])}
            >
              <div className="grid grid-cols-1 gap-x-4 gap-y-3 @xl:grid-cols-2">
                {workspaceId ? (
                  <div className="@xl:col-span-2">
                    <AccountDiscoveryPanel
                      workspaceId={workspaceId}
                      mode="form"
                      clientId={null}
                      name={v.name}
                      website={v.website}
                      onPick={(service, c) =>
                        set(service === 'ghl' ? 'ghlLocation' : 'metaAdAccount', c?.externalId ?? '')
                      }
                    />
                  </div>
                ) : null}
                <div className="flex flex-col gap-1">
                  <Field label="Location GoHighLevel" htmlFor={fid('ghlLocation')} error={errors.ghlLocation}>
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        value={v.ghlLocation}
                        autoComplete="off"
                        spellCheck={false}
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('ghlLocation', e.target.value)}
                      />
                    )}
                  </Field>
                  <Where>
                    In GoHighLevel apri il sotto-account del cliente: l&apos;id è il codice lungo
                    nell&apos;indirizzo del browser, dopo «/location/».
                  </Where>
                </div>
                <div className="flex flex-col gap-1">
                  <Field label="Ad account Meta" htmlFor={fid('metaAdAccount')} error={errors.metaAdAccount}>
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        value={v.metaAdAccount}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="act_123456789"
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('metaAdAccount', e.target.value)}
                      />
                    )}
                  </Field>
                  <Where>
                    In Gestione inserzioni di Meta, nel menu degli account in alto a sinistra, sotto il nome
                    dell&apos;account c&apos;è «ID account». Va bene anche con il prefisso act_.
                  </Where>
                </div>
                <div className="flex flex-col gap-1">
                  <Field label="Pagina Facebook" htmlFor={fid('metaPage')} error={errors.metaPage}>
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        value={v.metaPage}
                        autoComplete="off"
                        spellCheck={false}
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('metaPage', e.target.value)}
                      />
                    )}
                  </Field>
                  <Where>
                    Nella Pagina apri «Informazioni»: l&apos;«ID Pagina» è in fondo (a volte sotto
                    «Trasparenza della Pagina»).
                  </Where>
                </div>
                <div className="flex flex-col gap-1">
                  <Field
                    label="Account Instagram"
                    htmlFor={fid('metaInstagram')}
                    error={errors.metaInstagram}
                  >
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        value={v.metaInstagram}
                        autoComplete="off"
                        spellCheck={false}
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('metaInstagram', e.target.value)}
                      />
                    )}
                  </Field>
                  <Where>
                    In Meta Business Suite: Impostazioni, Account, Instagram. Serve l&apos;id numerico
                    dell&apos;account, non il nome utente.
                  </Where>
                </div>
              </div>
            </Extra>
            <Extra
              title="Cartelle Drive e Dropbox"
              note={count(folders.filter((k) => v[k].trim()).length)}
              invalid={folders.some((k) => !!errors[k])}
            >
              <div className="grid grid-cols-1 gap-x-4 gap-y-3 @xl:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Field
                    label="Cartella Google Drive"
                    htmlFor={fid('driveFolder')}
                    error={errors.driveFolder}
                    hint={
                      simulated
                        ? 'Incolla il link della cartella oppure scrivi un nome: nella simulazione la creo io.'
                        : 'Incolla il link della cartella del cliente (contiene /folders/).'
                    }
                  >
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        value={v.driveFolder}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="https://drive.google.com/drive/folders/…"
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('driveFolder', e.target.value)}
                      />
                    )}
                  </Field>
                  <Where label="Dove trovo il link?">
                    Su Drive apri la cartella del cliente e copia l&apos;indirizzo dalla barra del browser,
                    oppure usa «Condividi», «Copia link».
                  </Where>
                </div>
                <div className="flex flex-col gap-1">
                  <Field
                    label="Cartella Dropbox"
                    htmlFor={fid('dropboxFolder')}
                    error={errors.dropboxFolder}
                    hint="Gli agenti leggono solo dentro questa cartella, mai altrove."
                  >
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        value={v.dropboxFolder}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="/clienti/pizzeria ancora"
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('dropboxFolder', e.target.value)}
                      />
                    )}
                  </Field>
                  <Where label="Come lo scrivo?">
                    Scrivi il percorso come lo vedi in Dropbox, partendo da «/». Maiuscole e minuscole non
                    contano: lo metto io in minuscolo.
                  </Where>
                </div>
              </div>
            </Extra>
            <Extra
              title="Chi lo segue"
              note={
                !isCapo
                  ? 'Tu'
                  : v.assigneeUserIds.length
                    ? `${v.assigneeUserIds.length} ${v.assigneeUserIds.length === 1 ? 'persona' : 'persone'}`
                    : 'Facoltativo'
              }
              invalid={!!errors.assignees}
            >
              {isCapo ? (
                <fieldset aria-describedby={errors.assignees ? fid('assignees') : undefined}>
                  <legend className="mb-2 text-xs font-medium text-text-dim">
                    Manager e Operatori scrivono solo sui clienti assegnati
                  </legend>
                  {team.data ? (
                    memberChoices.length ? (
                      <ul className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
                        {memberChoices.map((m) => (
                          <li key={m.member.userId}>
                            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl border border-line bg-surface-2 px-3 text-sm">
                              <input
                                type="checkbox"
                                checked={v.assigneeUserIds.includes(m.member.userId)}
                                onChange={() =>
                                  set(
                                    'assigneeUserIds',
                                    v.assigneeUserIds.includes(m.member.userId)
                                      ? v.assigneeUserIds.filter((x) => x !== m.member.userId)
                                      : [...v.assigneeUserIds, m.member.userId],
                                  )
                                }
                              />
                              <span className="min-w-0 flex-1 truncate">{m.member.displayName}</span>
                              <span className="text-xs text-text-faint">{ROLE_LABEL[m.member.role]}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-text-dim">Non ci sono ancora altre persone da assegnare.</p>
                    )
                  ) : (
                    <p className="text-sm text-text-faint">Carico le persone…</p>
                  )}
                  {errors.assignees ? (
                    <p id={fid('assignees')} tabIndex={-1} role="alert" className="mt-2 text-xs text-bad">
                      {errors.assignees}
                    </p>
                  ) : null}
                  <p className="mt-2 text-xs text-text-faint">
                    Il Capo vede e gestisce comunque tutti i clienti. Puoi cambiare le assegnazioni in Team.
                  </p>
                </fieldset>
              ) : (
                <p className="text-sm text-text-dim">
                  Lo seguirai tu: ti assegno al cliente in automatico, così lo puoi gestire subito. Le altre
                  persone le assegna il Capo dal Team.
                </p>
              )}
            </Extra>
            <Extra
              title="Indirizzo nell'app"
              note={
                v.slug.trim()
                  ? `/clienti/${v.slug.trim()}`
                  : v.name.trim() && !slugTaken
                    ? `/clienti/${slugPreview}`
                    : 'Dal nome'
              }
              invalid={!!errors.slug}
            >
              <Field
                label="Indirizzo nell'app"
                htmlFor={fid('slug')}
                error={errors.slug}
                hint={
                  v.slug.trim()
                    ? 'Lettere minuscole, numeri e trattini.'
                    : slugTaken
                      ? 'Se lo lasci vuoto lo ricavo dal nome e aggiungo un numero, perché quello è già preso.'
                      : v.name.trim()
                        ? `Se lo lasci vuoto lo ricavo dal nome: /clienti/${slugPreview}`
                        : 'Se lo lasci vuoto lo ricavo dal nome.'
                }
              >
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    value={v.slug}
                    maxLength={60}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                    placeholder={v.name.trim() ? slugPreview : 'pizzeria-ancora'}
                    onChange={(e) => set('slug', e.target.value)}
                  />
                )}
              </Field>
            </Extra>
          </Panel>

          <details className="group text-[13px] text-text-dim">
            <summary className="flex min-h-11 cursor-pointer select-none list-none items-center gap-2 rounded-ctl font-semibold hover:text-text [&::-webkit-details-marker]:hidden">
              <CaretRight
                size={12}
                weight="bold"
                aria-hidden
                className="transition-transform duration-200 ease-out-quart group-open:rotate-90 motion-reduce:transition-none"
              />
              Cosa succede quando premi Crea
            </summary>
            <ul className="flex max-w-[68ch] flex-col gap-1.5 pb-2 pl-5 leading-relaxed">
              <li>
                Si accendono gli agenti di base: {DEFAULT_ENABLED_AGENTS.map(nameOf).join(', ')}. Gli altri
                restano spenti e li accendi tu dalla scheda del cliente.
              </li>
              <li>
                Sole scrive da sola il suo piano editoriale, appena HQ sa chi è: basta il sito, il settore o
                due righe nelle note. Lo approvi tu.
              </li>
              <li>Nasce il canale di chat del cliente, accanto a #squadra.</li>
              <li>
                {simulated
                  ? 'Se hai indicato la cartella Drive, creo subito le sottocartelle del modello.'
                  : 'Se hai indicato la cartella Drive, le sottocartelle le crea un computer con Drive collegato, appena ce n\u2019è uno acceso.'}
              </li>
              <li>Il cliente parte «in onboarding», lo stato di chi è appena arrivato.</li>
              {research ? (
                <li>
                  Il tuo computer cerca i suoi dati: li trovi nella scheda, da confermare. Se è spento
                  comincia appena lo accendi.
                </li>
              ) : null}
            </ul>
          </details>

          {/* il salvataggio resta sempre sotto il pollice */}
          <div className="sticky bottom-[var(--nav-h)] z-10 -mx-2 flex flex-col gap-2 rounded-card border border-line-strong bg-surface-2 p-2.5 shadow-float md:bottom-3 @xl:flex-row @xl:items-center @xl:justify-end">
            {errors.form ? (
              <p
                ref={alertRef}
                tabIndex={-1}
                role="alert"
                className="min-w-0 flex-1 rounded-ctl border border-bad/50 bg-bad-surface px-3 py-2.5 text-sm text-bad-text"
              >
                {errors.form}
              </p>
            ) : Object.values(errors).some(Boolean) ? (
              <p role="status" className="flex-1 px-1 text-[13px] text-bad @xl:px-2">
                Controlla i campi segnalati.
              </p>
            ) : null}
            <div className="flex shrink-0 items-center justify-end gap-2">
              <Link href="/clienti" className={buttonClass('ghost', 'lg', '@max-md:px-4')}>
                Annulla
              </Link>
              <Button type="submit" variant="primary" size="lg" disabled={busy} className="@max-md:flex-1">
                {busy ? <WorkOrb /> : null}
                {busy ? 'Creo il cliente…' : 'Crea il cliente'}
              </Button>
            </div>
          </div>
        </form>
      )}
    </Boundary>
  );
}

/**
 * Avviso in cima alla scheda appena creata (`?creato=<stato Drive>`): cosa è già pronto e cosa resta da fare.
 * Si chiude da solo con "Ho capito" e toglie il parametro dall'indirizzo.
 */
export function CreatedNotice({ d }: { d: ClientDetail }) {
  const { role } = useApp();
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('creato');
    if (p) setState(p);
  }, []);
  if (!state) return null;
  const on = d.agents.filter((a) => a.enabled).map((a) => a.entry.name);
  const drive: Record<string, string> = {
    none: 'Nessuna cartella Drive indicata: collegala da Impostazioni.',
    done: 'Le sottocartelle di Drive sono pronte.',
    queued:
      'La struttura di Drive è in coda: la crea un computer con Drive collegato, appena ce n\u2019è uno acceso. Se dopo 15 minuti non c\u2019è ancora, collega Drive sul tuo computer e riprova da «Crea le cartelle mancanti», in Impostazioni.',
    failed:
      'Il cliente c\u2019è, ma non sono riuscito a creare le sottocartelle di Drive: premi «Crea le cartelle mancanti» in Impostazioni.',
  };
  function close() {
    setState(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('creato');
    window.history.replaceState(null, '', url.pathname + url.search);
    // il pulsante sparisce con l'avviso: chi usa la tastiera riparte dalla scheda, non da capo pagina
    document.getElementById('contenuto')?.focus({ preventScroll: true });
  }
  return (
    <section aria-label="Cliente creato" className="panel tone relative mb-5 overflow-hidden p-4 pr-5 sm:p-5">
      <LightBurst color="var(--color-live)" x="12%" y="40%" />
      <div className="relative flex flex-wrap items-start gap-x-5 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="font-display text-xl leading-tight">{d.client.name} è pronto</h2>
          <ul className="mt-2 flex max-w-[70ch] flex-col gap-1.5 text-sm text-text-dim">
            <li>
              Agenti già accesi: <span className="text-text">{on.length ? on.join(', ') : 'nessuno'}</span>.
              Gli altri si accendono dalla sezione Agenti.
            </li>
            <li>Il canale di chat del cliente c&apos;è già, in Chat accanto a #squadra.</li>
            <li>{drive[state] ?? drive.none}</li>
          </ul>
        </div>
        <Balloon className="hidden max-w-56 sm:block" tail>
          {role === 'capo'
            ? 'Ora collega gli account e assegna chi lo segue.'
            : 'Ora collega gli account del cliente.'}
        </Balloon>
      </div>
      <div className="relative mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={close} className="max-md:min-h-11 max-md:px-4">
          Ho capito
        </Button>
        <Link href="/chat" className={buttonClass('secondary', 'sm', 'max-md:min-h-11 max-md:px-4')}>
          Vai in Chat
        </Link>
      </div>
    </section>
  );
}
