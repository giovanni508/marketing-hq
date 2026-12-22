'use client';

import { heroNameOf } from '@hq/core/browser';
import { Button, Textarea } from '@hq/ui';
import { useId, useState } from 'react';
import { questionsIn } from '@/components/officina/logic';
import { useToast } from '@/components/toast';
import { useDataSource } from '@/data/provider';
import type { Id } from '@/data/types';

/**
 * Un passo del piano si è fermato con una domanda. Si risponde qui e il piano riparte da quel passo: la risposta arriva
 * all'agente insieme alla richiesta. Senza risposta il piano resta fermo.
 */
export function PlanAnswer({
  workspaceId,
  draftId,
  stepN,
  agentSlug,
  question,
  onDone,
}: {
  workspaceId: Id;
  /** La bozza del piano. */
  draftId: Id;
  stepN: number;
  agentSlug: string;
  question: string;
  onDone?: () => void;
}) {
  const ds = useDataSource();
  const toast = useToast();
  const id = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hero = heroNameOf(agentSlug);
  const asked = questionsIn(question);

  async function send() {
    const answer = text.trim();
    if (!answer) return;
    setBusy(true);
    setErr(null);
    try {
      await ds.resumePlan(workspaceId, draftId, stepN, answer);
      toast(`Risposta data: ${hero} riprende dal passo ${stepN}.`, 'ok');
      setText('');
      onDone?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'La risposta non è partita. Riprova.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {asked.length > 1 ? (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-[15px] leading-snug">
          {asked.map((q) => (
            <li key={q}>{q}</li>
          ))}
        </ul>
      ) : (
        <p className="text-[15px] leading-snug">{asked[0] ?? question}</p>
      )}
      <label htmlFor={id} className="sr-only">
        La tua risposta a {hero}
      </label>
      <Textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={1000}
        rows={2}
        placeholder={`Rispondi a ${hero}`}
        className="min-h-[4.5rem]"
        aria-describedby={err ? `${id}-errore` : undefined}
      />
      {err ? (
        <p id={`${id}-errore`} role="alert" className="text-[13px] text-bad-text">
          {err}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="primary" busy={busy} disabled={!text.trim()} className="max-md:h-11">
          Rispondi e fai ripartire
        </Button>
      </div>
    </form>
  );
}
