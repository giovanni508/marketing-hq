'use client';

import { Button, Field, Input, Panel, PersonAvatar } from '@hq/ui';
import { motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { WorkOrb } from '@/components/work-orb';
import { useApp } from '@/lib/app-context';
import { useReducedMotion } from '@/lib/hooks';
import { loginErrorText } from '@/lib/login-errors';

const PERSONAS = [
  { email: 'giovanni@example.com', name: 'Giovanni', role: 'Capo', color: 'var(--color-signal)' },
  { email: 'socio.demo@example.com', name: 'Socio Demo', role: 'Manager', color: 'var(--color-info)' },
  {
    email: 'operatore.demo@example.com',
    name: 'Operatore Demo',
    role: 'Operatore',
    color: 'var(--color-live)',
  },
  { email: 'ospite.demo@example.com', name: 'Ospite Demo', role: 'Viewer', color: 'var(--color-violet)' },
];

export default function LoginPage() {
  const { signIn, authMode, ready, session } = useApp();
  const production = authMode === 'supabase';
  const router = useRouter();
  const reduce = useReducedMotion();
  const [email, setEmail] = useState('');
  const [step, setStep] = useState<'form' | 'sent'>('form');
  const [busy, setBusy] = useState<null | 'link' | 'google'>(null);
  const [error, setError] = useState<string | null>(null);

  // errori di ritorno dall'accesso (link scaduto, Google rifiutato…) e sessione già aperta
  useEffect(() => {
    const text = loginErrorText(new URLSearchParams(window.location.search).get('errore'));
    if (text) setError(text);
  }, []);
  useEffect(() => {
    if (production && ready && session) router.replace('/workspace');
  }, [production, ready, session, router]);

  async function enter(method: 'magic-link' | 'google', address: string) {
    setBusy(method === 'google' ? 'google' : 'link');
    setError(null);
    try {
      const r = await signIn({ method, email: address });
      if (r.kind === 'redirect') {
        window.location.assign(r.url);
        return;
      }
      if (r.kind === 'email_sent') {
        setStep('sent');
        setBusy(null);
        return;
      }
      router.replace('/workspace');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Accesso non riuscito.');
      setStep('form');
      setBusy(null);
    }
  }

  const fade = (i: number) =>
    reduce
      ? {}
      : {
          initial: { opacity: 0, y: 14 },
          animate: { opacity: 1, y: 0 },
          transition: { delay: 0.08 * i, duration: 0.5, ease: [0.16, 1, 0.3, 1] as const },
        };

  return (
    <AuthShell>
      <motion.h1 {...fade(0)} className="font-display text-3xl leading-tight sm:text-4xl">
        Entra nella Caverna
      </motion.h1>
      <motion.p {...fade(1)} className="mt-2 text-sm text-text-dim">
        Accedi con un link inviato alla tua email oppure con Google.
      </motion.p>

      {step === 'form' ? (
        <motion.div {...fade(2)} className="mt-7 flex flex-col gap-5">
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
                setError('Inserisci un indirizzo email valido, ad esempio nome@agenzia.it.');
                return;
              }
              setError(null);
              // produzione: il link parte davvero (e si legge "controlla la posta"); demo: si apre dal pulsante
              if (production) void enter('magic-link', email.trim());
              else setStep('sent');
            }}
          >
            <Field label="Email di lavoro" error={error}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="nome@agenzia.it"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                />
              )}
            </Field>
            <Button type="submit" variant="primary" size="lg" disabled={busy != null}>
              {busy === 'link' ? <WorkOrb /> : null}
              {busy === 'link' ? 'Mando il link…' : 'Invia il link di accesso'}
            </Button>
          </form>
          <div className="flex items-center gap-3 text-xs text-text-faint">
            <span className="h-px flex-1 bg-line" />
            oppure
            <span className="h-px flex-1 bg-line" />
          </div>
          <Button
            size="lg"
            disabled={busy != null}
            onClick={() => void enter('google', production ? '' : email.trim() || 'giovanni@example.com')}
          >
            {busy === 'google' ? <WorkOrb /> : <GoogleMark />}
            {busy === 'google' ? 'Apro Google…' : 'Continua con Google'}
          </Button>

          {production ? null : (
            <Panel flat className="p-4" tone>
              <p className="text-sm font-semibold">Modalità demo</p>
              <p className="mt-1 text-xs text-text-dim">
                Scegli una persona per provare i ruoli: cambiano i permessi su approvazioni, spese e team.
              </p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {PERSONAS.map((p) => (
                  <li key={p.email}>
                    <button
                      type="button"
                      onClick={() => {
                        setEmail(p.email);
                        setError(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-ctl border border-line bg-surface-2 p-2 text-left transition-colors hover:bg-surface-3 aria-pressed:border-signal"
                      aria-pressed={email === p.email}
                    >
                      <PersonAvatar name={p.name} color={p.color} size={28} />
                      <span className="min-w-0 text-xs leading-tight">
                        <span className="block truncate font-semibold text-text">{p.name}</span>
                        <span className="text-text-dim">{p.role}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </motion.div>
      ) : (
        <motion.div
          initial={reduce ? false : { opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          className="mt-7"
        >
          <Panel tone className="flex flex-col gap-4 p-6">
            <p className="font-display text-xl">Controlla la posta</p>
            <p className="text-sm text-text-dim">
              Ti ho scritto a <strong className="text-text">{email}</strong>. Il link funziona una volta sola.
            </p>
            {production ? (
              <p className="text-xs text-text-faint">
                Aprilo dallo stesso telefono o da un altro computer: funziona ovunque. Non lo trovi? Guarda
                nella posta indesiderata, oppure entra con Google.
              </p>
            ) : (
              <p className="rounded-ctl border border-line bg-cave-deep p-3 text-xs text-text-faint">
                Simulazione: nell&rsquo;app vera il link arriva da Supabase Auth. Qui puoi aprirlo con il
                pulsante.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {production ? null : (
                <Button
                  variant="primary"
                  disabled={busy != null}
                  onClick={() => void enter('magic-link', email.trim())}
                >
                  {busy ? <WorkOrb /> : null}
                  {busy ? 'Entro…' : 'Apri il link'}
                </Button>
              )}
              <Button variant="ghost" onClick={() => setStep('form')}>
                Usa un&rsquo;altra email
              </Button>
            </div>
          </Panel>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-bad">
              {error}
            </p>
          ) : null}
        </motion.div>
      )}
    </AuthShell>
  );
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22 12.200c0-.7-.1-1.400-.2-2H12v3.900h5.600a4.800 4.800 0 0 1-2.100 3.100v2.600h3.400c2-1.800 3.100-4.500 3.100-7.600z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.800 0 5.100-.9 6.800-2.500l-3.400-2.600c-.9.600-2.100 1-3.400 1-2.600 0-4.800-1.800-5.600-4.100H2.900v2.700A10 10 0 0 0 12 22z"
      />
      <path
        fill="#FBBC05"
        d="M6.400 14c-.2-.6-.3-1.300-.3-2s.1-1.400.3-2V7.300H2.900a10 10 0 0 0 0 9.400L6.400 14z"
      />
      <path
        fill="#EA4335"
        d="M12 5.900c1.500 0 2.800.5 3.900 1.500l2.900-2.900A10 10 0 0 0 2.900 7.300L6.400 10C7.200 7.700 9.400 5.900 12 5.900z"
      />
    </svg>
  );
}
