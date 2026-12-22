'use client';

import { Button, buttonClass, cn, ErrorState, LIGHT_LABEL, Skeleton, StatusLight } from '@hq/ui';
import { ArrowSquareOut, Check } from '@phosphor-icons/react';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { keepFocus } from '@/components/keep-focus';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import { type ConnectorView, DataError, type Id } from '@/data/types';
import { lastCheckText, NO_COMPUTER_MESSAGE } from '@/lib/aggiorna-connettori';
import { CLAUDE_CONNECTORS_URL } from '@/lib/collega-claude';
import { num } from '@/lib/fmt';
import { useNow } from '@/lib/hooks';

const STEPS = [
  { id: 'claude', title: 'Collega il tuo Claude', short: 'Claude' },
  { id: 'google-drive', title: 'Collega Google Drive', short: 'Drive' },
  { id: 'mcp', title: 'Collega gli altri servizi', short: 'Servizi' },
] as const;
const MCP = ['ghl', 'meta-ads', 'muapi', 'elevenlabs', 'higgsfield'];

/** Cosa è successo premendo il controllo di un collegamento. */
interface Note {
  id: string;
  /** L'ora dell'ultimo controllo quando si è premuto: se cambia, la risposta è arrivata e l'avviso non serve più. */
  before: string | null;
  kind: 'asked' | 'no-computer' | 'failed';
  text: string;
}

/** Da fare: non è collegato, o risponde con un errore. Un servizio lento (giallo) funziona. */
const missing = (c?: ConnectorView) => c?.light === 'grey' || c?.light === 'red';

/** Accanto alla spia: l'account se va, il motivo se non va. Da scollegato il server ripete la parola della spia. */
function about(c: ConnectorView): string | null {
  const text = c.light === 'green' ? (c.accountLabel ?? c.detail) : (c.detail ?? c.accountLabel);
  return text && text !== LIGHT_LABEL[c.light] ? text : null;
}

export function StepsLoading({ className }: { className?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Caricamento"
      className={cn('flex flex-col gap-3', className)}
    >
      <Skeleton className="h-6 w-1/2" />
      <Skeleton className="h-20" />
    </div>
  );
}

