// Screenshot "telefono" (375x812) e desktop (1440x900) delle schermate ottimizzate, + controllo scroll orizzontale.
// Uso: node scripts/mobile-shots.mjs <prima|dopo> [baseUrl] [filtro]   (server attivo, es. next dev -p 3200)
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const tag = process.argv[2] ?? 'dopo';
const base = process.argv[3] ?? 'http://127.0.0.1:3200';
const only = process.argv[4];
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'mobile');
mkdirSync(out, { recursive: true });

const pages = [
  ['caverna', '/caverna', 3000],
  ['chat', '/chat', 2500],
  ['approvazioni', '/approvazioni', 2500],
  [
    'approvazioni-bozza',
    '/approvazioni',
    2000,
    async (p) => {
      await p.locator('[aria-label="Elenco delle bozze"] button').first().click();
      await p.waitForTimeout(800);
    },
  ],
  [
    'approvazioni-modifica',
    '/approvazioni',
    2000,
    async (p) => {
      await p.locator('[aria-label="Elenco delle bozze"] button').first().click();
      await p.getByRole('button', { name: 'Modifica', exact: true }).click();
      await p
        .locator('#editor')
        .fill(
          'Grazie per la recensione, ci fa davvero piacere! Ti aspettiamo presto in palestra per un altro allenamento insieme, con il tuo programma sempre aggiornato dal nostro team di allenatori.',
        );
      await p.waitForTimeout(800);
    },
  ],
  ['live', '/live', 2500],
  ['clienti', '/clienti', 2000],
  ['cliente', '/clienti/palestra-demo-pilota', 2500],
  ['agenti', '/agenti', 2000],
  ['agente', '/agenti/clark-kent', 2500],
  ['team', '/team', 2000],
];

/** Accesso demo: Giovanni Capo, link finto, workspace Sales Process (la sessione sta nel cookie del contesto). */
async function demoLogin(page) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page
    .getByRole('button', { name: /Giovanni/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Invia il link di accesso' }).click();
  await page.getByRole('button', { name: 'Apri il link' }).click();
  await page.getByRole('button', { name: /Entra in Sales Process/ }).click();
  await page.waitForURL(/caverna|onboarding/, { timeout: 15000 });
  if (page.url().includes('onboarding'))
    await page.evaluate((id) => {
      localStorage.setItem(`hq.onboarded.${id}`, '1');
      localStorage.setItem(`hq.tutorial.${id}`, '1');
    }, '00000000-0000-4000-8000-0000000000a1');
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
for (const [w, h, vp] of [
  [375, 812, 'tel'],
  [1440, 900, 'pc'],
  ...(process.env.ORIZZ ? [[700, 390, 'orizz']] : []),
]) {
  for (const [name, path, wait, act] of pages) {
    if (only && !name.includes(only)) continue;
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: vp === 'pc' ? 1 : 2,
      hasTouch: vp !== 'pc',
      isMobile: vp !== 'pc',
      locale: 'it-IT',
    });
    const page = await ctx.newPage();
    await demoLogin(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + path, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(wait);
    if (act) await act(page).catch((e) => console.log('azione fallita', name, String(e).split('\n')[0]));
    const over = await page.evaluate(() => {
      const W = document.documentElement.clientWidth;
      const bad = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > W + 1 && !el.closest('[data-allow-scroll-x]')) {
          let p = el.parentElement;
          let clipped = false;
          while (p && p !== document.body) {
            const o = getComputedStyle(p).overflowX;
            if (o === 'auto' || o === 'scroll' || o === 'hidden' || o === 'clip') {
              clipped = true;
              break;
            }
            p = p.parentElement;
          }
          if (!clipped)
            bad.push(
              `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${Math.round(r.right)}`,
            );
        }
      }
      // bersagli di tocco sotto i 44 px (solo elementi visibili e non in linea dentro un testo)
      const small = [];
      for (const el of document.querySelectorAll(
        'a[href],button,input,select,textarea,[role=tab],[role=switch],[role=radio]',
      )) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
        if (el.matches('.sr-only,.skip-link') || el.closest('.sr-only')) continue;
        if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue;
        if (r.height < 43.5 || r.width < 43.5)
          small.push(
            `${(el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 22)} ${Math.round(r.width)}x${Math.round(r.height)}`,
          );
      }
      return {
        scrollW: document.documentElement.scrollWidth,
        W,
        bad: bad.slice(0, 4),
        small: small.slice(0, 6),
        nSmall: small.length,
      };
    });
    await page.screenshot({ path: join(out, `${tag}-${name}-${vp}.png`) });
    // pagina intera (la barra in basso fissa compare a meta' immagine: e' un limite dello screenshot, non un difetto)
    if (process.env.LUNGO && vp === 'tel' && name !== 'chat')
      await page.screenshot({ path: join(out, `${tag}-${name}-${vp}-lungo.png`), fullPage: true });
    console.log(
      `${tag}-${name}-${vp}`,
      over.scrollW > over.W ? `SCROLL-X ${over.scrollW}>${over.W}` : 'ok',
      over.bad.length ? over.bad.join(' | ') : '',
      over.nSmall ? `PICCOLI(${over.nSmall}): ${over.small.join(' | ')}` : '',
      errors.length ? `ERR ${errors[0]}` : '',
    );
    await ctx.close();
  }
}
await browser.close();
