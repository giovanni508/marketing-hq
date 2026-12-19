import type { MetadataRoute } from 'next';

/** App installabile (PWA): schermata intera, colori della Caverna. Nessuna cache dei dati: serve la rete. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'HQ Lab',
    short_name: 'HQ Lab',
    description: 'Il centro di comando in cui il tuo team di agenti lavora sui clienti.',
    lang: 'it',
    start_url: '/caverna',
    scope: '/',
    id: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#0b0f14',
    theme_color: '#0b0f14',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
