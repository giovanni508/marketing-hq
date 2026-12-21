'use client';

import { Button, ErrorState, LIGHT_LABEL, Panel, Skeleton, StatusLight } from '@hq/ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { WorkOrb } from '@/components/work-orb';
import { useDataSource, useQuery } from '@/data/provider';
import type { ConnectorView } from '@/data/types';
import { useApp } from '@/lib/app-context';
import { num } from '@/lib/fmt';

const STEPS = [
  { id: 'claude', title: 'Collega il tuo Claude', short: 'Claude' },
  { id: 'google-drive', title: 'Collega Google Drive', short: 'Drive' },
  { id: 'mcp', title: 'Connettori MCP', short: 'Connettori' },
] as const;

const ADD_COMMAND: Record<string, string> = {
  ghl: 'claude mcp add ghl …',
  'meta-ads': 'claude mcp add meta-ads …',
  muapi: 'claude mcp add muapi …',
  elevenlabs: 'claude mcp add elevenlabs …',
  higgsfield: 'claude mcp add higgsfield …',
};

export default function OnboardingPage() {
  const { ready, session, workspaceId, loadError } = useApp();
  const ds = useDataSource();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [testing, setTesting] = useState<string | null>(null);
  const q = useQuery(workspaceId, ['connectors'], (d) => d.listConnectors(workspaceId as string), [
    workspaceId,
  ]);

  useEffect(() => {
    if (!ready || loadError) return;
    if (!session) router.replace('/login');
    else if (!workspaceId) router.replace('/workspace');
  }, [ready, loadError, session, workspaceId, router]);

  const by = (id: string): ConnectorView | undefined => q.data?.find((c) => c.id === id);

  async function check(id: string) {
    if (!workspaceId) return;
    setTesting(id);
    try {
      await ds.testConnector(workspaceId, id);
      q.reload();
    } finally {
      setTesting(null);
    }
  }

  function finish() {
    try {
      window.localStorage.setItem(`hq.onboarded.${session?.userId}`, '1');
    } catch {
      /* niente */
    }
    router.replace('/caverna');
  }

  return (
    <AuthShell wide>
      <h1 className="font-display text-3xl sm:text-4xl">Prepara il tuo computer</h1>
      <p className="mt-2 max-w-[60ch] text-sm text-text-dim">
        Gli agenti lavorano con il Claude Code installato qui e con i connettori che colleghi tu. Servono tre
        passaggi, una volta sola.
      </p>

      <ol className="mt-7 flex gap-2" aria-label="Avanzamento">
        {STEPS.map((s, i) => (
          <li key={s.id} className="flex-1">
            <button
              type="button"
              onClick={() => setStep(i)}
              aria-current={i === step ? 'step' : undefined}
              className="w-full rounded-ink border-2 border-ink px-3 py-2 text-left text-xs transition-colors data-[on=true]:bg-signal data-[on=true]:text-signal-ink data-[on=false]:bg-surface-2 data-[on=false]:text-text-dim"
              data-on={i === step}
            >
              <span className="num mr-1.5 font-semibold">{i + 1}</span>
              {s.short}
            </button>
          </li>
        ))}
      </ol>

      <Panel tone className="mt-5 p-5 sm:p-6">
        {q.error ? (
          <ErrorState
            title="Non riesco a controllare i collegamenti"
            description={q.error.message}
            onRetry={q.reload}
          />
        ) : !q.data ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-20" />
          </div>
        ) : step === 0 ? (
          <StepClaude c={by('claude')} testing={testing === 'claude'} onCheck={() => check('claude')} />
        ) : step === 1 ? (
          <StepDrive
            c={by('google-drive')}
            testing={testing === 'google-drive'}
            onCheck={() => check('google-drive')}
          />
        ) : (
          <StepMcp
            list={q.data.filter((c) =>
              ['ghl', 'meta-ads', 'muapi', 'elevenlabs', 'higgsfield'].includes(c.id),
            )}
            testing={testing}
            onCheck={check}
          />
        )}
      </Panel>

      <div className="mt-5 flex items-center justify-between gap-3">
        <Button variant="ghost" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
          Indietro
        </Button>
        {step < STEPS.length - 1 ? (
          <Button variant="primary" onClick={() => setStep((s) => s + 1)}>
            Avanti
          </Button>
        ) : (
          <Button variant="primary" onClick={finish}>
            Entra nella Caverna
          </Button>
        )}
      </div>
      <p className="mt-3 text-xs text-text-faint">
        Puoi saltare un passaggio e completarlo dopo da Connessioni: gli agenti che ne hanno bisogno
        resteranno bloccati finché non è verde.
      </p>
    </AuthShell>
  );
}

