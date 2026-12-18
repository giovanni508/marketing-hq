import { Balloon, SpeedLines } from '@hq/ui';
import type { ReactNode } from 'react';
import { Logo } from './logo';

/** Cornice delle pagine prima della Caverna (login, workspace, onboarding): vignetta manga a sinistra, contenuto a destra. */
export function AuthShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden border-r-2 border-ink bg-cave-deep lg:block">
        <SpeedLines color="#f1b855" x="38%" y="46%" />
        <div
          className="tone tone-dense absolute inset-0"
          style={{ ['--tone-mask' as string]: 'radial-gradient(circle at 20% 90%, #000, transparent 60%)' }}
        />
        <div className="relative flex h-full flex-col justify-between p-10">
          <Logo />
          <div className="max-w-md">
            <p
              className="font-display text-5xl leading-[1.05] tracking-tight text-text"
              style={{ textShadow: '4px 4px 0 #8a5b12' }}
            >
              La Caverna è accesa.
            </p>
            <Balloon className="mt-8 max-w-sm" accent="#f1b855">
              Capo, il team è già al lavoro: recensioni, annunci, briefing. Entra e dai un&rsquo;occhiata.
              <span className="mt-1.5 block text-xs font-semibold text-paper-dim">Nick Fury</span>
            </Balloon>
          </div>
          <p className="text-xs text-text-faint">
            Uso interno. Ogni azione reale passa dalla tua approvazione.
          </p>
        </div>
      </aside>
      <section className="flex min-h-dvh flex-col px-5 py-8 sm:px-10">
        <div className="mb-8 lg:hidden">
          <Logo />
        </div>
        <div className={`m-auto w-full ${wide ? 'max-w-3xl' : 'max-w-md'}`}>{children}</div>
      </section>
    </main>
  );
}
