// Service worker minimo: serve solo perche' Android proponga l'installazione.
// Non intercetta ne' mette in cache nulla (ne' pagine ne' /api): i dati di lavoro vengono sempre dal server.
// Per disinstallarlo da tutti i dispositivi: sostituire questo file con uno che fa solo
//   self.addEventListener('install', () => self.skipWaiting());
//   self.addEventListener('activate', () => self.registration.unregister());
// e togliere <SwRegister /> dal layout.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
