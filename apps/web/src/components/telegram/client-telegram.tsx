'use client';

import { Badge, Button, Field, Input, Panel, PanelHeader, StatusLight, Toggle } from '@hq/ui';
import { PaperPlaneTilt } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Boundary, SkeletonRows } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { Id, TelegramCodeView, TelegramGroupView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { dateTime } from '@/lib/fmt';
import { reasonOf, saveSwitch } from '@/lib/interruttori';
import { CodeCard } from './code-card';
import { forgetCode, rememberCode } from './code-store';
import { ConfirmButton } from './confirm-button';

const STEPS = [
  {
    t: 'Crea il gruppo',
    d: 'In Telegram, con le persone del team (mai il cliente). Con i Topic puoi usare un argomento solo per questo cliente.',
  },
  { t: 'Aggiungi il bot', d: 'Il link qui sotto lo aggiunge da solo; oppure cercalo a mano e invitalo.' },
  {
    t: 'Scrivi il codice nel gruppo',
    d: 'Il comando /collega con il codice: da quel momento il gruppo è di questo cliente.',
  },
];

/** Sezione "Gruppo Telegram" della scheda cliente. */
export function ClientTelegram({ clientId, canManage }: { clientId: Id; canManage: boolean }) {
  const { workspaceId } = useApp();
  const q = useQuery(
    workspaceId,
    ['telegram'],
    async (d) => {
      const ws = workspaceId as string;
      const [groups, mine] = await Promise.all([d.listTelegramGroups(ws, clientId), d.getMyTelegramLink(ws)]);
      return { group: groups[0] ?? null, mine };
    },
    [workspaceId, clientId],
  );
  return (
    <Panel>
      <PanelHeader
        title="Gruppo Telegram"
        aside={<Status group={q.data?.group ?? null} loaded={!!q.data} />}
      />
      <Boundary
        q={q}
        errorTitle="Non riesco a caricare il gruppo"
        skeleton={
          <div className="p-4">
            <SkeletonRows n={2} h="h-16" />
          </div>
        }
      >
        {({ group, mine }) =>
          group ? (
            <Linked group={group} refresh={q.refresh} />
          ) : (
            <NotLinked
              clientId={clientId}
              canManage={canManage}
              botReady={mine.botUsername != null}
              iAmLinked={mine.linked}
            />
          )
        }
      </Boundary>
    </Panel>
  );
}

function Status({ group, loaded }: { group: TelegramGroupView | null; loaded: boolean }) {
  if (!loaded) return null;
  return (
    <span className="flex items-center gap-1.5">
      <StatusLight light={group ? 'green' : 'grey'} size={9} />
      {group ? 'Collegato' : 'Non collegato'}
    </span>
  );
}

function NotLinked({
  clientId,
  canManage,
  botReady,
  iAmLinked,
}: {
  clientId: Id;
  canManage: boolean;
  botReady: boolean;
  iAmLinked: boolean;
}) {
  const ds = useDataSource();
  const { workspaceId } = useApp();
  const [code, setCode] = useState<TelegramCodeView | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    if (!workspaceId) return;
    setBusy(true);
    setErr(null);
    try {
      const c = await ds.createTelegramGroupCode(workspaceId, clientId);
      setCode(c);
      rememberCode({ kind: 'group', command: c.command, expiresAt: c.expiresAt });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Non riesco a generare il codice.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="max-w-[62ch] text-sm text-text-dim">
        Un gruppo Telegram per cliente: dal gruppo la squadra manda ordini a Zeno con un vocale e vede il
        lavoro in diretta.
      </p>
      <ol className="flex flex-col gap-2.5">
        {STEPS.map((s, i) => (
          <li key={s.t} className="flex items-start gap-3 text-sm">
            <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full border border-line bg-surface-3 text-xs font-bold">
              {i + 1}
            </span>
            <span>
              <span className="block font-semibold">{s.t}</span>
              <span className="block text-xs text-text-dim">{s.d}</span>
            </span>
          </li>
        ))}
      </ol>
      {!canManage ? (
        <p
          role="status"
          className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm text-text-dim"
        >
          Il gruppo lo collega il Capo, o il Manager assegnato a questo cliente.
        </p>
      ) : !botReady ? (
        <p
          role="status"
          className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm text-text-dim"
        >
          Il bot non è ancora configurato: appena sarà attivo potrai generare il codice qui.
        </p>
      ) : !iAmLinked ? (
        <p role="status" className="rounded-ctl border border-warn/50 bg-warn-surface px-3 py-2 text-sm">
          Prima collega il tuo Telegram:{' '}
          <Link href="/team#avvisi" className="font-semibold underline underline-offset-4">
            in Team, scheda «Notifiche e Telegram»
          </Link>
          . Il bot riconosce chi scrive <span className="font-mono">/collega</span> solo se è una persona
          collegata.
        </p>
      ) : !code ? (
        <div>
          <Button variant="primary" onClick={generate} disabled={busy}>
            {busy ? <WorkOrb /> : <PaperPlaneTilt size={16} aria-hidden />}
            {busy ? 'Genero…' : 'Genera il codice del gruppo'}
          </Button>
        </div>
      ) : null}
      {err ? (
        <p role="alert" className="text-sm text-bad">
          {err}
        </p>
      ) : null}
      {code && canManage ? (
        <CodeCard code={code} where="nel gruppo (o nell’argomento)" onExpired={generate} />
      ) : null}
    </div>
  );
}

function Linked({ group, refresh }: { group: TelegramGroupView; refresh: () => Promise<boolean> }) {
  const ds = useDataSource();
  const toast = useToast();
  const { workspaceId } = useApp();
  const [cap, setCap] = useState(String(group.ordersPerHour));
  const [capErr, setCapErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setCap(String(group.ordersPerHour)), [group.ordersPerHour]);
  const can = group.canManage;

  async function saveOrders(ordersPerHour: number) {
    if (!workspaceId) return;
    setBusy(true);
    try {
      await ds.updateTelegramGroup(workspaceId, group.id, { ordersPerHour });
      toast('Impostazioni del gruppo salvate.', 'ok');
      await refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Salvataggio non riuscito.', 'error');
    } finally {
      setBusy(false);
    }
  }
  /** L'interruttore degli avvisi: si sposta subito, salva, rilegge (decisione 442). */
  function setNotify(all: boolean): Promise<boolean> {
    const ws = workspaceId;
    if (!ws) return Promise.resolve(false);
    return saveSwitch({
      save: () => ds.updateTelegramGroup(ws, group.id, { notify: all ? 'all' : 'orders' }),
      refresh,
      onSaved: () =>
        toast(
          all ? 'Il gruppo riceverà ogni avviso.' : 'Il gruppo riceverà avvisi solo con un ordine in corso.',
          'ok',
        ),
      onError: (e) => toast(`Gli avvisi del gruppo non sono cambiati. ${reasonOf(e)}`, 'error'),
    });
  }
  function saveCap() {
    const n = Number(cap);
    if (cap.trim() === '' || !Number.isInteger(n) || n < 1 || n > 60) {
      setCapErr('Scrivi un numero intero da 1 a 60.');
      return;
    }
    setCapErr(null);
    void saveOrders(n);
  }
  async function unlink() {
    if (!workspaceId) return;
    try {
      await ds.unlinkTelegramGroup(workspaceId, group.id);
      forgetCode();
      toast('Gruppo scollegato.', 'ok');
      await refresh();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Non sono riuscito a scollegare.', 'error');
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="rounded-ctl border border-line bg-surface-2 p-3">
        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          <span className="break-words [overflow-wrap:anywhere]">{group.title ?? 'Gruppo senza nome'}</span>
          {group.isTopic ? (
            <Badge color="var(--color-live)">Argomento (Topic)</Badge>
          ) : (
            <Badge>Tutto il gruppo</Badge>
          )}
        </p>
        <p className="mt-1 text-xs text-text-dim">
          Collegato {group.linkedByName ? `da ${group.linkedByName} ` : ''}il {dateTime(group.linkedAt)}.
        </p>
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id="tg-notify" className="text-sm font-semibold">
            Avvisi anche senza ordini in corso
          </p>
          <p className="text-xs text-text-dim">
            {group.notify === 'all'
              ? 'Il gruppo riceve ogni bozza e ogni domanda degli agenti.'
              : 'Il gruppo riceve avvisi solo mentre un suo ordine è in diretta (consigliato).'}
          </p>
        </div>
        <Toggle
          label="Avvisi anche senza ordini in corso"
          checked={group.notify === 'all'}
          disabled={!can}
          onCheckedChange={setNotify}
        />
      </div>

      <form
        noValidate
        className="flex flex-wrap items-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          saveCap();
        }}
      >
        <Field
          label="Ordini all’ora"
          error={capErr}
          hint="Da 1 a 60. Oltre il tetto il bot rifiuta gli ordini fino all’ora dopo."
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              inputMode="numeric"
              value={cap}
              onChange={(e) => setCap(e.target.value)}
              disabled={!can}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="max-w-28"
            />
          )}
        </Field>
        <div className="pt-[22px]">
          <Button type="submit" size="md" disabled={!can || busy || cap === String(group.ordersPerHour)}>
            {busy ? <WorkOrb /> : null}
            Salva il tetto
          </Button>
        </div>
      </form>

      {can ? (
        <div className="border-t border-line pt-3">
          <ConfirmButton
            label="Scollega il gruppo"
            question="Scollego il gruppo da questo cliente?"
            onConfirm={unlink}
          />
          <p className="mt-2 text-xs text-text-faint">
            Gli ordini in attesa si annullano e il bot avvisa il gruppo. Si può ricollegare con un nuovo
            codice.
          </p>
        </div>
      ) : (
        <p
          role="status"
          className="rounded-ctl border border-line bg-surface-2 px-3 py-2 text-sm text-text-dim"
        >
          Solo il Capo o il Manager assegnato può cambiare queste impostazioni o scollegare il gruppo.
        </p>
      )}
    </div>
  );
}
