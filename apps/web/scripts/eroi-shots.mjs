// Screenshot della Caverna v3 (eroi) e misure di prestazione.
//   node scripts/eroi-shots.mjs [baseUrl] [--misure]
// Server attivo su 3100 (per le misure: `pnpm build && pnpm start`, non `dev`).
//  - senza opzioni: screenshot in screenshots/eroi/ (1440, 1100, 390 e, per controllo, 1000 e 1200), con CLIC REALE del
//    mouse sulla postazione di Kai (proiettata dalla camera) e verifica che la scena non ripieghi sul 2D
//  - `--misure`: fps in 5 s, primo fotogramma, draw call, triangoli e peso per ogni livello di qualita' (scrive misure.json)
// GPU vera (ANGLE/d3d11) di default; `PW_SW=1` usa il rasterizzatore software (SwiftShader, il caso peggiore).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3100';
const measure = process.argv.includes('--misure');
const software = process.env.PW_SW === '1';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'eroi');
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

const open = async (w, h, query, { dsf = 1, quality } = {}) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: dsf,
    hasTouch: w < 500,
    locale: 'it-IT',
  });
  await ctx.addInitScript(
    ([s, ws, q]) => {
      localStorage.setItem('hq.session', JSON.stringify(s));
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.onboarded.${s.userId}`, '1');
      localStorage.setItem(`hq.tutorial.${s.userId}`, '1');
      if (q) localStorage.setItem('hq.cave.quality', q);
    },
    [session, SP, quality ?? null],
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${base}/caverna?${query}&dati=fixture`, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
};
const ready = (page) =>
  page
    .waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, { timeout: 90000 })
    .then(() => page.waitForTimeout(3500))
    .catch(() => console.log('  ATTENZIONE: la scena non e` pronta'));
const mode = (page) => page.evaluate(() => document.body.textContent.match(/Vista [23]D[^.]*/)?.[0] ?? '?');

/** Clic reale sulla postazione di Kai: punto dello schermo ottenuto proiettando l'ancora con la camera attuale. */
const clickKai = async (page) => {
  const pt = await page.evaluate(() => {
    const a = window.__hqAnchors.get('tony-stark');
    const c = document.querySelector('canvas').getBoundingClientRect();
    const v = a.pos.clone();
    v.y += 0.85;
    v.project(window.__hqCam);
    return { x: c.left + (v.x * 0.5 + 0.5) * c.width, y: c.top + (-v.y * 0.5 + 0.5) * c.height };
  });
  await page.mouse.move(pt.x, pt.y);
  await page.waitForTimeout(350);
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(5200);
};

if (!measure) {
  for (const w of [1440, 1200, 1100, 1000]) {
    const { ctx, page, errors } = await open(w, 900, 'vista=3d');
    await ready(page);
    await page.screenshot({ path: join(out, `caverna-insieme-${w}.png`) });
    if (w === 1440 || w === 1100) {
      await clickKai(page);
      const m = await mode(page);
      await page.screenshot({ path: join(out, `postazione-kai-${w}.png`) });
      console.log(`${w}: dopo il clic -> ${m}`);
      if (!m.startsWith('Vista 3D')) console.log('  ERRORE: la scena ha ripiegato sul 2D dopo il clic');
    }
    console.log(w, errors.length ? errors.slice(0, 3) : 'ok');
    await ctx.close();
  }
  {
    // qualita' bassa (niente bloom, niente coni): confronto visivo
    const { ctx, page } = await open(1440, 900, 'vista=3d', { quality: 'bassa' });
    await ready(page);
    await page.screenshot({ path: join(out, 'caverna-qualita-bassa-1440.png') });
    await ctx.close();
  }
  {
    // telefono: fallback 2D (nessun download del 3D)
    const { ctx, page, errors } = await open(390, 844, 'vista=2d', { dsf: 2 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(out, 'fallback-telefono-390.png'), fullPage: true });
    console.log('390', await mode(page).catch(() => ''), errors.length ? errors.slice(0, 3) : 'ok');
    await ctx.close();
  }
} else {
  const results = {};
  for (const q of ['alta', 'media', 'bassa']) {
    const { ctx, page } = await open(1440, 900, 'vista=3d', { quality: q });
    await ready(page);
    const r = await page.evaluate(
      () =>
        new Promise((res) => {
          const gl = window.__hqGl;
          gl.info.autoReset = false;
          let n = 0;
          let calls = 0;
          let tris = 0;
          const t0 = performance.now();
          const tick = () => {
            if (n > 0) {
              calls = gl.info.render.calls;
              tris = gl.info.render.triangles;
            }
            gl.info.reset();
            n++;
            if (performance.now() - t0 < 5000) requestAnimationFrame(tick);
            else
              res({
                fps: +(n / ((performance.now() - t0) / 1000)).toFixed(1),
                calls,
                triangles: tris,
                textures: gl.info.memory.textures,
                geometries: gl.info.memory.geometries,
                programs: gl.info.programs?.length,
              });
          };
          requestAnimationFrame(tick);
        }),
    );
    const t = await page.evaluate(() => ({
      readyMs: Math.round(performance.getEntriesByName('hq-cave-ready')[0]?.startTime ?? -1),
      res: performance
        .getEntriesByType('resource')
        .filter((e) => /\.(glb|wasm|webp|js)(\?|$)/.test(e.name))
        .map((e) => ({ name: e.name.split('/').slice(-2).join('/'), kb: Math.round(e.transferSize / 1024) })),
    }));
    const sum = (re) => t.res.filter((x) => re.test(x.name)).reduce((a, b) => a + b.kb, 0);
    results[q] = {
      ...r,
      readyMs: t.readyMs,
      kb: {
        glb: sum(/\.glb$/),
        lightmap: sum(/lightmap\.webp$/),
        draco: sum(/draco/),
        js: sum(/chunks.*\.js$/),
        file: t.res.filter((x) => /\.(glb|webp)$/.test(x.name)),
      },
    };
    console.log(q, JSON.stringify({ ...r, readyMs: t.readyMs, kb: results[q].kb }));
    await ctx.close();
  }
  const name = software ? 'misure-cpu.json' : 'misure-gpu.json';
  writeFileSync(join(out, name), JSON.stringify(results, null, 2));
  console.log('scritto', name);
}
await browser.close();
