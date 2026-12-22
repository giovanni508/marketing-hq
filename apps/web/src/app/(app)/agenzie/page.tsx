'use client';

import type { MemberRole } from '@hq/core/browser';
import { Badge, Button, EmptyState, Field, Input, PageTitle, Select, Sheet, Textarea } from '@hq/ui';
import { CaretDown, Copy, Plus } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { ConfirmButton } from '@/components/telegram/confirm-button';
import { useToast } from '@/components/toast';
import { useSheet } from '@/components/use-sheet';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import {
  type AgencySummary,
  DataError,
  type NewAgencyResult,
  type PlatformAuditAction,
  type PlatformAuditEntry,
} from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateShort, dateTime, ROLE_LABEL, relTime } from '@/lib/fmt';

const AUDIT_LABEL: Record<PlatformAuditAction, string> = {
  'workspace.created': 'Agenzia creata',
  'workspace.suspended': 'Agenzia sospesa',
  'workspace.reactivated': 'Agenzia riattivata',
  'workspace.joined': 'Entrato per assistenza',
  'workspace.left': 'Uscito dall’agenzia',
  'capo.invited': 'Capo invitato',
};

const ASSIST_ROLES: MemberRole[] = ['viewer', 'operatore', 'manager', 'capo'];

export default function AgenziePage() {
  const { session, retry } = useApp();
  const admin = session?.platformAdmin === true;
  const q = useQuery(null, [], (d) => (admin ? d.listAgencies() : Promise.resolve([])), [admin]);
  const audit = useQuery(null, [], (d) => (admin ? d.listPlatformAudit() : Promise.resolve([])), [admin]);
  const create = useSheet<true>();
  const suspend = useSheet<AgencySummary>();
  const join = useSheet<AgencySummary>();

  if (!admin)
    return (
      <>
        <PageTitle title="Agenzie" subtitle="Gestione della piattaforma." />
        <EmptyState
          title="Pagina riservata"
          description="Le agenzie le gestisce solo il gestore della piattaforma."
        />
      </>
    );

  /** Dopo ogni azione si rilegge in silenzio, elenco e registro (decisione 442). */
  const changed = async () => {
    await Promise.all([q.refresh(), audit.refresh()]);
  };
  /** Cambiano anche le mie agenzie: si rilegge pure il menu in alto da cui si passa dall'una all'altra. */
  const mineChanged = async () => {
    retry();
    await changed();
  };

  return (
    <>
      <PageTitle
        title="Agenzie"
        subtitle="Ogni agenzia è separata dalle altre. Qui vedi solo i dati di servizio: mai clienti, bozze, chat o costi."
        actions={
          <Button
            variant="primary"
            className="max-md:h-11"
            onClick={(e) => create.show(true, e.currentTarget)}
          >
            <Plus size={16} aria-hidden /> Nuova agenzia
          </Button>
        }
      />
      <div className="flex flex-col gap-4">
        <Boundary
          q={q}
          errorTitle="Non riesco a caricare le agenzie"
          skeleton={<SkeletonRows n={2} h="h-32" />}
        >
          {(list) =>
            list.length === 0 ? (
              <EmptyState
                title="Nessuna agenzia"
                description="Crea la prima con «Nuova agenzia»: ognuna ha i suoi clienti e il suo team."
              />
            ) : (
              <ul className="divide-y divide-line rounded-card border border-line bg-surface-3/15">
                {list.map((a) => (
                  <AgencyRow
                    key={a.id}
                    a={a}
                    onSuspend={(from) => suspend.show(a, from)}
                    onJoin={(from) => join.show(a, from)}
                    onChanged={changed}
                    onLeft={mineChanged}
                  />
                ))}
              </ul>
            )
          }
        </Boundary>
        <AuditPanel q={audit} />
      </div>
      {create.item ? (
        <CreateSheet
          key={create.turn}
          open={create.open}
          onClose={create.close}
          onCreated={(mine) => void (mine ? mineChanged() : changed())}
        />
      ) : null}
      {suspend.item ? (
        <SuspendSheet
          key={`s${suspend.turn}`}
          a={suspend.item}
          open={suspend.open}
          onClose={suspend.close}
          onChanged={changed}
        />
      ) : null}
      {join.item ? (
        <JoinSheet
          key={`j${join.turn}`}
          a={join.item}
          open={join.open}
          onClose={join.close}
          onChanged={mineChanged}
        />
      ) : null}
    </>
  );
}

