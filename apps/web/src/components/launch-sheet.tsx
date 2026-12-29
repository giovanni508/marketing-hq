'use client';

import { monthFromText, PLAN_AGENT, PLAN_AUTOMATION, planGoesElsewhere } from '@hq/core/browser';
import { Button, Field, Select, Sheet, Textarea } from '@hq/ui';
import { Play } from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LevelBadge } from '@/components/common';
import { useToast } from '@/components/toast';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource } from '@/data/provider';
import { type AgentDetail, liveIdOf } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { agentOf } from '@/lib/chat';
import { useNow } from '@/lib/hooks';
import {
  asksMonth,
  canStartEmpty,
  defaultJob,
  launchable,
  MAX_INSTRUCTIONS,
  monthChoices,
  monthName,
  NO_DRAFT,
  nothingToStartText,
  startingDraftText,
} from '@/lib/launch';
import { aloneText } from '@/lib/lavori-automatici';

/**
 * «Lancia» dalla pagina dell'agente (decisione 541): quale lavoro, cosa serve di preciso e, per il piano editoriale,
 * quale mese. Si apre con tutto già scelto: chi non ha niente da aggiungere preme «Lancia» e basta.
 */
export function LaunchSheet({
  d,
  clientName,
  open,
  onClose,
}: {
  d: AgentDetail;
  clientName: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const e = d.station.entry;
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={`Cosa fa ${e.hero.name}?`}
      description={clientName ? `Lavora per ${clientName}.` : 'Lavora per tutta l’agenzia.'}
    >
      <LaunchForm d={d} onClose={onClose} />
    </Sheet>
  );
}

export function LaunchForm({ d, onClose }: { d: AgentDetail; onClose: () => void }) {
  const e = d.station.entry;
  const ds = useDataSource();
  const router = useRouter();
  const toast = useToast();
  const now = useNow();
  const { workspaceId, clientId } = useApp();
  const jobs = launchable(d.automations);
  const [job, setJob] = useState<string | null>(() => defaultJob(d.automations));
  const [text, setText] = useState('');
  const [month, setMonth] = useState('');
  const [from, setFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // il piano editoriale lo scrive sempre Sole: qui si vede e si può dire di no, non si cambia agente di nascosto
  const author = !mine && planGoesElsewhere(e.slug, text) ? agentOf(PLAN_AGENT) : undefined;
  const who = author ?? e;
  const { months, suggested: usual } = monthChoices(now);
  const written = monthFromText(text, now);
  const suggested = written && months.includes(written) ? written : usual;
  const row = jobs.find((j) => j.automation.id === job);
  const starts = row?.startingDrafts;

  const launch = async () => {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await ds.launchAgent(workspaceId, {
        agentSlug: who.slug,
        clientId,
        ...(text.trim() ? { instructions: text.trim() } : {}),
        ...(author
          ? { automationId: PLAN_AUTOMATION, month: month || suggested }
          : {
              ...(job ? { automationId: job } : {}),
              ...(asksMonth(job) ? { month: month || suggested } : {}),
              // parte proprio da quella che si vede scritta, anche se nel frattempo ne arriva un'altra
              ...(starts?.length ? { sourceDraftId: from === NO_DRAFT ? null : from || starts[0]?.id } : {}),
            }),
      });
      toast(
        res.state === 'queued'
          ? `${who.name} è in coda: parte appena un computer con i connettori giusti lo prende.`
          : `${who.name} è partito.`,
        'ok',
      );
      onClose();
      router.push(`/live/${liveIdOf(res)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Non riesco a lanciare l’agente.');
      setBusy(false);
    }
  };

  const monthField = (
    <Field label="Mese">
      {({ id }) => (
        <Select
          id={id}
          value={month || suggested}
          onChange={(ev) => setMonth(ev.target.value)}
          className="max-md:h-11"
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(ev) => {
        ev.preventDefault();
        void launch();
      }}
    >
      {jobs.length ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-xs font-medium text-text-dim">Lavoro</legend>
          {jobs.map(({ automation: a }) => (
            <label
              key={a.id}
              className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-ctl border px-3 py-2.5 text-sm transition-colors ${
                job === a.id ? 'border-line-strong bg-surface-3/80' : 'border-line hover:border-line-strong'
              }`}
            >
              <input
                type="radio"
                name="lavoro"
                value={a.id}
                checked={job === a.id}
                onChange={() => {
                  setJob(a.id);
                  setFrom('');
                }}
                className="mt-1 shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{a.name}</span>
                {aloneText(a) ? (
                  <span className="mt-0.5 block text-xs text-text-dim">{aloneText(a)}</span>
                ) : null}
              </span>
              <LevelBadge level={a.level} />
            </label>
          ))}
        </fieldset>
      ) : null}
      {row && starts?.length ? (
        <Field label="Parte da">
          {({ id }) => (
            <Select
              id={id}
              value={from || starts[0]?.id}
              onChange={(ev) => setFrom(ev.target.value)}
              className="max-md:h-11"
            >
              {starts.map((s) => (
                <option key={s.id} value={s.id}>
                  {startingDraftText(s)}
                </option>
              ))}
              {canStartEmpty(row.automation) ? (
                <option value={NO_DRAFT}>Nessuna: lo spiego qui sotto</option>
              ) : null}
            </Select>
          )}
        </Field>
      ) : row && starts ? (
        <p className="text-sm text-text-dim">{nothingToStartText(row.automation)}</p>
      ) : null}
      {!author && asksMonth(job) ? monthField : null}
      <Field label="Cosa ti serve di preciso (facoltativo)">
        {({ id }) => (
          <Textarea
            id={id}
            value={text}
            rows={4}
            maxLength={MAX_INSTRUCTIONS}
            placeholder="Per esempio: punta sulla promo di gennaio, solo per chi abita vicino."
            onChange={(ev) => setText(ev.target.value)}
          />
        )}
      </Field>
      {author ? (
        <div role="status" className="rounded-ctl border border-line bg-surface-2 p-3 text-sm">
          <p>
            Il piano editoriale lo scrive sempre {author.hero.name}. Se confermi parte {author.hero.name}, con
            quello che hai scritto qui.
          </p>
          <button
            type="button"
            onClick={() => setMine(true)}
            className="mt-1 min-h-11 text-text-dim underline underline-offset-4 hover:text-text"
          >
            Non è un piano, serve {e.hero.name}
          </button>
        </div>
      ) : null}
      {author ? monthField : null}
      {error ? (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="agent"
          size="lg"
          disabled={busy}
          style={{ background: who.color }}
          className="max-md:flex-1"
        >
          {busy ? <WorkOrb color="#0a0c1c" /> : <Play size={18} weight="fill" aria-hidden />}
          {busy ? 'Lancio…' : `Lancia ${who.hero.name}`}
        </Button>
        <Button type="button" variant="ghost" size="lg" onClick={onClose} disabled={busy}>
          Annulla
        </Button>
      </div>
    </form>
  );
}
