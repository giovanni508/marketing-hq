'use client';

import type { MemberRole } from '@hq/core/browser';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Panel,
  PanelHeader,
  Select,
  Sheet,
  Textarea,
} from '@hq/ui';
import { Copy, Plus } from '@phosphor-icons/react';
import { useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { AgencySummary, NewAgencyResult, PlatformAuditAction, PlatformAuditEntry } from '@/data/types';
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
  const { session } = useApp();
  const admin = session?.platformAdmin === true;
  const q = useQuery(null, [], (d) => (admin ? d.listAgencies() : Promise.resolve([])), [admin]);
  const audit = useQuery(null, [], (d) => (admin ? d.listPlatformAudit() : Promise.resolve([])), [admin]);
  const [creating, setCreating] = useState(false);
  const [suspending, setSuspending] = useState<AgencySummary | null>(null);
  const [joining, setJoining] = useState<AgencySummary | null>(null);

  if (!admin)
    return (
      <>
        <PageTitle title="Agenzie" subtitle="Gestione della piattaforma." color="#f1b855" />
        <EmptyState
          title="Pagina riservata"
          description="Le agenzie le gestisce solo il gestore della piattaforma."
        />
      </>
    );

  const refresh = () => {
    q.reload();
    audit.reload();
  };

  return (
    <>
      <PageTitle
        title="Agenzie"
        subtitle="Ogni agenzia è un ambiente separato. Qui vedi solo i dati di servizio: mai clienti, bozze, chat o costi."
        color="#f1b855"
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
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
          {(list) => (
            <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {list.map((a) => (
                <AgencyCard
                  key={a.id}
                  a={a}
                  onSuspend={() => setSuspending(a)}
                  onJoin={() => setJoining(a)}
                  onChanged={refresh}
                />
              ))}
            </ul>
          )}
        </Boundary>
        <AuditPanel q={audit} />
      </div>
      {creating ? (
        <CreateSheet
          onClose={() => {
            setCreating(false);
            refresh();
          }}
        />
      ) : null}
      {suspending ? (
        <SuspendSheet
          a={suspending}
          onClose={() => {
            setSuspending(null);
            refresh();
          }}
        />
      ) : null}
      {joining ? (
        <JoinSheet
          a={joining}
          onClose={() => {
            setJoining(null);
            refresh();
          }}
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

function AgencyCard({
  a,
  onSuspend,
  onJoin,
  onChanged,
}: {
  a: AgencySummary;
  onSuspend: () => void;
  onJoin: () => void;
  onChanged: () => void;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const suspended = a.status === 'suspended';
  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    try {
      await fn();
      toast(ok, 'ok');
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Operazione non riuscita.', 'error');
    } finally {
      setBusy(false);
    }
  }
  const now = new Date();
  return (
    <li>
      <Panel>
        <PanelHeader
          title={a.name}
          aside={suspended ? <Badge color="#e5484d">Sospesa</Badge> : <Badge color="#4cc38a">Attiva</Badge>}
        />
        <div className="flex flex-col gap-3 px-4 pb-4">
          <p className="text-xs text-text-dim">
            {a.slug} · creata il {dateShort(a.createdAt)}
            {a.iAmMember ? ' · sei membro' : ''}
          </p>
          {suspended ? (
            <p role="status" className="rounded-ink border border-bad px-3 py-2 text-sm">
              Sospesa{a.suspendedReason ? `: ${a.suspendedReason}.` : '.'} I dati restano; nessuno può
              entrare.
            </p>
          ) : null}
          <dl className="grid grid-cols-3 gap-3 sm:grid-cols-6">
            <Fact label="Membri" value={a.members} />
            <Fact label="Clienti" value={a.clients} />
            <Fact label="Inviti aperti" value={a.pendingInvites} />
            <Fact label="Computer accesi" value={a.devicesOnline} />
            <Fact label="Ultimo accesso" value={a.lastSignInAt ? relTime(a.lastSignInAt, now) : 'mai'} />
            <Fact label="Ultima attività" value={a.lastActivityAt ? relTime(a.lastActivityAt, now) : 'mai'} />
          </dl>
          <p className="text-xs text-text-dim">
            Capo: {a.capoEmails.length ? a.capoEmails.join(', ') : 'nessuno ancora (invito in attesa)'}
          </p>
          <div className="flex flex-wrap gap-2">
            {suspended ? (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(() => ds.setAgencyStatus(a.id, 'active', null), `${a.name} riattivata.`)
                }
              >
                {busy ? <WorkOrb /> : null}
                Riattiva
              </Button>
            ) : (
              <Button disabled={busy} onClick={onSuspend}>
                Sospendi
              </Button>
            )}
            {a.iAmMember ? (
              <Button
                disabled={busy}
                onClick={() => void run(() => ds.leaveAgency(a.id), `Sei uscito da ${a.name}.`)}
              >
                Esci dall’agenzia
              </Button>
            ) : (
              <Button disabled={busy} onClick={onJoin}>
                Entra come…
              </Button>
            )}
          </div>
        </div>
      </Panel>
    </li>
  );
}

function CreateSheet({ onClose }: { onClose: () => void }) {
  const ds = useDataSource();
  const [name, setName] = useState('');
  const [forOthers, setForOthers] = useState(false);
  const [capoEmail, setCapoEmail] = useState('');
  const [capoName, setCapoName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<NewAgencyResult | null>(null);
  const toast = useToast();

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      setDone(
        await ds.createAgency({
          name,
          ...(forOthers ? { capoEmail, ...(capoName.trim() ? { capoName } : {}) } : {}),
        }),
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Creazione non riuscita.');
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
      open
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
            <p className="text-sm">Ne sei il Capo: la trovi nel selettore dei workspace.</p>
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
          <Field label="Nome dell’agenzia" error={err}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                value={name}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
                aria-describedby={describedBy}
                aria-invalid={invalid}
              />
            )}
          </Field>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ink border-2 border-ink bg-surface-2 px-3 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--color-signal)]"
              checked={forOthers}
              onChange={(e) => setForOthers(e.target.checked)}
            />
            È l’agenzia di un’altra persona (la invito come Capo)
          </label>
          {forOthers ? (
            <>
              <Field label="Email del Capo" hint="Non diventi membro dell’agenzia: non vedrai i suoi dati.">
                {({ id }) => (
                  <Input
                    id={id}
                    type="email"
                    placeholder="nome@agenzia.it"
                    value={capoEmail}
                    onChange={(e) => setCapoEmail(e.target.value)}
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
          <Button
            type="submit"
            variant="primary"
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

function SuspendSheet({ a, onClose }: { a: AgencySummary; onClose: () => void }) {
  const ds = useDataSource();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await ds.setAgencyStatus(a.id, 'suspended', reason.trim() || null);
      toast(`${a.name} sospesa.`, 'ok');
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Sospensione non riuscita.', 'error');
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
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
        <Button variant="primary" disabled={busy} onClick={() => void go()}>
          {busy ? <WorkOrb /> : null}
          Sospendi
        </Button>
        <Button onClick={onClose}>Annulla</Button>
      </div>
    </Sheet>
  );
}

function JoinSheet({ a, onClose }: { a: AgencySummary; onClose: () => void }) {
  const ds = useDataSource();
  const toast = useToast();
  const [role, setRole] = useState<MemberRole>('viewer');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      await ds.joinAgency(a.id, role);
      toast(`Sei entrato in ${a.name} come ${ROLE_LABEL[role]}.`, 'ok');
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a entrare.', 'error');
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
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
        <Button variant="primary" disabled={busy} onClick={() => void go()}>
          {busy ? <WorkOrb /> : null}
          Entra
        </Button>
        <Button onClick={onClose}>Annulla</Button>
      </div>
    </Sheet>
  );
}

function AuditPanel({ q }: { q: ReturnType<typeof useQuery<PlatformAuditEntry[]>> }) {
  return (
    <Panel>
      <PanelHeader title="Registro delle azioni" aside={<span className="num">{q.data?.length ?? 0}</span>} />
      <Boundary
        q={q}
        errorTitle="Non riesco a caricare il registro"
        skeleton={<SkeletonRows n={3} h="h-8" />}
      >
        {(rows) =>
          rows.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-text-dim">Ancora nessuna azione.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line px-4">
              {rows.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="num w-36 shrink-0 text-xs text-text-dim">{dateTime(e.at)}</span>
                  <span className="font-medium">{AUDIT_LABEL[e.action] ?? e.action}</span>
                  <span className="text-text-dim">
                    {e.workspaceName ?? 'agenzia eliminata'}
                    {e.targetEmail ? ` · ${e.targetEmail}` : ''}
                    {typeof e.detail.reason === 'string' && e.detail.reason ? ` · “${e.detail.reason}”` : ''}
                    {typeof e.detail.role === 'string' ? ` · come ${e.detail.role}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )
        }
      </Boundary>
    </Panel>
  );
}
