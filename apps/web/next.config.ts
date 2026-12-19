import type { NextConfig } from 'next';

const config: NextConfig = {
  // I pacchetti interni sono "just-in-time": esportano TypeScript, Next.js li transpila.
  transpilePackages: ['@hq/connectors', '@hq/core', '@hq/ui'],
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {},
};

export default config;