function Status({ c, testing }: { c?: ConnectorView; testing: boolean }) {
  if (!c) return null;
  return (
    <p className="flex items-center gap-2 text-sm" role="status">
      {testing ? <WorkOrb /> : <StatusLight light={c.light} />}
      <span className="font-medium">{testing ? 'Controllo…' : LIGHT_LABEL[c.light]}</span>
      <span className="text-text-dim">
        {c.accountLabel ? `· ${c.accountLabel}` : c.detail ? `· ${c.detail}` : ''}
      </span>
    </p>
  );
}

function StepClaude({ c, testing, onCheck }: { c?: ConnectorView; testing: boolean; onCheck: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-display text-xl">Collega il tuo Claude</h2>
      <p className="max-w-[62ch] text-sm text-text-dim">
        Ognuno usa il proprio abbonamento: HQ Lab non vede mai le tue credenziali, controlla solo che il login
        già fatto nel terminale sia attivo.
      </p>
      <pre className="overflow-x-auto rounded-ink border border-line bg-cave-deep p-3 font-mono text-xs text-text-dim">
        claude{'\n'}# poi, nella sessione: /login
      </pre>
      <Status c={c} testing={testing} />
      <div>
        <Button onClick={onCheck} disabled={testing}>
          Controlla di nuovo
        </Button>
      </div>
    </div>
  );
}

function StepDrive({ c, testing, onCheck }: { c?: ConnectorView; testing: boolean; onCheck: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-display text-xl">Collega Google Drive</h2>
      <p className="max-w-[62ch] text-sm text-text-dim">
        Ogni cliente ha una cartella Drive condivisa dove gli agenti salvano i lavori. Colleghi il tuo account
        Google: il token resta nel portachiavi del tuo computer, mai sul database.
      </p>
      <Status c={c} testing={testing} />
      {c?.light === 'yellow' ? (
        <p className="text-sm text-warn">
          Drive risponde lentamente. Puoi continuare, ma il primo indice dei materiali potrebbe richiedere più
          tempo.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onCheck} disabled={testing}>
          {c?.light === 'grey' ? 'Collega con Google' : 'Verifica il collegamento'}
        </Button>
        {c ? (
          <span className="self-center text-xs text-text-faint">
            {num(c.latencyMs ?? 0)} ms · ultimo test eseguito poco fa
          </span>
        ) : null}
      </div>
    </div>
  );
}

function StepMcp({
  list,
  testing,
  onCheck,
}: {
  list: ConnectorView[];
  testing: string | null;
  onCheck: (id: string) => void;
}) {
  const mine = list.filter((c) => c.ownership === 'personal');
  const agency = list.filter((c) => c.ownership === 'agency');
  const row = (c: ConnectorView) => (
    <li
      key={c.id}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-ink border border-line bg-surface-2 px-3 py-2.5"
    >
      {testing === c.id ? <WorkOrb /> : <StatusLight light={c.light} />}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{c.name}</p>
        <p className="truncate text-xs text-text-dim">
          {c.accountLabel ??
            (c.light === 'grey' ? (ADD_COMMAND[c.id] ?? 'Non collegato') : (c.detail ?? 'Collegato'))}
        </p>
      </div>
      <Button size="sm" onClick={() => onCheck(c.id)} disabled={testing === c.id}>
        Verifica
      </Button>
    </li>
  );
  return (
    <div className="flex flex-col gap-5">
      <h2 className="font-display text-xl">Connettori MCP</h2>
      <div>
        <p className="mb-2 text-sm font-semibold">Personali: entri con il tuo login e usi i tuoi crediti</p>
        <ul className="flex flex-col gap-2">{mine.map(row)}</ul>
      </div>
      {agency.length > 0 ? (
        <div>
          <p className="mb-2 text-sm font-semibold">
            Dell&rsquo;agenzia: lo stesso account per tutto il workspace
          </p>
          <ul className="flex flex-col gap-2">{agency.map(row)}</ul>
        </div>
      ) : null}
    </div>
  );
}
