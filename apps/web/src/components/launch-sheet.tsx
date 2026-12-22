'use client';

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
import { useNow } from '@/lib/hooks';
import { asksMonth, defaultJob, launchable, MAX_INSTRUCTIONS, monthChoices, monthName } from '@/lib/launch';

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { months, suggested } = monthChoices(now);

  const launch = async () => {
    if (!workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await ds.launchAgent(workspaceId, {
        agentSlug: e.slug,
        clientId,
        ...(job ? { automationId: job } : {}),
        ...(text.trim() ? { instructions: text.trim() } : {}),
        ...(asksMonth(job) ? { month: month || suggested } : {}),
      });
      toast(
        res.state === 'queued'
          ? `${e.name} è in coda: parte appena un computer con i connettori giusti lo prende.`
          : `${e.name} è partito.`,
        'ok',
      );
      onClose();
      router.push(`/live/${liveIdOf(res)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Non riesco a lanciare l’agente.');
      setBusy(false);
    }
  };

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
                onChange={() => setJob(a.id)}
                className="mt-1 shrink-0"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{a.name}</span>
                {a.trigger.type === 'manual' ? null : (
                  <span className="mt-0.5 block text-xs text-text-dim">
                    Di solito parte da solo: {a.when}
                  </span>
                )}
              </span>
              <LevelBadge level={a.level} />
            </label>
          ))}
        </fieldset>
      ) : null}
      {asksMonth(job) ? (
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
      ) : null}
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
          style={{ background: e.color }}
          className="max-md:flex-1"
        >
          {busy ? <WorkOrb color="#0a0c1c" /> : <Play size={18} weight="fill" aria-hidden />}
          {busy ? 'Lancio…' : `Lancia ${e.hero.name}`}
        </Button>
        <Button type="button" variant="ghost" size="lg" onClick={onClose} disabled={busy}>
          Annulla
        </Button>
      </div>
    </form>
  );
}
