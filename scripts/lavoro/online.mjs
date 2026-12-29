// Dopo un'uscita: apre l'app online senza accesso, da computer e da telefono, e segnala errori.
//   node scripts/lavoro/online.mjs <cartella per le immagini>
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('playwright');
const U = 'https://web-two-pi-0s8gckkuip.vercel.app';
const out = process.argv[2];
const b = await chromium.launch({ channel: 'msedge', headless: true });
for (const [n, w, h] of [
  ['pc', 1440, 900],
  ['tel', 390, 844],
]) {
  const c = await b.newContext({ viewport: { width: w, height: h } });
  const p = await c.newPage();
  p.setDefaultTimeout(12000);
  const err = [];
  p.on('pageerror', (e) => err.push(`pagina: ${e.message.slice(0, 160)}`));
  p.on('console', (m) => m.type() === 'error' && err.push(`console: ${m.text().slice(0, 160)}`));
  p.on('response', (r) => r.status() >= 400 && err.push(`${r.status()} ${r.url().slice(0, 120)}`));
  for (const path of ['/', '/officina', '/chat', '/approvazioni']) {
    const r = await p.goto(U + path, { waitUntil: 'load' });
    await p.waitForTimeout(1800);
    const largo = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    console.log(
      n,
      path,
      r.status(),
      '->',
      new URL(p.url()).pathname,
      '| lato',
      largo,
      '|',
      (
        await p
          .locator('h1')
          .first()
          .textContent()
          .catch(() => '')
      ).slice(0, 60),
    );
  }
  await p.screenshot({ path: `${out}/online2-${n}.png` });
  console.log(n, 'errori:', [...new Set(err)].join(' || ') || 'nessuno');
  await c.close();
}
await b.close();
