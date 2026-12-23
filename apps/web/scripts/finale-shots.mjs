// Screenshot finali della Caverna con i 19 eroi (Playwright, GPU vera; `PW_SW=1` = SwiftShader).
//   node scripts/finale-shots.mjs [baseUrl]
// In screenshots/finale/: caverna-insieme-1440.png e -1100.png, primo piano di tre postazioni (Pia, Zeno, Dario in
// `working`, con i loro pezzi di lavoro), caverna-390.png (telefono: vista 2D), e, per il Capo, approvazioni-piano-zeno-1440/390.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3100';
const software = process.env.PW_SW === '1';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'finale');
mkdirSync(out, { recursive: true });
const SP = '00000000-0000-4000-8000-000000000002';
const session = {
  userId: '00000000-0000-4000-8000-0000000000a1',
  displayName: 'Giovanni',
  email: 'giovanni@example.com',
  avatarColor: '#F1B855',
};
const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL ?? 'msedge',
  args: software
    ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl']
    : ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const open = async (w, h, path, { dsf = 1, touch = false } = {}) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: dsf,
    hasTouch: touch,
    locale: 'it-IT',
  });
  await ctx.addInitScript(
    ([s, ws]) => {
      localStorage.setItem('hq.session', JSON.stringify(s));
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.onboarded.${s.userId}`, '1');
      localStorage.setItem(`hq.tutorial.${s.userId}`, '1');
    },
    [session, SP],
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${base}${path}${path.includes('?') ? '&' : '?'}dati=fixture`, {
    waitUntil: 'domcontentloaded',
  });
  return { ctx, page, errors };
};
const ready = async (page) => {
  await page.waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, {
    timeout: 120000,
  });
  await page
    .waitForFunction(() => (window.__hqAgents?.size ?? 0) >= 19, null, { timeout: 120000 })
    .catch(() => {});
  await page.waitForTimeout(3500);
};
const mode = (page) => page.evaluate(() => document.body.textContent.match(/Vista [23]D[^.]*/)?.[0] ?? '?');

for (const w of [1440, 1100]) {
  const { ctx, page, errors } = await open(w, 900, '/caverna?vista=3d');
  await ready(page);
  await page.screenshot({ path: join(out, `caverna-insieme-${w}.png`) });
  console.log(`insieme ${w}:`, await mode(page), errors.length ? errors.slice(0, 3) : 'ok');
  await ctx.close();
}
for (const [slug, nome, full] of [
  ['kara-danvers', 'pia', 'Kara Danvers'],
  ['nick-fury', 'zeno', 'Nick Fury'],
  ['oliver-queen', 'dario', 'Oliver Queen'],
]) {
  const { ctx, page, errors } = await open(1440, 900, '/caverna?vista=3d');
  await ready(page);
  await page.evaluate((s) => window.__hqAgents.get(s)?.force('working'), slug);
  // la selezione passa dal pulsante accessibile della postazione: il clic sul 3D puo' colpire la vicina
  await page.getByRole('button', { name: `Seleziona la postazione di ${full}` }).evaluate((el) => el.click());
  await page.waitForTimeout(5500);
  await page.screenshot({ path: join(out, `primo-piano-${nome}-1440.png`) });
  const inView = await page.evaluate(
    () => [...window.__hqAgents.values()].filter((a) => a.lod.inView).length,
  );
  console.log(
    `primo piano ${nome}:`,
    await mode(page),
    `personaggi in campo: ${inView}/19`,
    errors.length ? errors.slice(0, 3) : 'ok',
  );
  await ctx.close();
}
{
  const { ctx, page, errors } = await open(390, 844, '/caverna', { dsf: 2, touch: true });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: join(out, 'caverna-390.png'), fullPage: true });
  console.log('390:', await mode(page), errors.length ? errors.slice(0, 3) : 'ok');
  await ctx.close();
}
await browser.close();
