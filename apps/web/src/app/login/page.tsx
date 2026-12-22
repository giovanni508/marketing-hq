'use client';

import { Button, Field, Input, PersonAvatar } from '@hq/ui';
import { motion } from 'motion/react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { keepFocus } from '@/components/keep-focus';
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
  /** L'indirizzo scritto non va: si dice sotto il campo. */
  const [wrongEmail, setWrongEmail] = useState(false);
  /** Tutto il resto (rete, troppi link, link scaduto, Google rifiutato): non è colpa di ciò che è scritto nel campo. */
  const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const moved = useRef(false);

  // la schermata cambia sotto le dita: il fuoco va su ciò che conta adesso, non si perde con il pulsante che sparisce
  function go(next: 'form' | 'sent') {
    moved.current = true;
    setStep(next);
  }
  useEffect(() => {
    if (moved.current) (step === 'sent' ? title : field).current?.focus();
  }, [step]);
  // si torna qui da Google con «indietro»: il browser rimette la pagina com'era, con i pulsanti ancora in attesa
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  // errori di ritorno dall'accesso (link scaduto, Google rifiutato…) e sessione già aperta
  useEffect(() => {
    const text = loginErrorText(new URLSearchParams(window.location.search).get('errore'));
    if (text) setError(text);
  }, []);
  useEffect(() => {
    if (production && ready && session) router.replace('/workspace');
  }, [production, ready, session, router]);

  async function enter(method: 'magic-link' | 'google', address: string) {
    const refocus = keepFocus();
    setBusy(method === 'google' ? 'google' : 'link');
    setError(null);
    try {
      const r = await signIn({ method, email: address });
      if (r.kind === 'redirect') {
        window.location.assign(r.url);
        return;
      }
      if (r.kind === 'email_sent') {
        go('sent');
        setBusy(null);
        return;
      }
      router.replace('/workspace');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Accesso non riuscito.');
      go('form');
      setBusy(null);
      refocus();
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

  // Google per primo: finché manca un SMTP nostro, Supabase limita le email di accesso e spesso il link non arriva
  const google = (
    <Button
      variant="primary"
      size="lg"
      busy={busy === 'google'}
      disabled={busy != null}
      onClick={() => void enter('google', production ? '' : email.trim() || 'giovanni@example.com')}
    >
      {busy === 'google' ? null : (
        <span className="grid size-6 place-items-center rounded-full bg-white">
          <GoogleMark />
        </span>
      )}
      {busy === 'google' ? 'Apro Google…' : 'Continua con Google'}
    </Button>
  );

  return (
    <AuthShell>
      <motion.h1
        key={step}
        ref={title}
        tabIndex={-1}
        {...fade(0)}
        className="font-display text-3xl leading-tight outline-none sm:text-4xl"
      >
        {step === 'form' ? 'Entra nella Caverna' : 'Controlla la posta'}
      </motion.h1>

      {step === 'form' ? (
        <>
          <motion.p {...fade(1)} className="mt-2 text-sm text-text-dim">
            Usa l’account Google dell’agenzia, senza password.
          </motion.p>
          <motion.div {...fade(2)} className="mt-7 flex flex-col gap-5">
            {error ? (
              <p
                role="alert"
                className="rounded-ctl border border-bad/40 bg-bad-surface px-3.5 py-3 text-sm text-bad-text"
              >
                {error}
              </p>
            ) : null}
            {google}
            <div className="flex items-center gap-3 text-xs text-text-dim">
              <span className="h-px flex-1 bg-line" />
              oppure con un link per email
              <span className="h-px flex-1 bg-line" />
            </div>
            <form
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
                  setWrongEmail(true);
                  field.current?.focus();
                  return;
                }
                // produzione: il link parte davvero (e si legge "controlla la posta"); demo: si apre dal pulsante
                if (production) void enter('magic-link', email.trim());
                else go('sent');
              }}
            >
              <Field
                label="Email di lavoro"
                error={wrongEmail ? 'Inserisci un indirizzo email valido, ad esempio nome@agenzia.it.' : null}
              >
                {({ id, describedBy, invalid }) => (
                  <Input
                    ref={field}
                    id={id}
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="nome@agenzia.it"
                    className="h-12"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setWrongEmail(false);
                    }}
                    aria-describedby={describedBy}
                    aria-invalid={invalid}
                  />
                )}
              </Field>
              <Button type="submit" size="lg" busy={busy === 'link'} disabled={busy != null}>
                {busy === 'link' ? 'Mando il link…' : 'Invia il link di accesso'}
              </Button>
            </form>
            {production ? null : (
              <div className="border-t border-line pt-4">
                <p id="persone-demo" className="text-xs text-text-dim">
                  Demo: scegli una persona per provare il suo ruolo.
                </p>
                <ul aria-labelledby="persone-demo" className="mt-2 grid grid-cols-2 gap-1.5">
                  {PERSONAS.map((p) => (
                    <li key={p.email}>
                      <button
                        type="button"
                        onClick={() => {
                          setEmail(p.email);
                          setWrongEmail(false);
                          setError(null);
                        }}
                        className="flex min-h-11 w-full items-center gap-2.5 rounded-ctl border border-transparent p-1.5 text-left transition-colors hover:bg-surface-3/50 aria-pressed:border-line-strong aria-pressed:bg-surface-3/80"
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
              </div>
            )}
          </motion.div>
        </>
      ) : (
        <motion.div {...fade(1)} className="mt-3 flex flex-col gap-4 text-sm text-text-dim">
          <p className="text-base">
            Ti ho scritto a <strong className="font-semibold text-text">{email.trim()}</strong>.
          </p>
          {production ? (
            <>
              <p>Il link funziona una volta sola, da qualsiasi telefono o computer.</p>
              <p>Non lo trovi? Guarda nella posta indesiderata, oppure entra con Google.</p>
            </>
          ) : (
            <p>
              Il link funziona una volta sola. Simulazione: nell&rsquo;app vera arriva da Supabase Auth, qui
              lo apri con il pulsante.
            </p>
          )}
          <div className="flex flex-col gap-2 pt-1">
            {production ? (
              google
            ) : (
              <Button
                variant="primary"
                size="lg"
                busy={busy != null}
                onClick={() => void enter('magic-link', email.trim())}
              >
                {busy ? 'Entro…' : 'Apri il link'}
              </Button>
            )}
            <Button size="lg" variant="ghost" disabled={busy != null} onClick={() => go('form')}>
              Usa un&rsquo;altra email
            </Button>
          </div>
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
