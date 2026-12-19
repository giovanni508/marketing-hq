// Service worker minimo: serve solo perche' Android proponga l'installazione.
// Non mette in cache nulla (ne' pagine ne' /api): i dati di lavoro restano sempre quelli del server.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {
  // niente respondWith: la richiesta va in rete come sempre
});
