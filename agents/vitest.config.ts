import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // le prove della light avviano più processi l'una: con il PC occupato i 5 secondi di partenza non bastano
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
