import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource-variable/saira/wdth.css';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SwRegister } from '@/components/sw-register';
import { ToastProvider } from '@/components/toast';
import { DataProvider } from '@/data/provider';
import { AppProvider } from '@/lib/app-context';
import { appUrlFromEnv } from '../../server/app-url.ts';
import './globals.css';

export const metadata: Metadata = {
  // serve all'anteprima dei link (opengraph-image.png), che vuole un indirizzo completo
  metadataBase: URL.canParse(appUrlFromEnv(process.env)) ? new URL(appUrlFromEnv(process.env)) : undefined,
  title: { default: 'HQ Lab · La Caverna', template: '%s · HQ Lab' },
  description: 'Il centro di comando in cui il tuo team di agenti lavora sui clienti.',
  applicationName: 'HQ Lab',
  icons: { icon: '/icon.svg', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'HQ Lab', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  // colore scritto per esteso: qui le variabili CSS non valgono (è `--color-cave`)
  themeColor: '#0a0c1c',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // la tastiera virtuale restringe la pagina (Android): la casella della chat resta visibile
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it">
      <body>
        <DataProvider>
          <AppProvider>
            <ToastProvider>{children}</ToastProvider>
            <SwRegister />
          </AppProvider>
        </DataProvider>
      </body>
    </html>
  );
}