function Fact({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="text-[11px] text-text-dim">{label}</dt>
      <dd className="num text-sm font-semibold">{value}</dd>
    </div>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function AgencyRow({
  a,
  onSuspend,
  onJoin,
  onChanged,
  onLeft,
}: {
  a: AgencySummary;
  onSuspend: (from: HTMLElement) => void;
  onJoin: (from: HTMLElement) => void;
  onChanged: () => Promise<void>;
  onLeft: () => Promise<void>;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const status = useRef<HTMLButtonElement>(null);
  const suspended = a.status === 'suspended';
  // il motivo lo scrive una persona, spesso già con il suo punto
  const reason = a.suspendedReason?.trim().replace(/[.\s]+$/, '');
  async function run(fn: () => Promise<void>, ok: string, after: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
      toast(ok, 'ok');
      await after();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Operazione non riuscita.', 'error');
    } finally {
      setBusy(false);
    }
  }
  const now = new Date();
  const action = 'max-md:h-11';
  return (
    <li className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg leading-tight [overflow-wrap:anywhere]">{a.name}</h2>
            {suspended ? (
              <Badge color="var(--color-bad)">Sospesa</Badge>
            ) : (
              <Badge color="var(--color-ok)">Attiva</Badge>
            )}
            {a.iAmMember ? <Badge>Sei membro</Badge> : null}
          </div>
          <p className="mt-0.5 text-[13px] text-text-dim [overflow-wrap:anywhere]">
            Capo: {a.capoEmails.length ? a.capoEmails.join(', ') : 'nessuno ancora (invito in attesa)'}
          </p>
          <p className="num text-[13px] text-text-dim">
            {count(a.members, 'persona', 'persone')}, {count(a.clients, 'cliente', 'clienti')}, ultima
            attività {a.lastActivityAt ? relTime(a.lastActivityAt, now) : 'mai'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {a.iAmMember ? (
            // senza chiedere, un clic di troppo toglierebbe a chi gestisce la propria agenzia
            <ConfirmButton
              variant="secondary"
              className={action}
              disabled={busy}
              label="Esci dall’agenzia"
              question={`Esci da ${a.name}?`}
              confirmLabel="Sì, esci"
              onConfirm={() => run(() => ds.leaveAgency(a.id), `Sei uscito da ${a.name}.`, onLeft)}
            />
          ) : (
            <Button size="sm" className={action} disabled={busy} onClick={(e) => onJoin(e.currentTarget)}>
              Entra come…
            </Button>
          )}
          {suspended ? (
            <Button
              ref={status}
              size="sm"
              className={action}
              busy={busy}
              onClick={async () => {
                await run(() => ds.setAgencyStatus(a.id, 'active', null), `${a.name} riattivata.`, onChanged);
                // mentre lavorava era spento e il fuoco si è perso: ci torna
                requestAnimationFrame(() => status.current?.focus({ preventScroll: true }));
              }}
            >
              Riattiva
            </Button>
          ) : (
            <Button
              ref={status}
              size="sm"
              variant="ghost"
              className={action}
              disabled={busy}
              onClick={(e) => onSuspend(e.currentTarget)}
            >
              Sospendi
            </Button>
          )}
        </div>
      </div>
      {suspended ? (
        <p role="status" className="mt-2 rounded-ctl bg-bad-surface px-3 py-2 text-sm text-bad-text">
          Sospesa{reason ? `: ${reason}.` : '.'} I dati restano; nessuno può entrare.
        </p>
      ) : null}
      <details className="group">
        <summary className="flex min-h-9 w-fit cursor-pointer select-none items-center gap-2 text-[13px] text-text-dim hover:text-text max-md:min-h-11">
          <CaretDown
            size={13}
            aria-hidden
            className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
          Altri dati
        </summary>
        <dl className="grid grid-cols-2 gap-3 pt-1 @xl:grid-cols-3 @3xl:grid-cols-5">
          <Fact label="Indirizzo breve" value={a.slug} />
          <Fact label="Creata il" value={dateShort(a.createdAt)} />
          <Fact label="Inviti aperti" value={a.pendingInvites} />
          <Fact label="Computer accesi" value={a.devicesOnline} />
          <Fact label="Ultimo accesso" value={a.lastSignInAt ? relTime(a.lastSignInAt, now) : 'mai'} />
        </dl>
      </details>
    </li>
  );
}

function CreateSheet({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** `mine`: ne sono il Capo, quindi compare tra le mie agenzie. */
  onCreated: (mine: boolean) => void;
}) {
  const ds = useDataSource();
  const [name, setName] = useState('');
  const [forOthers, setForOthers] = useState(false);
  const [capoEmail, setCapoEmail] = useState('');
  const [capoName, setCapoName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ on: 'name' | 'email' | 'form'; text: string } | null>(null);
  const [done, setDone] = useState<NewAgencyResult | null>(null);
  const toast = useToast();
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const errorOn = (k: 'name' | 'email') => (err?.on === k ? err.text : null);

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const r = await ds.createAgency({
        name,
        ...(forOthers ? { capoEmail, ...(capoName.trim() ? { capoName } : {}) } : {}),
      });
      setDone(r);
      onCreated(!r.invite);
    } catch (e) {
      const text = e instanceof Error ? e.message : 'Creazione non riuscita.';
      // il motivo compare sotto al campo da correggere; se il campo non c'entra (per esempio la rete), vicino al pulsante
      const refused = e instanceof DataError && (e.code === 'invalid' || e.code === 'conflict');
      const on = !refused ? 'form' : forOthers && /email/i.test(text) ? 'email' : 'name';
      setErr({ on, text });
      if (on === 'name') nameRef.current?.focus();
      if (on === 'email') emailRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Testo copiato.', 'ok');
    } catch {
      toast('Non riesco a copiare: selezionalo a mano.', 'error');
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={done ? `${done.agency.name} è pronta` : 'Nuova agenzia'}
      description="Un ambiente separato, con i suoi clienti e il suo team. Il catalogo degli agenti è lo stesso delle altre."
    >
      {done ? (
        <div className="flex flex-col gap-3">
          {done.invite ? (
            <>
              <p className="text-sm">
                {done.invite.emailSent
                  ? `Ho mandato l’invito a ${done.invite.email}.`
                  : `L’invito a ${done.invite.email} è registrato, ma l’email non parte da sola.`}{' '}
                Se serve, copia il testo e mandalo tu:
              </p>
              <Textarea readOnly rows={6} value={done.invite.text} aria-label="Testo dell’invito" />
              <Button onClick={() => void copy(done.invite?.text ?? '')}>
                <Copy size={16} aria-hidden /> Copia il testo
              </Button>
            </>
          ) : (
            <p className="text-sm">
              Ne sei il Capo. Per entrarci, sceglila in alto a sinistra, dove c’è il nome dell’agenzia.
            </p>
          )}
          <Button variant="primary" onClick={onClose}>
            Fatto
          </Button>
        </div>
      ) : (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Field label="Nome dell’agenzia" error={errorOn('name')}>
            {({ id, describedBy, invalid }) => (
              <Input
                ref={nameRef}
                id={id}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl border border-line bg-surface-2 px-3 text-sm">
            <input type="checkbox" checked={forOthers} onChange={(e) => setForOthers(e.target.checked)} />È
            l’agenzia di un’altra persona (la invito come Capo)
          </label>
          {forOthers ? (
            <>
              <Field
                label="Email del Capo"
                error={errorOn('email')}
                hint="Non diventi membro dell’agenzia: non vedrai i suoi dati."
              >
                {({ id, describedBy, invalid }) => (
                  <Input
                    ref={emailRef}
                    id={id}
                    type="email"
                    placeholder="nome@agenzia.it"
                    value={capoEmail}
                    onChange={(e) => setCapoEmail(e.target.value)}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                  />
                )}
              </Field>
              <Field label="Nome del Capo (facoltativo)">
                {({ id }) => <Input id={id} value={capoName} onChange={(e) => setCapoName(e.target.value)} />}
              </Field>
            </>
          ) : (
            <p className="text-xs text-text-dim">
              Ne diventi il Capo, come per “Giovanni” e “Sales Process”.
            </p>
          )}
          {err?.on === 'form' ? (
            <p role="alert" className="text-sm text-bad-text">
              {err.text}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            className="max-md:h-11"
            disabled={busy || !name.trim() || (forOthers && !capoEmail.trim())}
          >
            {busy ? <WorkOrb /> : null}
            Crea agenzia
          </Button>
        </form>
      )}
    </Sheet>
  );
}

interface ActionSheet {
  a: AgencySummary;
  open: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

function SuspendSheet({ a, open, onClose, onChanged }: ActionSheet) {
  const ds = useDataSource();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await ds.setAgencyStatus(a.id, 'suspended', reason.trim() || null);
      toast(`${a.name} sospesa.`, 'ok');
      await onChanged();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sospensione non riuscita.', 'error');
      setBusy(false);
    }
  }
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Sospendere ${a.name}?`}
      description="Subito nessuno può più leggere, scrivere o far lavorare i computer di questa agenzia, e il bot Telegram si ferma. I dati restano; puoi riattivarla quando vuoi."
    >
      <Field label="Motivo (lo vedono i membri)">
        {({ id }) => (
          <Input id={id} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        )}
      </Field>
      <div className="flex gap-2">
        <Button variant="danger" className="max-md:h-11" disabled={busy} onClick={() => void go()}>
          {busy ? <WorkOrb /> : null}
          Sospendi
        </Button>
        <Button className="max-md:h-11" onClick={onClose}>
          Annulla
        </Button>
      </div>
    </Sheet>
  );
}

function JoinSheet({ a, open, onClose, onChanged }: ActionSheet) {
  const ds = useDataSource();
  const toast = useToast();
  const [role, setRole] = useState<MemberRole>('viewer');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await ds.joinAgency(a.id, role);
      toast(`Sei entrato in ${a.name} come ${ROLE_LABEL[role]}.`, 'ok');
      await onChanged();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a entrare.', 'error');
      setBusy(false);
    }
  }
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Entrare in ${a.name}`}
      description="Diventi un membro esplicito dell’agenzia, per assistenza. Resta traccia nel registro e nel feed dell’agenzia, che lo vede: “Il gestore della piattaforma è entrato come…”. Quando hai finito, esci."
    >
      <Field label="Ruolo">
        {({ id }) => (
          <Select id={id} value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
            {ASSIST_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="flex gap-2">
        <Button variant="primary" className="max-md:h-11" disabled={busy} onClick={() => void go()}>
          {busy ? <WorkOrb /> : null}
          Entra
        </Button>
        <Button className="max-md:h-11" onClick={onClose}>
          Annulla
        </Button>
      </div>
    </Sheet>
  );
}

function AuditPanel({ q }: { q: ReturnType<typeof useQuery<PlatformAuditEntry[]>> }) {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer select-none items-center gap-2 text-sm text-text-dim hover:text-text">
        <CaretDown
          size={14}
          aria-hidden
          className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
        Registro delle azioni {q.data ? <span className="num">({q.data.length})</span> : null}
      </summary>
      <Boundary
        q={q}
        errorTitle="Non riesco a caricare il registro"
        skeleton={<SkeletonRows n={3} h="h-8" />}
      >
        {(rows) =>
          rows.length === 0 ? (
            <p className="text-sm text-text-dim">Ancora nessuna azione.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {rows.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="num w-36 shrink-0 text-xs text-text-dim">{dateTime(e.at)}</span>
                  <span className="font-medium">{AUDIT_LABEL[e.action] ?? e.action}</span>
                  <span className="text-text-dim">
                    {e.workspaceName ?? 'agenzia eliminata'}
                    {e.targetEmail ? `, ${e.targetEmail}` : ''}
                    {typeof e.detail.reason === 'string' && e.detail.reason ? `, “${e.detail.reason}”` : ''}
                    {typeof e.detail.role === 'string'
                      ? `, come ${ROLE_LABEL[e.detail.role as MemberRole] ?? e.detail.role}`
                      : ''}
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Boundary>
    </details>
  );
}