export function Steps({
  workspaceId,
  onFinish,
  finishing,
}: {
  workspaceId: Id;
  onFinish: () => void;
  finishing: boolean;
}) {
  const ds = useDataSource();
  const [step, setStep] = useState(0);
  const [testing, setTesting] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId), [workspaceId]);

  function go(n: number) {
    moved.current = true;
    setNote(null);
    setStep(n);
  }
  // si cambia passo: si riparte dal suo titolo
  // biome-ignore lint/correctness/useExhaustiveDependencies: `step` serve a ripetere lo spostamento a ogni passo
  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [step]);

  async function check(c: ConnectorView) {
    const refocus = keepFocus();
    const say = (kind: Note['kind'], text: string) =>
      setNote({ id: c.id, before: c.lastCheckedAt, kind, text });
    setTesting(c.id);
    setNote(null);
    try {
      const r = await ds.testConnector(workspaceId, c.id);
      await q.refresh();
      // in produzione la prova la fa il computer della persona: qui torna ancora lo stato di prima
      if (r.lastCheckedAt === c.lastCheckedAt)
        say(
          'asked',
          'Ho chiesto al tuo computer di ricontrollare: se è acceso, qui si aggiorna da solo in circa un minuto.',
        );
    } catch (e) {
      if (e instanceof DataError && e.code === 'blocked') say('no-computer', NO_COMPUTER_MESSAGE);
      else say('failed', e instanceof Error ? e.message : 'Controllo non riuscito: riprova.');
    } finally {
      setTesting(null);
      refocus();
    }
  }

  const by = (id: string): ConnectorView | undefined => q.data?.find((c) => c.id === id);
  const here = STEPS[step] ?? STEPS[0];
  const current = by(here.id);
  const shared = { testing, note, onCheck: (c: ConnectorView) => void check(c) };

  return (
    <>
      <ol className="mt-6 flex" aria-label="Avanzamento">
        {STEPS.map((s, i) => {
          const done = s.id !== 'mcp' && by(s.id)?.light === 'green';
          return (
            <li key={s.id} className="relative flex-1">
              {i > 0 ? (
                <span
                  aria-hidden
                  className="absolute top-[1.1rem] right-[calc(50%+1.5rem)] left-[calc(-50%+1.5rem)] h-px bg-line-strong"
                />
              ) : null}
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === step ? 'step' : undefined}
                className="group flex w-full flex-col items-center gap-1.5 rounded-ctl py-0.5 text-xs text-text-dim transition-colors hover:text-text aria-[current=step]:font-semibold aria-[current=step]:text-text"
              >
                <span
                  className={cn(
                    'num flex size-9 items-center justify-center rounded-full border text-sm font-semibold transition-colors',
                    done ? 'border-ok/50 bg-ok-surface text-ok-text' : 'border-line-strong bg-cave-deep/60',
                    'group-aria-[current=step]:border-text group-aria-[current=step]:bg-surface-3',
                  )}
                >
                  {done ? <Check size={16} weight="bold" aria-label="Fatto" /> : i + 1}
                </span>
                {s.short}
              </button>
            </li>
          );
        })}
      </ol>

      <div className="mt-5 border-t border-line pt-5">
        <h2 ref={heading} tabIndex={-1} className="font-display text-xl outline-none">
          {here.title}
        </h2>
        {q.error ? (
          <ErrorState
            className="mt-4"
            title="Non riesco a controllare i collegamenti"
            description={q.error.message}
            onRetry={q.reload}
          />
        ) : !q.data ? (
          <StepsLoading className="mt-4" />
        ) : step === 0 ? (
          <StepClaude c={current} {...shared} />
        ) : step === 1 ? (
          <StepDrive c={current} {...shared} />
        ) : (
          <StepMcp list={q.data.filter((c) => MCP.includes(c.id))} {...shared} />
        )}
      </div>

      <div className="mt-6 flex items-center justify-between gap-3">
        {step > 0 ? (
          <Button variant="ghost" size="lg" className="-ml-6" onClick={() => go(step - 1)}>
            Indietro
          </Button>
        ) : (
          <span />
        )}
        {step < STEPS.length - 1 ? (
          // finché il passo è da fare, il pulsante principale è il suo: «Avanti» resta per chi vuole saltarlo
          <Button variant={missing(current) ? 'secondary' : 'primary'} size="lg" onClick={() => go(step + 1)}>
            Avanti
          </Button>
        ) : (
          <Button variant="primary" size="lg" busy={finishing} onClick={onFinish}>
            Entra nella Caverna
          </Button>
        )}
      </div>
      <p className="mt-3 text-pretty text-xs text-text-dim">
        Puoi saltare un passaggio e completarlo dopo da Connessioni: gli agenti che ne hanno bisogno
        resteranno bloccati finché non è verde.
      </p>
    </>
  );
}

// ------------------------------------------------------------------ i passi

interface StepProps {
  /** Id del collegamento che si sta controllando. */
  testing: string | null;
  note: Note | null;
  onCheck: (c: ConnectorView) => void;
}

const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded-chip border border-line bg-cave-deep px-1.5 py-0.5 font-mono text-[0.92em] text-text">
    {children}
  </code>
);

function StepClaude({ c, ...rest }: StepProps & { c?: ConnectorView }) {
  if (!c) return null;
  return (
    <div className="mt-3 flex flex-col gap-4">
      <Status c={c} testing={rest.testing === c.id} />
      {c.light === 'green' ? null : (
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed marker:text-text-dim">
          <li>
            Sul computer apri PowerShell (su Mac: Terminale), scrivi <Code>claude</Code> e premi Invio.
          </li>
          <li>
            Scrivi <Code>/login</Code> ed entra con il tuo account Claude.
          </li>
        </ol>
      )}
      <p className="max-w-[62ch] text-sm text-text-dim">
        Ognuno usa il proprio abbonamento: HQ Lab non vede mai le tue credenziali, controlla solo che il login
        già fatto nel terminale sia attivo.
      </p>
      <Verify c={c} {...rest} />
    </div>
  );
}

function StepDrive({ c, ...rest }: StepProps & { c?: ConnectorView }) {
  if (!c) return null;
  return (
    <div className="mt-3 flex flex-col gap-4">
      <Status c={c} testing={rest.testing === c.id} />
      <p className="max-w-[62ch] text-sm text-text-dim">
        Ogni cliente ha una cartella Drive condivisa dove gli agenti salvano i lavori. Colleghi il tuo account
        Google: il token resta nel portachiavi del tuo computer, mai sul database.
      </p>
      {c.light === 'yellow' ? (
        <p className="max-w-[62ch] text-sm text-warn">
          Drive risponde lentamente{c.latencyMs != null ? ` (${num(c.latencyMs)} ms)` : ''}. Puoi continuare,
          ma il primo indice dei materiali potrebbe richiedere più tempo.
        </p>
      ) : null}
      <Verify c={c} {...rest}>
        {missing(c) ? (
          <Link href="/collega-claude" className={buttonClass('ghost', 'md', 'max-md:h-11')}>
            Come si collega
          </Link>
        ) : null}
      </Verify>
    </div>
  );
}

