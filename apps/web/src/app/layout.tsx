import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@fontsource/dela-gothic-one';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AppProvider } from '@/lib/app-context';
import { DataProvider } from '@/data/provider';
import { ToastProvider } from '@/components/toast';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'HQ Lab · La Caverna', template: '%s · HQ Lab' },
  description: 'Il centro di comando in cui il tuo team di agenti lavora sui clienti.',
};

export const viewport: Viewport = {
  themeColor: '#0b0f14',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="it">
      <body>
        <DataProvider>
          <AppProvider>
            <ToastProvider>{children}</ToastProvider>
          </AppProvider>
        </DataProvider>
      </body>
    </html>
  );
}
