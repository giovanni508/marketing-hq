'use client';

import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { useDataSource } from '@/data/provider';
import { useApp } from '@/lib/app-context';
import { useMediaQuery } from '@/lib/hooks';
import { useKeyboardFit } from '@/lib/use-keyboard-fit';
import { CaveStage, CaveStageProvider, useStage } from './cave/stage';
import { ChatDock } from './chat/chat-dock';
import { ClaudeCodeProvider } from './claude-code/provider';
import { CommandProvider } from './shell/command';
import { Deck } from './shell/deck';
import { DockProvider, useDock } from './shell/dock-context';
import { PhoneNav, PhoneTop } from './shell/phone-bars';
import { Rail } from './shell/rail';
import { TopBar } from './shell/top-bar';
import { TutorialProvider } from './tutorial/provider';

/**
 * Il guscio dell'app. Dietro a tutto c'è la Caverna, che non si smonta mai; davanti galleggiano la barra a sinistra,
 * quella in alto, la chat a destra e, in mezzo, la lastra con la schermata aperta. Cambiando schermata si muove solo
 * la lastra: scena, chat e barre restano dove sono.
 */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <CaveStageProvider>
      <DockProvider>
        <ClaudeCodeProvider>
          <TutorialProvider>
            <CommandProvider>
              <Frame>{children}</Frame>
            </CommandProvider>
          </TutorialProvider>
        </ClaudeCodeProvider>
      </DockProvider>
    </CaveStageProvider>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { workspaceId, clientId } = useApp();
  const ds = useDataSource();
  const { quality } = useStage();
  const phone = useMediaQuery('(max-width: 767px)');
  useKeyboardFit();

  // presenza: dove sto guardando
  useEffect(() => {
    if (!workspaceId) return;
    const view = pathname.split('/')[1] || 'caverna';
    ds.setPresence(workspaceId, { clientId, view });
  }, [ds, workspaceId, clientId, pathname]);

  return (
    <div data-quality={quality} className="min-h-dvh">
      <a href="#contenuto" className="skip-link">
        Vai al contenuto
      </a>
      <CaveStage />
      {phone ? (
        <div className="guscio relative z-10">
          <PhoneTop />
          <Deck>{children}</Deck>
          <PhoneNav />
        </div>
      ) : (
        // i vuoti tra un pezzo e l'altro lasciano passare i clic alla scena
        <div className="guscio pointer-events-none relative z-10 grid h-dvh grid-cols-[86px_minmax(0,1fr)_auto] grid-rows-[52px_minmax(0,1fr)] gap-2.5 overflow-hidden p-2.5">
          <Rail />
          <TopBar />
          <Deck>{children}</Deck>
          <ChatColumn hidden={pathname === '/chat'} />
        </div>
      )}
    </div>
  );
}

/**
 * Il posto della chat a destra. Su uno schermo largo la chat aperta sta accanto alla lastra; su uno stretto le passa
 * sopra, e nella griglia resta solo la striscia. Nella pagina Chat non serve: la conversazione è già a tutto schermo.
 */
function ChatColumn({ hidden }: { hidden: boolean }) {
  const { open, wide } = useDock();
  if (hidden) return null;
  return (
    <div
      className="chat-colonna pointer-events-auto relative z-20 h-full"
      data-aperta={open && wide ? '' : undefined}
    >
      <div className="absolute inset-y-0 right-0">
        <ChatDock />
      </div>
    </div>
  );
}
