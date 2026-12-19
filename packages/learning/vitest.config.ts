import { defineConfig } from 'vitest/config';

// Con tutta la suite in parallelo (turbo) l'avvio di PGlite con le migrazioni e dei processi Node veri supera i
// 5 s / 10 s di default: i test non devono fallire per il carico della macchina.
export default defineConfig({
  test: {
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
