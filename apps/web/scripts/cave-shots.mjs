// Screenshot della Caverna 3D (panoramica, primo piano della postazione di Kai, fallback 2D a 390) e misure di prestazione.
// Uso: node scripts/cave-shots.mjs [baseUrl] [--misure]   (server attivo su 3100; per le misure meglio `pnpm build && pnpm start`)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3100';
const measure = process.argv.includes('--misure');
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots');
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
  args: process.env.PW_GPU
    ? ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-webgl']
    : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const open = async (w, h, path, dsf = 1) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: dsf,
    hasTouch: w < 500,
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
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  const t0 = Date.now();
  await page.goto(base + path, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors, t0 };
};

// 1. panoramica 1440
{
  const { ctx, page, errors } = await open(1440, 900, '/caverna?vista=3d');
  await page
    .waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, { timeout: 60000 })
    .catch(() => {});
  const ready = await page.evaluate(
    () => performance.getEntriesByName('hq-cave-ready')[0]?.startTime ?? null,
  );
  await page.waitForTimeout(3500);
  await page.screenshot({ path: join(out, '04-caverna-3d-1440.png') });
  console.log(
    'panoramica',
    errors.length ? errors.slice(0, 3) : 'ok',
    'pronta a',
    ready && Math.round(ready),
    'ms',
  );
  if (measure) {
    const r = await page.evaluate(
      () =>
        new Promise((res) => {
          let n = 0;
          const t0 = performance.now();
          const tick = () => {
            n++;
            if (performance.now() - t0 < 5000) requestAnimationFrame(tick);
            else
              res({
                fps: n / ((performance.now() - t0) / 1000),
                info: (() => {
                  const i = window.__hqGl?.info;
                  return i
                    ? {
                        calls: i.render.calls,
                        triangles: i.render.triangles,
                        geometries: i.memory.geometries,
                        textures: i.memory.textures,
                        programs: i.programs?.length,
                      }
                    : null;
                })(),
              });
          };
          requestAnimationFrame(tick);
        }),
    );
    const res = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => /\.(glb|wasm|js)(\?|$)/.test(e.name))
        .map((e) => ({
          name: e.name.split('/').slice(-2).join('/'),
          kb: Math.round(e.transferSize / 1024),
          type: e.initiatorType,
        })),
    );
    const nav = await page.evaluate(() => ({
      dcl: performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd,
      ready: performance.getEntriesByName('hq-cave-ready')[0]?.startTime,
    }));
    const glbKb = res.filter((x) => x.name.endsWith('.glb')).reduce((a, b) => a + b.kb, 0);
    const jsKb = res
      .filter((x) => x.name.endsWith('.js') && x.name.includes('chunks'))
      .reduce((a, b) => a + b.kb, 0);
    const m = { ...r, nav, glbKb, jsKb, res };
    writeFileSync(join(out, 'misure-prestazioni.json'), JSON.stringify(m, null, 2));
    console.log('MISURE', JSON.stringify({ fps: r.fps, info: r.info, nav, glbKb, jsKb }));
  }
  await ctx.close();
}
if (!measure) {
  // 2. postazione di Kai
  {
    const { ctx, page, errors } = await open(1440, 900, '/caverna?vista=3d');
    await page
      .waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, {
        timeout: 60000,
      })
      .catch(() => {});
    await page.waitForTimeout(1500);
    await page
      .getByRole('button', { name: /Seleziona la postazione di Tony Stark/ })
      .evaluate((b) => b.click());
    await page.waitForTimeout(4500);
    await page.screenshot({ path: join(out, '04b-caverna-3d-postazione-1440.png') });
    console.log('postazione', errors.length ? errors.slice(0, 3) : 'ok');
    await ctx.close();
  }
  // 3. fallback 2D a 390
  {
    const { ctx, page, errors } = await open(390, 844, '/caverna?vista=2d', 2);
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(out, '05-caverna-2d-390.png'), fullPage: true });
    console.log('2D 390', errors.length ? errors.slice(0, 3) : 'ok');
    await ctx.close();
  }
}
await browser.close();
