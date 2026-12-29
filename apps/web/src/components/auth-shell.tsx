import type { ReactNode } from 'react';
import { CaveStill } from './cave/cave-still';
import { Logo } from './logo';

/** Pagine prima della Caverna (login, workspace, onboarding): la Caverna a tutto schermo e davanti una lastra. */
export function AuthShell({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <main className="relative isolate min-h-dvh overflow-x-clip bg-cave">
      <div className="fixed inset-0 -z-10">
        <CaveStill priority />
        {/* sul computer l'ombra in basso a sinistra tiene leggibile il testo dove passa l'anello luminoso del pavimento */}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(10_12_28/0.35),rgb(10_12_28/0.15)_30%,rgb(10_12_28/0.88))] lg:bg-[radial-gradient(70%_60%_at_0%_100%,rgb(10_12_28/0.7),rgb(10_12_28/0.5)_55%,transparent),linear-gradient(100deg,rgb(10_12_28/0.72),rgb(10_12_28/0.2)_52%,rgb(10_12_28/0.55))]" />
      </div>
      <div
        className={`mx-auto grid min-h-dvh w-full max-w-[1360px] grid-cols-[minmax(0,1fr)] content-between gap-10 px-4 py-6 sm:px-10 sm:py-10 ${
          wide ? '' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,29rem)] lg:content-stretch'
        }`}
      >
        <div className="flex flex-col justify-between gap-10">
          <Logo accendi />
          <div className={wide ? 'hidden' : 'max-w-xl max-lg:hidden'}>
            <p className="font-display text-[clamp(2.6rem,4.6vw,4.2rem)] leading-[0.98] text-balance text-text">
              La Caverna è accesa.
            </p>
            <p className="mt-5 max-w-[42ch] text-balance text-base text-text">
              Diciannove agenti, ognuno al suo posto. Tu dici cosa serve, loro lo preparano e ti chiedono
              l&rsquo;ok prima di toccare qualcosa di vero.
            </p>
          </div>
        </div>
        <section
          className={`lastra min-w-0 self-center break-words p-5 sm:p-7 ${wide ? 'mx-auto w-full max-w-3xl' : 'w-full max-lg:mx-auto max-lg:max-w-md'}`}
        >
          {children}
        </section>
      </div>
    </main>
  );
}
