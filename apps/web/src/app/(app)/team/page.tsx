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
  TabPanel,
  Tabs,
} from '@hq/ui';
import { Copy, Plus, Trash } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { DataSourcePanel } from '@/components/data-source-panel';
import { DriveClientPanel } from '@/components/drive-client-panel';
import { AutomationsPanel } from '@/components/lavori-automatici';
import { PushSettings } from '@/components/push-settings';
import { SalariesPanel } from '@/components/stipendi';
import { ConfirmButton } from '@/components/telegram/confirm-button';
import { TeamTelegram } from '@/components/telegram/team-telegram';
import { useToast } from '@/components/toast';
import { useSheet } from '@/components/use-sheet';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { InviteView, TeamMember, TeamSnapshot } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { eur, ROLE_HELP, ROLE_LABEL } from '@/lib/fmt';
import { useNow, useReducedMotion } from '@/lib/hooks';
import { inviteExpiry, inviteMessage } from '@/lib/invite-text';
import { FOLDER_NAME_MAX, firstUnnamed, updateFolder } from './cartelle';

const SECTIONS = [
  { value: 'persone', label: 'Persone' },
  { value: 'avvisi', label: 'Notifiche e Telegram' },
  { value: 'agenzia', label: 'Agenzia' },
];

export default function TeamPage() {
  const { workspaceId, workspace } = useApp();
  const [tab, setTab] = useState('persone');
  // `/team#avvisi` e `/team#agenzia` aprono direttamente quella scheda; `#google-drive`, `#lavori-a-orario` e
  // `#stipendi` i loro riquadri in Agenzia
  useEffect(() => {
    const asked = window.location.hash.slice(1);
    if (['google-drive', 'lavori-a-orario', 'stipendi'].includes(asked)) setTab('agenzia');
    else if (SECTIONS.some((x) => x.value === asked)) setTab(asked);
  }, []);
  const q = useQuery(
    workspaceId,
    ['settings', 'presence', 'clients'],
    (d) => d.getTeam(workspaceId as string),
    [workspaceId],
  );
  // le schede restano montate: cambiare scheda non butta via ciò che si stava scrivendo
  const panel = 'flex flex-col gap-4 outline-none data-[state=inactive]:hidden';
  return (
    <>
      <PageTitle title="Team" subtitle={`Chi lavora in ${workspace?.name ?? 'questo workspace'}.`} />
      <Boundary q={q} errorTitle="Non riesco a caricare il team" skeleton={<SkeletonRows n={4} h="h-20" />}>
        {(t) => (
          <Tabs label="Sezioni del team" value={tab} onValueChange={setTab} tabs={SECTIONS}>
            {/* notifiche e Telegram sono della persona: quelli li cambia chiunque */}
            {!t.canManage && tab !== 'avvisi' ? (
              <p role="status" className="mb-4 text-sm text-text-dim">
                Solo il Capo può modificare team e impostazioni. Tu puoi consultarli.
              </p>
            ) : null}
            <TabPanel value="persone" forceMount className={panel}>
              <Members t={t} onChanged={q.refresh} />
            </TabPanel>
            <TabPanel value="avvisi" forceMount className={panel}>
              <PushSettings />
              <TeamTelegram isCapo={t.canManage} />
            </TabPanel>
            <TabPanel value="agenzia" forceMount className={panel}>
              <AutomationsPanel />
              <div className="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-2">
                {t.canManage ? (
                  <div className="flex min-w-0 flex-col gap-4">
                    <Settings t={t} onChanged={q.refresh} />
                    <SalariesPanel settings={t.settings} onChanged={q.refresh} />
                  </div>
                ) : (
                  <SettingsFacts t={t} />
                )}
                <FolderTemplatePanel t={t} onChanged={q.refresh} />
              </div>
              <DriveClientPanel />
              <DataSourcePanel />
            </TabPanel>
          </Tabs>
        )}
      </Boundary>
    </>
  );
}

