'use client';

import {
  type FolderTemplate,
  type FolderTemplateNode,
  type MemberRole,
  MemberRole as MemberRoleSchema,
} from '@hq/core/browser';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  PageTitle,
  Panel,
  PanelHeader,
  PersonAvatar,
  Select,
  Sheet,
} from '@hq/ui';
import { Plus, Trash } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { DataSourcePanel } from '@/components/data-source-panel';
import { PushSettings } from '@/components/push-settings';
import { TeamTelegram } from '@/components/telegram/team-telegram';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { TeamMember, TeamSnapshot } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { eur, ROLE_HELP, ROLE_LABEL } from '@/lib/fmt';

export default function TeamPage() {
  const { workspaceId, workspace } = useApp();
  const q = useQuery(
    workspaceId,
    ['settings', 'presence', 'clients'],
    (d) => d.getTeam(workspaceId as string),
    [workspaceId],
  );
  return (
    <>
      <PageTitle
        title="Team e workspace"
        subtitle={`Persone, ruoli e regole di ${workspace?.name ?? 'questo workspace'}.`}
        color="#86eadb"
      />
      <Boundary q={q} errorTitle="Non riesco a caricare il team" skeleton={<SkeletonRows n={4} h="h-24" />}>
        {(t) => (
          <div className="flex flex-col gap-4">
            {!t.canManage ? (
              <p
                role="status"
                className="rounded-ink border border-line bg-surface-2 px-3 py-2 text-sm text-text-dim"
              >
                Solo il Capo può modificare team e impostazioni. Tu puoi consultarli.
              </p>
            ) : null}
            <Members t={t} />
            <PushSettings />
            <TeamTelegram isCapo={t.canManage} />
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <Settings t={t} />
              <FolderTemplatePanel t={t} />
            </div>
            <DataSourcePanel />
          </div>
        )}
      </Boundary>
    </>
  );
}

