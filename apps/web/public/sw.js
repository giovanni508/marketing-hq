// Service worker di HQ Lab. Fa solo tre cose:
//  1) esiste, perche' Android proponga l'installazione dell'app;
//  2) mostra le notifiche push (evento `push`);
//  3) al tocco su una notifica apre la pagina giusta dell'app (evento `notificationclick`).
// NON intercetta ne' mette in cache nulla (ne' pagine ne' /api): i dati di lavoro vengono sempre dal server.
//
// Le notifiche portano solo titolo generico, tipo e nome del cliente: mai il testo di bozze, recensioni o messaggi.
// Il percorso da aprire e' validato qui (solo pagine interne): una notifica non puo' mandare altrove.
//
// Per disinstallarlo da tutti i dispositivi: sostituire questo file con uno che fa solo
//   self.addEventListener('install', () => self.skipWaiting());
//   self.addEventListener('activate', () => self.registration.unregister());
// e togliere <SwRegister /> dal layout.
//
// ATTENZIONE: `safePath` ripete la regola di `isInternalPath` (packages/core/src/push/paths.ts): un test
// (apps/web/server/push/sw.test.ts) li confronta sugli stessi casi. Se cambi una, cambia l'altra.
const FALLBACK = '/caverna';

function safePath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 300) return FALLBACK;
  if (p.charAt(0) !== '/' || p.charAt(1) === '/' || p.charAt(1) === '\\') return FALLBACK;
  for (let i = 0; i < p.length; i++) {
    const c = p.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f || c === 0x5c) return FALLBACK;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(p);
  } catch (e) {
    return FALLBACK;
  }
  if (/(^|[/\\])\.\.([/\\]|$)/.test(decoded) || decoded.indexOf('//') === 0 || decoded.indexOf('\\') !== -1)
    return FALLBACK;
  return p;
}

const text = (v, max, fallback) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fallback;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Ogni push DEVE mostrare una notifica (userVisibleOnly): anche se il contenuto non si legge, ne esce una generica.
self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch (e) {
    data = null;
  }
  if (!data || typeof data !== 'object') data = {};
  const options = {
    body: text(data.body, 200, 'Novità in HQ Lab'),
    icon: '/icons/icon-192.png',
    tag: text(data.tag, 80, 'hq'),
    data: { url: safePath(data.url) },
  };
  event.waitUntil(self.registration.showNotification(text(data.title, 60, 'HQ Lab'), options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data;
  const path = safePath(d && typeof d === 'object' ? d.url : null);
  const target = new URL(path, self.location.origin);
  // difesa in piu': la destinazione resta sempre la nostra origine
  const href = target.origin === self.location.origin ? target.href : self.location.origin + FALLBACK;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
      for (const c of list) {
        if (new URL(c.url).origin !== self.location.origin) continue;
        try {
          const nav = 'navigate' in c ? await c.navigate(href) : null;
          const w = nav || c;
          if (w && 'focus' in w) await w.focus();
          return;
        } catch (e) {
          // la finestra non si lascia guidare (alcuni browser): se ne apre una nuova
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(href);
    }),
  );
});
