// Screenshot di ogni schermata a 1440 px e 390 px in apps/web/screenshots/.
// Uso: node scripts/screenshots.mjs [baseUrl] [filtro]   (il server deve essere attivo: pnpm --filter @hq/web dev)
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:3100';
const only = process.argv[3];
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots');
mkdirSync(out, { recursive: true });

const SP = '00000000-0000-4000-8000-000000000002';
const sessions = {
  giovanni: {
    userId: '00000000-0000-4000-8000-0000000000a1',
    displayName: 'Giovanni',
    email: 'giovanni@example.com',
    avatarColor: '#F1B855',
  },
  operatore: {
    userId: '00000000-0000-4000-8000-0000000000a3',
    displayName: 'Operatore Demo',
    email: 'operatore.demo@example.com',
    avatarColor: '#86EADB',
  },
};

/** nome, percorso, utente, attesa dopo il caricamento (ms), azioni facoltative */
const pages = [
  ['01-login', '/login', null, 900],
  ['02-workspace', '/workspace', 'giovanni', 1200],
  ['03-onboarding', '/onboarding', 'giovanni', 1500],
  ['04-caverna-3d', '/caverna?vista=3d', 'giovanni', 5500],
  ['05-caverna-2d', '/caverna?vista=2d', 'giovanni', 2500],
  ['06-clienti', '/clienti', 'giovanni', 1800],
  ['07-cliente', '/clienti/palestra-demo-pilota', 'giovanni', 2200],
  ['08-agente', '/agenti/tony-stark', 'giovanni', 2200],
  ['09-approvazioni', '/approvazioni', 'giovanni', 2200],
  ['10-live', '/live', 'giovanni', 3500],
  ['11-team', '/team', 'giovanni', 2000],
  ['12-connessioni', '/connessioni', 'giovanni', 2000],
  ['13-costi', '/costi', 'giovanni', 2000],
  ['14-memoria', '/memoria', 'giovanni', 2000],
  ['15-apprendimento', '/apprendimento', 'giovanni', 2000],
  ['16-agenti', '/agenti', 'giovanni', 1800],
  ['17-approvazioni-operatore', '/approvazioni', 'operatore', 2200],
  ['18-errore-connessioni', '/connessioni?simulaErrore=connectors', 'giovanni', 2200],
  ['19-vuoto-clienti-giovanni', '/clienti', 'giovanni', 1800, 'giovanni-ws'],
  ['20-caricamento-caverna', '/caverna?vista=2d', 'giovanni', 60],
];

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL ?? 'msedge',
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
  ],
});
for (const [w, h, tag] of [
  [1440, 900, '1440'],
  [390, 844, '390'],
]) {
  for (const [name, path, user, wait, opt] of pages) {
    if (only && !name.includes(only)) continue;
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: tag === '390' ? 2 : 1,
      hasTouch: tag === '390',
      locale: 'it-IT',
    });
    if (user) {
      await ctx.addInitScript(
        ([s, ws, uid]) => {
          localStorage.setItem('hq.session', JSON.stringify(s));
          localStorage.setItem('hq.ws', ws);
          localStorage.setItem(`hq.onboarded.${uid}`, '1');
          localStorage.setItem(`hq.tutorial.${uid}`, '1');
        },
        [
          sessions[user],
          opt === 'giovanni-ws' ? '00000000-0000-4000-8000-000000000001' : SP,
          sessions[user].userId,
        ],
      );
    }
    if (name.includes('agente'))
      await ctx.addInitScript(
        (id) => localStorage.setItem('hq.client.00000000-0000-4000-8000-000000000002', id),
        '00000000-0000-4000-8000-0000000000c1',
      );
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + path, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(wait);
    await page.screenshot({
      path: join(out, `${name}-${tag}.png`),
      fullPage: !!(tag === '390' || name === '17-approvazioni-operatore'),
    });
    console.log(`${name}-${tag}`, errors.length ? `ERRORI: ${errors.slice(0, 3).join(' | ')}` : 'ok');
    await ctx.close();
  }
}
await browser.close();