function Members({ t }: { t: TeamSnapshot }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('operatore');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<TeamMember | null>(null);

  async function invite() {
    if (!workspaceId) return;
    setBusy(true);
    setErr(null);
    try {
      await ds.inviteMember(workspaceId, email, role);
      toast(`Invito inviato a ${email}.`, 'ok');
      setEmail('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Invito non riuscito.');
    } finally {
      setBusy(false);
    }
  }
  async function changeRole(userId: string, r: MemberRole) {
    if (!workspaceId) return;
    try {
      await ds.setMemberRole(workspaceId, userId, r);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Cambio non riuscito.', 'error');
    }
  }

  return (
    <Panel>
      <PanelHeader title="Persone" aside={<span className="num">{t.members.length}</span>} />
      <ul className="flex flex-col divide-y divide-line px-4">
        {t.members.map((m) => (
          <li key={m.member.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <PersonAvatar
              name={m.member.displayName}
              color={m.member.avatarColor}
              size={36}
              online={m.online}
            />
            <div className="min-w-0 flex-1 basis-40">
              <p className="truncate text-sm font-semibold">{m.member.displayName}</p>
              <p className="truncate text-xs text-text-dim">{m.member.email}</p>
            </div>
            <div className="w-40">
              <label className="sr-only" htmlFor={`ruolo-${m.member.id}`}>
                Ruolo di {m.member.displayName}
              </label>
              <Select
                id={`ruolo-${m.member.id}`}
                value={m.member.role}
                disabled={!t.canManage}
                onChange={(e) => void changeRole(m.member.userId, e.target.value as MemberRole)}
                className="h-9 text-xs"
              >
                {MemberRoleSchema.options.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
            </div>
            <Button
              size="sm"
              className="w-44 shrink-0 justify-center"
              disabled={!t.canManage}
              onClick={() => setEditing(m)}
            >
              {m.assignedClientIds.length}{' '}
              {m.assignedClientIds.length === 1 ? 'cliente assegnato' : 'clienti assegnati'}
            </Button>
          </li>
        ))}
      </ul>
      {t.invites.length ? (
        <div className="border-t border-line px-4 py-3">
          <p className="mb-1.5 text-xs font-semibold text-text-dim">Inviti in attesa</p>
          <ul className="flex flex-col gap-1">
            {t.invites.map((i) => (
              <li key={i.email} className="flex items-center gap-2 text-sm">
                {i.email} <Badge>{ROLE_LABEL[i.role]}</Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <form
        noValidate
        className="grid gap-3 border-t-2 border-ink p-4 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-start"
        onSubmit={(e) => {
          e.preventDefault();
          void invite();
        }}
      >
        <Field label="Invita una persona" error={err} hint={ROLE_HELP[role]}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              type="email"
              placeholder="nome@agenzia.it"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={!t.canManage}
              aria-describedby={describedBy}
              aria-invalid={invalid}
            />
          )}
        </Field>
        <Field label="Ruolo">
          {({ id }) => (
            <Select
              id={id}
              value={role}
              onChange={(e) => setRole(e.target.value as MemberRole)}
              disabled={!t.canManage}
            >
              {MemberRoleSchema.options.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="sm:pt-[22px]">
          <Button type="submit" variant="primary" disabled={!t.canManage || busy || !email.trim()}>
            {busy ? <WorkOrb /> : null}
            Invita
          </Button>
        </div>
      </form>
      {editing ? <AssignSheet m={editing} t={t} onClose={() => setEditing(null)} /> : null}
    </Panel>
  );
}

function AssignSheet({ m, t, onClose }: { m: TeamMember; t: TeamSnapshot; onClose: () => void }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [sel, setSel] = useState<string[]>(m.assignedClientIds);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await ds.setAssignments(workspaceId, m.member.userId, sel);
      toast('Assegnazioni aggiornate.', 'ok');
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Clienti di ${m.member.displayName}`}
      description="Manager e Operatori scrivono solo sui clienti assegnati. Il Capo vede e fa tutto."
    >
      {t.clients.length === 0 ? (
        <EmptyState title="Nessun cliente" description="Aggiungi prima un cliente al workspace." />
      ) : (
        <ul className="flex flex-col gap-2">
          {t.clients.map((c) => (
            <li key={c.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ink border-2 border-ink bg-surface-2 px-3 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-signal)]"
                  checked={sel.includes(c.id)}
                  onChange={() =>
                    setSel((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]))
                  }
                />
                {c.name}
              </label>
            </li>
          ))}
        </ul>
      )}
      <Button variant="primary" onClick={save} disabled={busy}>
        {busy ? <WorkOrb /> : null}
        Salva le assegnazioni
      </Button>
    </Sheet>
  );
}

function Settings({ t }: { t: TeamSnapshot }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const s = t.settings;
  const [cap, setCap] = useState(String(s.monthlySpendCapEur));
  const [device, setDevice] = useState(s.preferredDeviceId ?? '');
  const [briefing, setBriefing] = useState(s.briefingTime);
  const [replies, setReplies] = useState(s.chatAgentReplies);
  const [mailbox, setMailbox] = useState(s.mailboxOwnerUserId ?? '');
  const [accounts, setAccounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      ['muapi', 'higgsfield', 'elevenlabs'].map((k) => [k, s.expectedAgencyAccounts[k]?.label ?? '']),
    ),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => setCap(String(s.monthlySpendCapEur)), [s.monthlySpendCapEur]);

  async function save() {
    const e: Record<string, string> = {};
    const n = Number(cap.replace(',', '.'));
    if (cap.trim() === '' || Number.isNaN(n) || n < 0) e.cap = 'Inserisci un importo in euro, zero o più.';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(briefing)) e.briefing = 'Usa il formato HH:MM, ad esempio 08:00.';
    setErrors(e);
    if (Object.keys(e).length || !workspaceId) return;
    setBusy(true);
    try {
      await ds.updateSettings(workspaceId, {
        monthlySpendCapEur: n,
        preferredDeviceId: device || null,
        briefingTime: briefing,
        chatAgentReplies: replies,
        mailboxOwnerUserId: mailbox || null,
        expectedAgencyAccounts: Object.fromEntries(
          Object.entries(accounts)
            .filter(([, v]) => v.trim())
            .map(([k, v]) => [k, { label: v.trim() }]),
        ),
      });
      toast('Impostazioni salvate.', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  const names: Record<string, string> = {
    muapi: 'MuAPI',
    higgsfield: 'Higgsfield',
    elevenlabs: 'ElevenLabs',
  };
  return (
    <Panel>
      <PanelHeader title="Spesa, account e computer" />
      <form
        noValidate
        className="flex flex-col gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field
          label="Tetto di spesa mensile (€)"
          error={errors.cap}
          hint={
            Number(cap) === 0
              ? 'Con 0 € ogni generazione a pagamento chiede conferma e mostra il costo.'
              : `Le immagini partono da sole entro ${eur(Number(cap) || 0)} al mese; i video chiedono sempre conferma.`
          }
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="decimal"
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              disabled={!t.canManage}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="max-w-40"
            />
          )}
        </Field>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-xs font-medium text-text-dim">
            Account d&rsquo;agenzia attesi (nome o email)
          </legend>
          {Object.keys(accounts).map((k) => (
            <Field key={k} label={names[k] ?? k}>
              {({ id }) => (
                <Input
                  id={id}
                  value={accounts[k] ?? ''}
                  placeholder="Non impostato"
                  disabled={!t.canManage}
                  onChange={(e) => setAccounts((a) => ({ ...a, [k]: e.target.value }))}
                />
              )}
            </Field>
          ))}
          <p className="text-xs text-text-faint">
            Se una persona collega un account diverso, la spia in Connessioni diventa gialla.
          </p>
        </fieldset>
        <Field
          label="Computer preferito per i job programmati"
          hint="Se è spento, li prende il primo computer del team con l'app aperta."
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              value={device}
              disabled={!t.canManage}
              onChange={(e) => setDevice(e.target.value)}
              aria-describedby={describedBy}
            >
              <option value="">Il primo computer online</option>
              {t.devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label="Proprietaria della casella Gmail"
          hint={
            mailbox
              ? 'Gli agenti di posta lavorano sul computer di questa persona.'
              : 'Finché non la indichi, Nina (Barry Allen) non si può lanciare: legge la casella di una persona precisa.'
          }
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              value={mailbox}
              disabled={!t.canManage}
              onChange={(e) => setMailbox(e.target.value)}
              aria-describedby={describedBy}
            >
              <option value="">Non indicata</option>
              {/* il database accetta solo chi opera nel workspace (non Viewer) */}
              {t.members
                .filter((m) => m.member.role !== 'viewer' || m.member.userId === mailbox)
                .map((m) => (
                  <option key={m.member.userId} value={m.member.userId}>
                    {m.member.displayName}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <Field label="Orario del briefing" error={errors.briefing}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              value={briefing}
              onChange={(e) => setBriefing(e.target.value)}
              disabled={!t.canManage}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="max-w-32"
            />
          )}
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--color-signal)]"
            checked={replies}
            disabled={!t.canManage}
            onChange={(e) => setReplies(e.target.checked)}
          />
          Risposte tra agenti in chat (modello leggero, senza strumenti, al massimo {s.chatRepliesPerHour}{' '}
          all&rsquo;ora)
        </label>
        <div>
          <Button type="submit" variant="primary" disabled={!t.canManage || busy}>
            {busy ? <WorkOrb /> : null}
            {busy ? 'Salvo…' : 'Salva le impostazioni'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

// ------------------------------------------------------------ template cartelle
type Node = FolderTemplateNode;
function update(nodes: Node[], path: number[], fn: (n: Node) => Node | null): Node[] {
  const [i, ...rest] = path;
  if (i == null) return nodes;
  return nodes.flatMap((n, idx) => {
    if (idx !== i) return [n];
    if (rest.length === 0) {
      const r = fn(n);
      return r ? [r] : [];
    }
    return [{ ...n, children: update(n.children ?? [], rest, fn) }];
  });
}

function FolderTemplatePanel({ t }: { t: TeamSnapshot }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [nodes, setNodes] = useState<Node[]>(t.settings.folderTemplate.folders);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(nodes) !== JSON.stringify(t.settings.folderTemplate.folders);

  const render = (list: Node[], path: number[]) => (
    <ul className={path.length ? 'ml-4 border-l border-line pl-3' : ''}>
      {list.map((n, i) => {
        const p = [...path, i];
        const key = p.join('-');
        return (
          <li key={key} className="py-1">
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`cartella-${key}`}>
                Nome della cartella
              </label>
              <Input
                id={`cartella-${key}`}
                value={n.name}
                disabled={!t.canManage}
                onChange={(e) => setNodes((s) => update(s, p, (x) => ({ ...x, name: e.target.value })))}
                className="h-8 flex-1 text-xs"
              />
              <button
                type="button"
                disabled={!t.canManage || path.length >= 2}
                aria-label={`Aggiungi una sottocartella a ${n.name}`}
                onClick={() =>
                  setNodes((s) =>
                    update(s, p, (x) => ({
                      ...x,
                      children: [...(x.children ?? []), { name: 'Nuova cartella' }],
                    })),
                  )
                }
                className="grid h-8 w-8 place-items-center rounded-ink text-text-dim max-md:h-11 max-md:w-11 hover:bg-surface-2 hover:text-text disabled:opacity-30"
              >
                <Plus size={14} aria-hidden />
              </button>
              <button
                type="button"
                disabled={!t.canManage}
                aria-label={`Elimina ${n.name} dal template`}
                onClick={() => setNodes((s) => update(s, p, () => null))}
                className="grid h-8 w-8 place-items-center rounded-ink text-text-dim max-md:h-11 max-md:w-11 hover:bg-surface-2 hover:text-bad disabled:opacity-30"
              >
                <Trash size={14} aria-hidden />
              </button>
            </div>
            {n.children?.length ? render(n.children, p) : null}
          </li>
        );
      })}
    </ul>
  );

  async function save() {
    if (!workspaceId) return;
    if (nodes.some((n) => !n.name.trim())) {
      toast('Ogni cartella deve avere un nome.', 'error');
      return;
    }
    setBusy(true);
    try {
      const folderTemplate: FolderTemplate = {
        version: t.settings.folderTemplate.version + 1,
        folders: nodes,
      };
      await ds.updateSettings(workspaceId, { folderTemplate });
      toast('Template salvato. Si applica ai clienti nuovi e al comando «Crea le cartelle mancanti».', 'ok');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <PanelHeader
        title="Template cartelle Drive"
        aside={<span>versione {t.settings.folderTemplate.version}</span>}
      />
      <div className="flex flex-col gap-3 p-4">
        <p className="text-xs text-text-dim">
          Le cartelle esistenti non vengono mai toccate né duplicate: il template aggiunge solo quelle che
          mancano.
        </p>
        {render(nodes, [])}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            disabled={!t.canManage}
            onClick={() => setNodes((s) => [...s, { name: 'Nuova cartella' }])}
          >
            <Plus size={14} aria-hidden /> Aggiungi una cartella
          </Button>
          <Button variant="primary" size="sm" disabled={!t.canManage || !dirty || busy} onClick={save}>
            {busy ? <WorkOrb /> : null}
            Salva il template
          </Button>
          {dirty ? (
            <button
              type="button"
              onClick={() => setNodes(t.settings.folderTemplate.folders)}
              className="text-xs text-text-dim underline underline-offset-4"
            >
              Annulla le modifiche
            </button>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