function StepMcp({ list, testing, note, onCheck }: StepProps & { list: ConnectorView[] }) {
  const row = (c: ConnectorView) => (
    <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
      {testing === c.id ? <WorkOrb /> : <StatusLight light={c.light} />}
      <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
        <p className="text-sm font-medium sm:w-32 sm:shrink-0">{c.name}</p>
        <p className="min-w-0 text-xs text-text-dim">{about(c) ?? LIGHT_LABEL[c.light]}</p>
      </div>
      <Button
        size="sm"
        className="max-md:h-11"
        aria-label={`Verifica ${c.name}`}
        busy={testing === c.id}
        disabled={testing !== null}
        onClick={() => onCheck(c)}
      >
        Verifica
      </Button>
      <NoteLine c={c} note={note} className="basis-full" />
    </li>
  );
  const groups = [
    {
      title: 'Personali: entri con il tuo login e usi i tuoi crediti',
      items: list.filter((c) => c.ownership === 'personal'),
    },
    {
      title: 'Dell’agenzia: lo stesso account per tutto il workspace',
      items: list.filter((c) => c.ownership === 'agency'),
    },
  ].filter((g) => g.items.length > 0);
  return (
    <div className="mt-3 flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[42ch] text-sm text-text-dim">
          Si collegano una volta sola nel tuo account Claude: il tuo computer li legge da solo.
        </p>
        <a
          href={CLAUDE_CONNECTORS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass('secondary', 'md', 'max-md:h-11')}
        >
          Apri i connettori di Claude
          <ArrowSquareOut size={14} aria-hidden />
          <span className="sr-only">(si apre in una nuova scheda)</span>
        </a>
      </div>
      {groups.map((g) => (
        <div key={g.title}>
          <h3 className="mb-1 text-sm font-semibold">{g.title}</h3>
          <ul className="flex flex-col divide-y divide-line border-y border-line">{g.items.map(row)}</ul>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ pezzi comuni

function Status({ c, testing }: { c: ConnectorView; testing: boolean }) {
  const more = about(c);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" role="status">
      {testing ? <WorkOrb /> : <StatusLight light={c.light} />}
      <span className="font-medium">{testing ? 'Controllo…' : LIGHT_LABEL[c.light]}</span>
      {more ? <span className="min-w-0 break-words text-text-dim">{more}</span> : null}
    </p>
  );
}

/** Il pulsante che ricontrolla, quando è stato fatto l'ultima volta e cosa ne è venuto fuori. */
function Verify({
  c,
  testing,
  note,
  onCheck,
  children,
}: StepProps & { c: ConnectorView; children?: ReactNode }) {
  const now = useNow();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          variant={missing(c) ? 'primary' : 'secondary'}
          className="max-md:h-11"
          busy={testing === c.id}
          onClick={() => onCheck(c)}
        >
          Controlla di nuovo
        </Button>
        {children}
        {c.lastCheckedAt ? (
          <span className="text-xs text-text-dim">{lastCheckText(c.lastCheckedAt, now.getTime())}</span>
        ) : null}
      </div>
      <NoteLine c={c} note={note} />
    </div>
  );
}

function NoteLine({ c, note, className }: { c: ConnectorView; note: Note | null; className?: string }) {
  if (!note || note.id !== c.id) return null;
  if (note.kind === 'asked')
    return c.lastCheckedAt === note.before ? (
      <p role="status" className={cn('text-sm text-text-dim', className)}>
        {note.text}
      </p>
    ) : null;
  const todo = note.kind === 'no-computer';
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-start gap-3 rounded-ctl border px-3.5 py-3 text-sm',
        todo ? 'border-signal/45 bg-warn-surface/70 text-text' : 'border-bad/40 bg-bad-surface text-bad-text',
        className,
      )}
    >
      <p>{note.text}</p>
      {todo ? (
        <Link href="/collega-claude" className={buttonClass('secondary', 'sm', 'max-md:h-11')}>
          Apri Collega Claude
        </Link>
      ) : null}
    </div>
  );
}
