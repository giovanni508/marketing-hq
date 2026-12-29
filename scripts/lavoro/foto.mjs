// biome-ignore-all lint/suspicious/noUndeclaredEnvVars: si lancia a mano, fuori da turbo
// Fotografa le pagine del server di prova (scripts/lavoro/server-prova.sh) e segnala errori, scorrimento di lato e
// caricamenti che non finiscono.
//   node scripts/lavoro/foto.mjs <cartella> <LxA> "nome=/percorso;clic=testo;attesa=500" …
// Passi: clic, bottone, sel, tasto, scrivi, scorri, dentro, attesa. Variabili: BASE, PAR (1 o 2), WAIT, MODE=2d, FULL=1,
// DATI=fixture (i dati di esempio nel browser, senza server).
// Da Git Bash serve MSYS_NO_PATHCONV=1, altrimenti i percorsi diventano cartelle di Windows.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { chromium } = require('playwright');
const [out, size, ...pages] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const base = process.env.BASE ?? 'http://127.0.0.1:3400';
const N = Math.min(2, Number(process.env.PAR ?? 2));
const WAIT = Number(process.env.WAIT ?? 1500);
mkdirSync(out, { recursive: true });
const uid = '00000000-0000-4000-8000-0000000000a1';
const b = await chromium.launch({
  channel: 'msedge',
  args: [
    '--use-angle=d3d11',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--force-color-profile=srgb',
  ],
});
const ctx = await b.newContext({
  viewport: { width: w, height: h },
  deviceScaleFactor: 1,
  locale: 'it-IT',
  hasTouch: w < 768,
  isMobile: w < 768,
});
await ctx.addInitScript(
  ([uid, ws, mode, client, data]) => {
    if (client) localStorage.setItem(`hq.client.${ws}`, client);
    localStorage.setItem('hq.data', data);
    if (data === 'fixture')
      localStorage.setItem(
        'hq.session',
        JSON.stringify({ userId: uid, displayName: 'Giovanni', email: 'giovanni@example.com' }),
      );
    localStorage.setItem('hq.ws', ws);
    localStorage.setItem(`hq.onboarded.${uid}`, '1');
    localStorage.setItem(`hq.tutorial.${uid}`, '1');
    if (mode) localStorage.setItem('hq.cave.mode', mode);
  },
  [
    uid,
    '00000000-0000-4000-8000-000000000002',
    process.env.MODE ?? '',
    process.env.CLIENT ?? '',
    process.env.DATI ?? 'backend',
  ],
);
const r = await ctx.request
  .post(`${base}/api/hq/rpc`, {
    data: { method: 'signIn', args: [{ method: 'google', email: 'giovanni@example.com' }] },
  })
  .catch((e) => ({ status: () => String(e) }));
if (r.status() !== 200) console.log('accesso', r.status());
const queue = [...pages];
async function worker() {
  while (queue.length) {
    const pg = queue.shift();
    const [head, ...steps] = pg.split(';');
    const name = head.slice(0, head.indexOf('='));
    const path = head.slice(head.indexOf('=') + 1);
    const p = await ctx.newPage();
    const errs = [];
    p.on(
      'console',
      (m) =>
        m.type() === 'error' &&
        !m.text().startsWith('Failed to load resource') &&
        errs.push(m.text().slice(0, 300)),
    );
    p.on(
      'response',
      (r) =>
        r.status() >= 400 &&
        !r.url().includes('realtime-token') &&
        errs.push(`${r.status()} ${r.url().replace(base, '')}`),
    );
    p.on('pageerror', (e) => errs.push(`PAGEERROR ${e.message.slice(0, 300)}`));
    try {
      await p.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.waitForSelector('main, form', { timeout: 40000 });
      await p
        .waitForFunction(
          () =>
            !document.querySelector('main [aria-busy="true"]') &&
            !!document.querySelector('main')?.textContent.trim(),
          null,
          { timeout: 25000 },
        )
        .catch(() => errs.push('ANCORA IN CARICAMENTO'));
      await p.waitForTimeout(WAIT);
      for (const s of steps) {
        const [k, v] = [s.slice(0, s.indexOf('=')), s.slice(s.indexOf('=') + 1)];
        if (k === 'clic') await p.getByText(v, { exact: false }).first().click({ timeout: 8000 });
        else if (k === 'bottone')
          await p
            .getByRole('button', { name: new RegExp(v) })
            .first()
            .click({ timeout: 8000 });
        else if (k === 'sel') await p.locator(v).first().click({ timeout: 8000 });
        else if (k === 'tasto') await p.keyboard.press(v);
        else if (k === 'scrivi') await p.keyboard.type(v);
        else if (k === 'scorri')
          await p.evaluate((y) => {
            const s = document.querySelector('[data-scheda]');
            (s && s.scrollHeight > s.clientHeight ? s : document.scrollingElement).scrollTop = Number(y);
          }, v);
        else if (k === 'dentro')
          await p.evaluate((x) => {
            const [sel, y] = x.split('@');
            const e = document.querySelector(sel);
            if (e) e.scrollTop = Number(y);
          }, v);
        else if (k === 'attesa') await p.waitForTimeout(Number(v));
        await p.waitForTimeout(700);
      }
      const info = await p.evaluate(() => {
        const de = document.documentElement;
        const wide = [];
        for (const el of document.querySelectorAll('main *')) {
          const r = el.getBoundingClientRect();
          if (
            r.width > 0 &&
            r.right > innerWidth + 1 &&
            !el.closest('[data-allow-scroll-x]') &&
            getComputedStyle(el).position !== 'fixed'
          )
            wide.push(`${el.tagName}.${String(el.className).slice(0, 50)} ${Math.round(r.right)}`);
        }
        const s = document.querySelector('[data-scheda]');
        return {
          sx: de.scrollWidth - de.clientWidth,
          schedaSx: s ? s.scrollWidth - s.clientWidth : 0,
          wide: wide.slice(0, 3),
        };
      });
      await p.screenshot({ path: `${out}/${name}.png`, fullPage: process.env.FULL === '1' });
      console.log(
        name,
        info.sx > 0 || info.schedaSx > 0 ? `SCORRE DI LATO ${JSON.stringify(info)}` : 'ok',
        errs.length ? [...new Set(errs)].join(' | ') : '',
      );
    } catch (e) {
      console.log(name, 'ERRORE', String(e).slice(0, 300), errs.join(' | '));
      await p.screenshot({ path: `${out}/${name}.png` }).catch(() => {});
    }
    await p.close();
  }
}
await Promise.all(Array.from({ length: N }, worker));
await b.close();
