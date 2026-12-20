import type { NextConfig } from 'next';

/**
 * Su un hosting (Vercel) non c'è il server di HQ: il backend simulato vive sul computer (PGlite, Drive su disco,
 * agenti con Claude Code). Lì, se nessuno ha scelto diversamente, l'app parte con i dati dimostrativi nel browser
 * invece di chiamare un server che non c'è.
 */
const hostedDemo =
  !process.env.NEXT_PUBLIC_HQ_DATA && Boolean(process.env.VERCEL) && process.env.HQ_MODE !== 'simulated';

const config: NextConfig = {
  // I pacchetti interni sono "just-in-time": esportano TypeScript, Next.js li transpila.
  transpilePackages: ['@hq/connectors', '@hq/core', '@hq/ui'],
  reactStrictMode: true,
  poweredByHeader: false,
  // l'indicatore di sviluppo copre la barra dei connettori negli screenshot
  devIndicators: false,
  experimental: {},
  ...(hostedDemo ? { env: { NEXT_PUBLIC_HQ_DATA: 'fixture' } } : {}),
};

export default config;
