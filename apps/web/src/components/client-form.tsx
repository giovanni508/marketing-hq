'use client';

import { AGENT_CATALOG, buildSectorTree, DEFAULT_ENABLED_AGENTS } from '@hq/core/browser';
import {
  Balloon,
  Button,
  buttonClass,
  EmptyState,
  Field,
  Input,
  Onomatopoeia,
  Panel,
  PanelHeader,
  Select,
  SpeedLines,
  Textarea,
} from '@hq/ui';
import { ArrowLeft, CaretRight } from '@phosphor-icons/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccountDiscoveryPanel } from '@/components/account-discovery';
import { Boundary, SkeletonRows } from '@/components/common';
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
function Where({ children }: { children: ReactNode }) {
  return (
    <details className="group text-xs text-text-dim">
      <summary className="inline-flex min-h-11 cursor-pointer select-none items-center gap-1 rounded-ink text-text-dim underline-offset-4 hover:text-text hover:underline md:min-h-8">
        <CaretRight size={12} className="transition-transform group-open:rotate-90" aria-hidden />
        Dove trovo questo codice?
      </summary>
      <p className="max-w-[60ch] pb-1 pl-4 leading-relaxed">{children}</p>
    </details>
  );
}

/** Il modulo "Nuovo cliente" (decisione 276): una pagina, quattro gruppi, tutto facoltativo tranne il nome. */
export function ClientForm() {
  const ds = useDataSource();
  const toast = useToast();
  const router = useRouter();
  const { workspaceId, role, session } = useApp();
  const [v, setV] = useState<ClientFormValues>(EMPTY_CLIENT_FORM);
  const [errors, setErrors] = useState<ClientFormErrors>({});
  const [busy, setBusy] = useState(false);
  const alertRef = useRef<HTMLParagraphElement>(null);

  const clients = useQuery(workspaceId, ['clients'], (d) => d.listClients(workspaceId as string), [
    workspaceId,
  ]);
  const sectors = useQuery(workspaceId, [], (d) => d.listSectors(workspaceId as string), [workspaceId]);
  const team = useQuery(workspaceId, ['settings'], (d) => d.getTeam(workspaceId as string), [workspaceId]);
  const tree = useMemo(() => buildSectorTree(sectors.data ?? []), [sectors.data]);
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
    if (f === 'form' || f === 'assignees') alertRef.current?.focus();
    else document.getElementById(fid(f))?.focus();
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
      toast(`${res.client.name} è nel team dei clienti.`, 'ok');
      router.push(`/clienti/${res.client.slug}?creato=${res.drive}`);
    } catch (e) {
      const x = explainCreateError(e instanceof Error ? e.message : '');
      setErrors({ [x.field]: x.message });
      firstError.current = x.field;
      if (x.field === 'form') toast(x.message, 'error');
      setBusy(false);
    }
  }

  const slugPreview = slugifyName(v.name);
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
          className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-4">
            {errors.form ? (
              <p
                ref={alertRef}
                tabIndex={-1}
                role="alert"
                className="rounded-ink border-2 border-bad/60 bg-[#2a1517] px-3 py-2.5 text-sm text-[#ffb4b3]"
              >
                {errors.form}
              </p>
            ) : null}

            <Panel>
              <PanelHeader title="Il cliente" aside="Solo il nome è obbligatorio" />
              <div className="grid gap-4 p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Field label="Nome del cliente" htmlFor={fid('name')} error={errors.name}>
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
                        onChange={(e) => set('name', e.target.value)}
                      />
                    )}
                  </Field>
                </div>
                <Field
                  label="Settore"
                  htmlFor={fid('sectorId')}
                  error={errors.sectorId}
                  hint="Puoi lasciarlo vuoto e definirlo dopo dalla scheda."
                >
                  {({ id, describedBy, invalid }) => (
                    <Select
                      id={id}
                      value={v.sectorId}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      onChange={(e) => set('sectorId', e.target.value)}
                    >
                      <option value="">Da definire</option>
                      {tree.map((root) => (
                        <optgroup key={root.id} label={root.name}>
                          <option value={root.id}>{root.name} (in generale)</option>
                          {root.children.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field
                  label="Indirizzo nell'app"
                  htmlFor={fid('slug')}
                  error={errors.slug}
                  hint={
                    v.slug.trim()
                      ? 'Lettere minuscole, numeri e trattini.'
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
                <div className="sm:col-span-2">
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
                <div className="sm:col-span-2">
                  <Field label="Sito del cliente" htmlFor={fid('website')} error={errors.website}>
                    {({ id, describedBy, invalid }) => (
                      <Input
                        id={id}
                        type="url"
                        inputMode="url"
                        value={v.website}
                        autoComplete="off"
                        placeholder="https://"
                        aria-describedby={describedBy}
                        aria-invalid={invalid}
                        onChange={(e) => set('website', e.target.value)}
                      />
                    )}
                  </Field>
                </div>
              </div>
            </Panel>

            <Panel>
              <PanelHeader title="Collegamenti ai servizi" aside="Facoltativi, si aggiungono anche dopo" />
              <div className="grid gap-x-4 gap-y-3 p-4 sm:grid-cols-2">
                {workspaceId ? (
                  <div className="sm:col-span-2">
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
            </Panel>

            <Panel>
              <PanelHeader title="Cartelle del cliente" aside="Facoltative" />
              <div className="grid gap-x-4 gap-y-3 p-4 sm:grid-cols-2">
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
                  <Where>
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
                  <Where>
                    Scrivi il percorso come lo vedi in Dropbox, partendo da «/». Maiuscole e minuscole non
                    contano: lo metto io in minuscolo.
                  </Where>
                </div>
              </div>
            </Panel>

            <Panel>
              <PanelHeader title="Chi lo segue" />
              <div className="p-4">
                {isCapo ? (
                  <fieldset aria-describedby={errors.assignees ? fid('assignees') : undefined}>
                    <legend className="mb-2 text-xs font-medium text-text-dim">
                      Assegna il cliente (Manager e Operatori scrivono solo sui clienti assegnati)
                    </legend>
                    {team.data ? (
                      memberChoices.length ? (
                        <ul className="grid gap-2 sm:grid-cols-2">
                          {memberChoices.map((m) => (
                            <li key={m.member.userId}>
                              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ink border-2 border-ink bg-surface-2 px-3 text-sm">
                                <input
                                  type="checkbox"
                                  className="h-4 w-4 accent-[var(--color-signal)]"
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
                        <p className="text-sm text-text-dim">
                          Non ci sono ancora altre persone da assegnare.
                        </p>
                      )
                    ) : (
                      <p className="text-sm text-text-faint">Carico le persone…</p>
                    )}
                    {errors.assignees ? (
                      <p id={fid('assignees')} role="alert" className="mt-2 text-xs text-bad">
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
              </div>
            </Panel>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="primary" size="lg" disabled={busy} className="max-md:w-full">
                {busy ? <WorkOrb /> : null}
                {busy ? 'Creo il cliente…' : 'Crea il cliente'}
              </Button>
              <Link href="/clienti" className={buttonClass('ghost', 'lg', 'max-md:w-full')}>
                <ArrowLeft size={16} aria-hidden />
                Annulla
              </Link>
            </div>
          </div>

          <aside aria-labelledby="dopo-titolo" className="xl:sticky xl:top-4">
            <Panel tone>
              <PanelHeader id="dopo-titolo" title="Cosa succede quando premi Crea" />
              <ol className="flex flex-col gap-3 p-4 text-sm leading-relaxed text-text-dim">
                <li>
                  <span className="font-semibold text-text">Gli agenti di base si accendono.</span>{' '}
                  {DEFAULT_ENABLED_AGENTS.map(nameOf).join(', ')}. Gli altri restano spenti e li accendi tu
                  dalla scheda del cliente.
                </li>
                <li>
                  <span className="font-semibold text-text">Nasce il canale di chat del cliente.</span> Lo
                  trovi in Chat, accanto a #squadra.
                </li>
                <li>
                  <span className="font-semibold text-text">Le cartelle di Drive.</span>{' '}
                  {simulated
                    ? 'Se hai indicato la cartella, creo subito le sottocartelle del modello.'
                    : 'Se hai indicato la cartella, le sottocartelle del modello le crea un computer con Drive collegato, appena ce n\u2019è uno acceso.'}
                </li>
                <li>
                  <span className="font-semibold text-text">Il cliente parte «in onboarding».</span> È lo
                  stato dei clienti appena creati: lo vedi nella lista e nella scheda.
                </li>
              </ol>
            </Panel>
          </aside>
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
  const [state, setState] = useState<string | null>(null);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('creato');
    if (p) setState(p);
  }, []);
  if (!state) return null;
  const on = d.agents.filter((a) => a.enabled).map((a) => a.entry.name);
  const drive: Record<string, string> = {
    none: 'Nessuna cartella Drive indicata: collegala dal pannello Drive qui sotto.',
    done: 'Le sottocartelle di Drive sono pronte.',
    queued:
      'La struttura di Drive è in coda: la crea un computer con Drive collegato, appena ce n\u2019è uno acceso. Se dopo 15 minuti non c\u2019è ancora, collega Drive sul tuo computer e riprova da «Crea struttura».',
    failed:
      'Il cliente c\u2019è, ma non sono riuscito a creare le sottocartelle di Drive: premi «Crea struttura» nel pannello Drive.',
  };
  function close() {
    setState(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('creato');
    window.history.replaceState(null, '', url.pathname + url.search);
  }
  return (
    <section
      aria-label="Cliente creato"
      className="ink-panel tone relative mb-5 overflow-hidden p-4 pr-5 sm:p-5"
    >
      <SpeedLines burst color="var(--color-signal)" x="12%" y="40%" />
      <div className="relative flex flex-wrap items-start gap-x-5 gap-y-3">
        <Onomatopoeia className="text-3xl">PAM!</Onomatopoeia>
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="font-display text-xl leading-tight">{d.client.name} è pronto</h2>
          <ul className="mt-2 flex max-w-[70ch] flex-col gap-1.5 text-sm text-text-dim">
            <li>
              Agenti accesi di default:{' '}
              <span className="text-text">{on.length ? on.join(', ') : 'nessuno'}</span>. Gli altri si
              accendono dalla sezione Agenti.
            </li>
            <li>Il canale di chat del cliente c&apos;è già, in Chat accanto a #squadra.</li>
            <li>{drive[state] ?? drive.none}</li>
          </ul>
        </div>
        <Balloon className="hidden max-w-56 sm:block" tail>
          Ora collega gli account e assegna chi lo segue.
        </Balloon>
      </div>
      <div className="relative mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={close} className="max-md:min-h-11 max-md:px-4">
          Ho capito
        </Button>
        <Link href="/chat" className={buttonClass('secondary', 'sm', 'max-md:min-h-11 max-md:px-4')}>
          Vai in Chat
        </Link>
      </div>
    </section>
  );
}