/** Rilegge il team dopo un salvataggio, senza aspettare il tempo reale (decisione 442). */
type Changed = () => Promise<boolean>;

function Members({ t, onChanged }: { t: TeamSnapshot; onChanged: Changed }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId, workspace } = useApp();
  const [email, setEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [role, setRole] = useState<MemberRole>('operatore');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const assign = useSheet<TeamMember>();
  /** L'invito appena fatto: il testo da mandare a mano (HQ non spedisce email). */
  const [justInvited, setJustInvited] = useState<{ email: string; name: string; role: MemberRole } | null>(
    null,
  );
  const emailRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  async function invite() {
    if (!workspaceId) return;
    setBusy(true);
    setErr(null);
    try {
      await ds.inviteMember(workspaceId, email, role, inviteName.trim() || null);
      toast('Invito creato: ora manda tu il messaggio.', 'ok');
      setJustInvited({ email: email.trim().toLowerCase(), name: inviteName.trim(), role });
      setEmail('');
      setInviteName('');
      void onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Invito non riuscito.');
      emailRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }
  /** Il ruolo scelto si vede subito; se il salvataggio non riesce torna quello di prima. */
  const [chosen, setChosen] = useState<Record<string, MemberRole>>({});
  async function changeRole(userId: string, r: MemberRole) {
    if (!workspaceId || chosen[userId]) return;
    setChosen((c) => ({ ...c, [userId]: r }));
    try {
      await ds.setMemberRole(workspaceId, userId, r);
      const who = t.members.find((m) => m.member.userId === userId)?.member.displayName ?? 'La persona';
      toast(`${who} ora è ${ROLE_LABEL[r]}.`, 'ok');
      await onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Cambio non riuscito.', 'error');
    } finally {
      setChosen(({ [userId]: _done, ...rest }) => rest);
    }
  }

  return (
    <>
      {t.canManage ? (
        <Panel tone className="overflow-hidden">
          <h2
            ref={titleRef}
            tabIndex={-1}
            className="px-4 pt-4 font-display text-xl leading-tight outline-none"
          >
            Invita una persona
          </h2>
          <form
            noValidate
            aria-label="Invita una persona"
            className="grid gap-3 p-4 @xl:grid-cols-2 @3xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_170px_auto] @3xl:items-start"
            onSubmit={(e) => {
              e.preventDefault();
              void invite();
            }}
          >
            <Field label="Email" error={err}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  ref={emailRef}
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  placeholder="nome@agenzia.it"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setErr(null);
                  }}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                />
              )}
            </Field>
            <Field label="Nome (facoltativo)">
              {({ id }) => (
                <Input
                  id={id}
                  autoComplete="off"
                  maxLength={80}
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                />
              )}
            </Field>
            <Field label="Ruolo" hint={ROLE_HELP[role]}>
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  value={role}
                  onChange={(e) => setRole(e.target.value as MemberRole)}
                >
                  {MemberRoleSchema.options.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="@xl:col-span-2 @3xl:col-span-1 @3xl:pt-[22px]">
              <Button
                type="submit"
                variant="primary"
                className="max-md:h-11 max-md:w-full"
                disabled={busy || !email.trim()}
              >
                {busy ? <WorkOrb /> : null}
                Invita
              </Button>
            </div>
          </form>
          {justInvited ? (
            <InviteText
              key={justInvited.email}
              title={`Invito pronto per ${justInvited.name || justInvited.email}`}
              text={inviteMessage({
                name: justInvited.name,
                email: justInvited.email,
                role: justInvited.role,
                workspaceName: workspace?.name ?? 'HQ Lab',
                appUrl: typeof window === 'undefined' ? '' : window.location.origin,
                expiresAt: t.invites.find((i) => i.email === justInvited.email)?.expiresAt,
              })}
              arrives
              onClose={() => {
                setJustInvited(null);
                titleRef.current?.focus({ preventScroll: true });
              }}
            />
          ) : null}
        </Panel>
      ) : null}
      <section aria-labelledby="persone" className="flex flex-col gap-2">
        <h2 id="persone" className="font-display text-lg leading-tight">
          Nel team <span className="num text-text-dim">{t.members.length}</span>
        </h2>
        <ul className="divide-y divide-line rounded-card border border-line bg-surface-3/15">
          {t.members.map((m) => (
            <li key={m.member.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <PersonAvatar
                name={m.member.displayName}
                color={m.member.avatarColor}
                size={40}
                online={m.online}
              />
              <div className="min-w-0 flex-1 basis-52">
                <p className="text-sm font-semibold [overflow-wrap:anywhere]">{m.member.displayName}</p>
                <p className="text-xs text-text-dim [overflow-wrap:anywhere]">{m.member.email}</p>
                <p className="mt-0.5 text-[13px] text-text-dim">
                  {ROLE_HELP[chosen[m.member.userId] ?? m.member.role]}
                </p>
              </div>
              {t.canManage ? (
                <div className="flex items-center gap-2 max-md:w-full">
                  <label className="sr-only" htmlFor={`ruolo-${m.member.id}`}>
                    Ruolo di {m.member.displayName}
                  </label>
                  <Select
                    id={`ruolo-${m.member.id}`}
                    value={chosen[m.member.userId] ?? m.member.role}
                    aria-busy={chosen[m.member.userId] !== undefined}
                    onChange={(e) => void changeRole(m.member.userId, e.target.value as MemberRole)}
                    className="h-9 w-36 text-[13px] max-md:h-11 max-md:flex-1"
                  >
                    {MemberRoleSchema.options.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    className="h-9 w-28 shrink-0 gap-1 max-md:h-11"
                    aria-label={`Clienti di ${m.member.displayName}: ${m.assignedClientIds.length} assegnati`}
                    onClick={(e) => assign.show(m, e.currentTarget)}
                  >
                    <Assigned n={m.assignedClientIds.length} />
                  </Button>
                </div>
              ) : (
                <p className="flex items-center gap-2.5 text-[13px] text-text-dim">
                  <Badge className="text-text">{ROLE_LABEL[m.member.role]}</Badge>
                  <span>
                    <Assigned n={m.assignedClientIds.length} />
                  </span>
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <PendingInvites t={t} workspaceName={workspace?.name ?? 'questo workspace'} onChanged={onChanged} />
      {assign.item ? (
        <AssignSheet
          key={assign.turn}
          m={assign.item}
          t={t}
          open={assign.open}
          onClose={assign.close}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
}

const Assigned = ({ n }: { n: number }) => (
  <>
    <span className="num">{n}</span> {n === 1 ? 'cliente' : 'clienti'}
  </>
);

/** Testo da copiare e spedire a mano: HQ non manda email (decisione 219). */
function InviteText({
  title,
  text,
  arrives = false,
  onClose,
}: {
  title: string;
  text: string;
  /** Compare da solo, dopo l'invito: il fuoco va su «Copia il testo», il gesto che manca. */
  arrives?: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const { session } = useApp();
  const reduced = useReducedMotion();
  const ref = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const areaId = useId();
  // si apre sotto al pulsante, spesso oltre il bordo dello schermo: lo si porta in vista
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo quando compare
  useEffect(() => {
    if (arrives) copyRef.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast('Testo copiato: incollalo dove vuoi mandarlo.', 'ok');
    } catch {
      // senza permessi sugli appunti: si seleziona il testo e si copia a mano
      ref.current?.focus();
      ref.current?.select();
      toast('Non riesco a copiare da solo: il testo è selezionato, copialo con Ctrl+C.', 'info');
    }
  }
  return (
    <div
      ref={box}
      className="scroll-my-4 border-t border-line bg-cave-deep px-4 py-3 max-md:scroll-mb-[calc(var(--nav-h)+1rem)] max-md:scroll-mt-[calc(var(--chrome-top)+1rem)]"
      role="region"
      aria-label={title}
    >
      <p className="text-sm font-semibold [overflow-wrap:anywhere]">{title}</p>
      <p className="mt-0.5 max-w-[65ch] text-xs text-text-dim">
        HQ non spedisce email: copia questo messaggio e mandalo tu. La persona entra con l&apos;indirizzo
        invitato, con Google o con il link via email.
        {session?.simulated
          ? ' Nella simulazione l\u2019invito resta in attesa: nessuno può accettarlo.'
          : ''}
      </p>
      <label htmlFor={areaId} className="sr-only">
        Messaggio da copiare
      </label>
      <textarea
        id={areaId}
        ref={ref}
        readOnly
        value={text}
        rows={6}
        className="mt-2 w-full rounded-ctl border border-line bg-surface-1 px-3 py-2 text-sm leading-relaxed text-text"
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          ref={copyRef}
          size="sm"
          variant="primary"
          className="max-md:min-h-11 max-md:px-4"
          onClick={() => void copy()}
        >
          <Copy size={14} aria-hidden />
          Copia il testo
        </Button>
        <Button size="sm" variant="ghost" className="max-md:min-h-11 max-md:px-4" onClick={onClose}>
          Chiudi
        </Button>
      </div>
    </div>
  );
}

/** Inviti in attesa: scadenza, testo da copiare, revoca con conferma sul posto. */
function PendingInvites({
  t,
  workspaceName,
  onChanged,
}: {
  t: TeamSnapshot;
  workspaceName: string;
  onChanged: Changed;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const now = useNow();
  const { workspaceId } = useApp();
  const [showing, setShowing] = useState<string | null>(null);
  /** Revocati adesso: spariscono dall'elenco anche se la rilettura tarda. */
  const [gone, setGone] = useState<string[]>([]);
  if (!t.canManage) return null;
  const invites = t.invites.filter((i) => !gone.includes(i.id));

  async function revoke(i: InviteView) {
    if (!workspaceId) return;
    try {
      await ds.revokeInvite(workspaceId, i.id);
      toast('Invito revocato.', 'ok');
      setGone((g) => [...g, i.id]);
      await onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Revoca non riuscita.', 'error');
    }
  }

  return (
    <section aria-labelledby="inviti" className="flex flex-col gap-2">
      <h2 id="inviti" className="font-display text-lg leading-tight">
        Inviti in attesa <span className="num text-text-dim">{invites.length}</span>
      </h2>
      {invites.length === 0 ? (
        <p className="text-sm text-text-dim">Nessun invito in attesa.</p>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface-3/15">
          {invites.map((i) => {
            const exp = inviteExpiry(i.expiresAt, now.getTime());
            return (
              <li key={i.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium [overflow-wrap:anywhere]">{i.displayName ?? i.email}</span>
                      <Badge>{ROLE_LABEL[i.role]}</Badge>
                      <Badge color={exp.expired ? 'var(--color-bad)' : undefined}>{exp.label}</Badge>
                    </p>
                    <p className="text-xs text-text-dim [overflow-wrap:anywhere]">
                      {i.displayName ? `${i.email}, ` : ''}
                      {i.invitedByName ? `invitato da ${i.invitedByName}` : 'invitato'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {exp.expired ? null : (
                      <Button
                        id={`testo-${i.id}`}
                        size="sm"
                        className="max-md:min-h-11 max-md:px-4"
                        aria-expanded={showing === i.id}
                        onClick={() => setShowing(showing === i.id ? null : i.id)}
                      >
                        <Copy size={14} aria-hidden />
                        Testo da mandare
                      </Button>
                    )}
                    <ConfirmButton
                      variant="ghost"
                      label={
                        <>
                          <Trash size={14} aria-hidden />
                          Revoca
                        </>
                      }
                      ariaLabel={`Revoca l'invito a ${i.email}`}
                      question="Revocare l'invito?"
                      confirmLabel="Sì, revoca"
                      className="max-md:min-h-11 max-md:px-4"
                      onConfirm={() => revoke(i)}
                    />
                  </div>
                </div>
                {showing === i.id ? (
                  <div className="mt-2 overflow-hidden rounded-ctl border border-line">
                    <InviteText
                      title={`Testo per ${i.displayName ?? i.email}`}
                      text={inviteMessage({
                        name: i.displayName,
                        email: i.email,
                        role: i.role,
                        workspaceName,
                        appUrl: typeof window === 'undefined' ? '' : window.location.origin,
                        expiresAt: i.expiresAt,
                      })}
                      onClose={() => {
                        setShowing(null);
                        document.getElementById(`testo-${i.id}`)?.focus({ preventScroll: true });
                      }}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function AssignSheet({
  m,
  t,
  open,
  onClose,
  onChanged,
}: {
  m: TeamMember;
  t: TeamSnapshot;
  open: boolean;
  onClose: () => void;
  onChanged: Changed;
}) {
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
      await onChanged();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      open={open}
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
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-ctl border border-line bg-surface-2 px-3 text-sm">
                <input
                  type="checkbox"
                  checked={sel.includes(c.id)}
                  onChange={() =>
                    setSel((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]))
                  }
                />
                <span className="min-w-0 py-2 [overflow-wrap:anywhere]">{c.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {t.clients.length === 0 ? null : (
        <Button variant="primary" onClick={save} disabled={busy} className="shrink-0 max-md:h-11">
          {busy ? <WorkOrb /> : null}
          Salva le assegnazioni
        </Button>
      )}
    </Sheet>
  );
}

type SettingsDraft = Partial<{
  cap: string;
  device: string;
  briefing: string;
  replies: boolean;
  mailbox: string;
}>;

function Settings({ t, onChanged }: { t: TeamSnapshot; onChanged: Changed }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const s = t.settings;
  // si tengono solo i campi toccati: gli altri seguono quello che c'è salvato, anche se cambia mentre si guarda
  const [draft, setDraft] = useState<SettingsDraft>({});
  const { cap, device, briefing, replies, mailbox } = {
    cap: String(s.monthlySpendCapEur),
    device: s.preferredDeviceId ?? '',
    briefing: s.briefingTime,
    replies: s.chatAgentReplies,
    mailbox: s.mailboxOwnerUserId ?? '',
    ...draft,
  };
  const set = (d: SettingsDraft) => setDraft((x) => ({ ...x, ...d }));
  const [errors, setErrors] = useState<{ cap?: string; briefing?: string }>({});
  const [busy, setBusy] = useState(false);
  const capRef = useRef<HTMLInputElement>(null);
  const briefingRef = useRef<HTMLInputElement>(null);

  async function save() {
    const e: { cap?: string; briefing?: string } = {};
    const n = Number(cap.replace(',', '.'));
    if (cap.trim() === '' || Number.isNaN(n) || n < 0) e.cap = 'Inserisci un importo in euro, zero o più.';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(briefing)) e.briefing = 'Usa il formato HH:MM, ad esempio 08:00.';
    setErrors(e);
    if (e.cap) capRef.current?.focus();
    else if (e.briefing) briefingRef.current?.focus();
    if (Object.keys(e).length || !workspaceId) return;
    setBusy(true);
    try {
      await ds.updateSettings(workspaceId, {
        monthlySpendCapEur: n,
        preferredDeviceId: device || null,
        briefingTime: briefing,
        chatAgentReplies: replies,
        mailboxOwnerUserId: mailbox || null,
      });
      toast('Impostazioni salvate.', 'ok');
      if (await onChanged()) setDraft({});
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel>
      <PanelHeader title="Spesa e computer" />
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
              : `Le immagini partono da sole entro ${eur(Number(cap.replace(',', '.')) || 0)} al mese; i video chiedono sempre conferma.`
          }
        >
          {({ id, describedBy, invalid }) => (
            <Input
              ref={capRef}
              id={id}
              inputMode="decimal"
              value={cap}
              onChange={(e) => {
                set({ cap: e.target.value });
                setErrors(({ cap: _fixed, ...rest }) => rest);
              }}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="max-w-40"
            />
          )}
        </Field>
        <Field
          label="Computer preferito per i lavori a orario"
          hint="Se è spento, li prende il primo computer del team con l'app aperta."
        >
          {({ id, describedBy }) => (
            <Select
              id={id}
              value={device}
              onChange={(e) => set({ device: e.target.value })}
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
              onChange={(e) => set({ mailbox: e.target.value })}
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
        <Field
          label="Orario del briefing"
          error={errors.briefing}
          hint="Quando Mira manda il briefing del mattino, nei giorni feriali. Serve che i lavori a orario siano accesi."
        >
          {({ id, describedBy, invalid }) => (
            <Input
              ref={briefingRef}
              id={id}
              value={briefing}
              onChange={(e) => {
                set({ briefing: e.target.value });
                setErrors(({ briefing: _fixed, ...rest }) => rest);
              }}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="max-w-32"
            />
          )}
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
          <input type="checkbox" checked={replies} onChange={(e) => set({ replies: e.target.checked })} />
          Risposte tra agenti in chat (modello leggero, senza strumenti, al massimo {s.chatRepliesPerHour}{' '}
          all&rsquo;ora)
        </label>
        <div>
          <Button type="submit" variant="primary" disabled={busy} className="max-md:h-11">
            {busy ? <WorkOrb /> : null}
            {busy ? 'Salvo…' : 'Salva le impostazioni'}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

/** Le stesse impostazioni per chi le può solo consultare: valori scritti, non campi spenti. */
function SettingsFacts({ t }: { t: TeamSnapshot }) {
  const s = t.settings;
  const facts = [
    ['Tetto di spesa mensile', eur(s.monthlySpendCapEur)],
    [
      'Computer preferito per i lavori a orario',
      t.devices.find((d) => d.id === s.preferredDeviceId)?.name ?? 'Il primo computer online',
    ],
    [
      'Proprietaria della casella Gmail',
      t.members.find((m) => m.member.userId === s.mailboxOwnerUserId)?.member.displayName ?? 'Non indicata',
    ],
    ['Orario del briefing', s.briefingTime],
    [
      'Risposte tra agenti in chat',
      s.chatAgentReplies ? `Accese, al massimo ${s.chatRepliesPerHour} all’ora` : 'Spente',
    ],
  ];
  return (
    <Panel>
      <PanelHeader title="Spesa e computer" />
      <dl className="flex flex-col gap-3 p-4 text-sm">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-text-dim">{k}</dt>
            <dd className="font-medium [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

// ------------------------------------------------------------ template cartelle
type Node = FolderTemplateNode;

function FolderTemplatePanel({ t, onChanged }: { t: TeamSnapshot; onChanged: Changed }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const saved = t.settings.folderTemplate;
  // null = nessuna modifica in corso: si vede il template salvato, anche se intanto cambia
  const [draft, setDraft] = useState<Node[] | null>(null);
  const nodes = draft ?? saved.folders;
  const edit = (fn: (n: Node[]) => Node[]) => setDraft((d) => fn(d ?? saved.folders));
  const [busy, setBusy] = useState(false);
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved.folders);

  // dopo aver aggiunto o tolto una cartella il fuoco va dove si continua a lavorare
  const goTo = useRef<string | null>(null);
  useEffect(() => {
    if (!goTo.current) return;
    const el = document.getElementById(goTo.current);
    goTo.current = null;
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  });
  const fieldId = (path: number[]) => `cartella-${path.join('-')}`;

  const render = (list: Node[], path: number[]) => (
    <ul className={path.length ? 'ml-4 border-l border-line pl-3' : ''}>
      {list.map((n, i) => {
        const p = [...path, i];
        const key = p.join('-');
        if (!t.canManage)
          return (
            <li key={key} className="py-1 text-sm [overflow-wrap:anywhere]">
              {n.name}
              {n.children?.length ? render(n.children, p) : null}
            </li>
          );
        return (
          <li key={key} className="py-1">
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={fieldId(p)}>
                Nome della cartella
              </label>
              <Input
                id={fieldId(p)}
                value={n.name}
                maxLength={FOLDER_NAME_MAX}
                aria-invalid={!n.name.trim()}
                onChange={(e) => edit((s) => updateFolder(s, p, (x) => ({ ...x, name: e.target.value })))}
                className="h-8 flex-1 text-xs"
              />
              {path.length < 2 ? (
                <button
                  type="button"
                  aria-label={`Aggiungi una sottocartella a ${n.name}`}
                  onClick={() => {
                    goTo.current = fieldId([...p, n.children?.length ?? 0]);
                    edit((s) =>
                      updateFolder(s, p, (x) => ({
                        ...x,
                        children: [...(x.children ?? []), { name: 'Nuova cartella' }],
                      })),
                    );
                  }}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-ctl text-text-dim hover:bg-surface-2 hover:text-text max-md:h-11 max-md:w-11"
                >
                  <Plus size={14} aria-hidden />
                </button>
              ) : null}
              <button
                type="button"
                aria-label={`Elimina ${n.name} dal template`}
                onClick={() => {
                  // tolta l'ultima della fila il pulsante sparisce; altrimenti il fuoco è già sulla cartella dopo
                  if (i === list.length - 1) goTo.current = 'aggiungi-cartella';
                  edit((s) => updateFolder(s, p, () => null));
                }}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-ctl text-text-dim hover:bg-surface-2 hover:text-bad max-md:h-11 max-md:w-11"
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
    const unnamed = firstUnnamed(nodes);
    if (unnamed) {
      document.getElementById(fieldId(unnamed))?.focus();
      toast('Ogni cartella deve avere un nome.', 'error');
      return;
    }
    if (nodes.length === 0) {
      toast('Il template deve avere almeno una cartella.', 'error');
      return;
    }
    setBusy(true);
    try {
      const folderTemplate: FolderTemplate = { version: saved.version + 1, folders: nodes };
      await ds.updateSettings(workspaceId, { folderTemplate });
      toast('Template salvato. Si applica ai clienti nuovi e al comando «Crea le cartelle mancanti».', 'ok');
      if (await onChanged()) {
        goTo.current = 'aggiungi-cartella';
        setDraft(null);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <PanelHeader title="Template cartelle Drive" aside={<span>versione {saved.version}</span>} />
      <div className="flex flex-col gap-3 p-4">
        <p className="text-xs text-text-dim">
          Le cartelle esistenti non vengono mai toccate né duplicate: il template aggiunge solo quelle che
          mancano.
        </p>
        {render(nodes, [])}
        {t.canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              id="aggiungi-cartella"
              size="sm"
              className="max-md:h-11"
              onClick={() => {
                goTo.current = fieldId([nodes.length]);
                edit((s) => [...s, { name: 'Nuova cartella' }]);
              }}
            >
              <Plus size={14} aria-hidden /> Aggiungi una cartella
            </Button>
            {dirty ? (
              <>
                <Button variant="primary" size="sm" className="max-md:h-11" disabled={busy} onClick={save}>
                  {busy ? <WorkOrb /> : null}
                  Salva il template
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="max-md:h-11"
                  disabled={busy}
                  onClick={() => {
                    goTo.current = 'aggiungi-cartella';
                    setDraft(null);
                  }}
                >
                  Annulla le modifiche
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
