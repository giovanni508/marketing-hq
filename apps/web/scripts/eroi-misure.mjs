// Misure di prestazione della Caverna con i 19 eroi (Playwright). Il PC e le GPU in condivisione sono rumorosi: ogni
// configurazione si misura a turni intercalati e si riporta la MEDIANA dei turni (fps dalla mediana degli intervalli
// tra fotogrammi, non dalla media), con il costo JS di `render` e le draw call, che non dipendono dal rumore.
//   node scripts/eroi-misure.mjs [baseUrl] [--turni=3]
// Configurazioni: livello (alta, media, bassa) x LOD (acceso; `?lod=off` = tutti i personaggi interi) x scena
// (insieme; primo piano su una postazione). Scrive screenshots/finale/misure-19-eroi-<gpu|cpu>.json.
// `PW_SW=1`: rasterizzatore software (SwiftShader), il caso peggiore.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3100';
const turni = Number(process.argv.find((a) => a.startsWith('--turni='))?.split('=')[1] ?? 3);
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
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

async function run(quality, lod, scene) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
  await ctx.addInitScript(
    ([s, ws, q]) => {
      localStorage.setItem('hq.session', JSON.stringify(s));
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.onboarded.${s.userId}`, '1');
      localStorage.setItem(`hq.tutorial.${s.userId}`, '1');
      localStorage.setItem('hq.cave.quality', q);
    },
    [session, SP, quality],
  );
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(`${base}/caverna?vista=3d&dati=fixture${lod ? '' : '&lod=off'}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, {
    timeout: 120000,
  });
  const readyMs = await page.evaluate(() =>
    Math.round(performance.getEntriesByName('hq-cave-ready')[0].startTime),
  );
  await page.waitForFunction(() => (window.__hqAgents?.size ?? 0) >= 19, null, { timeout: 120000 });
  const allMs = Date.now() - t0;
  await page.waitForTimeout(3500);
  if (scene === 'primo-piano') {
    const pt = await page.evaluate(() => {
      const a = window.__hqAnchors.get('tony-stark');
      const c = document.querySelector('canvas').getBoundingClientRect();
      const v = a.pos.clone();
      v.y += 0.85;
      v.project(window.__hqCam);
      return { x: c.left + (v.x * 0.5 + 0.5) * c.width, y: c.top + (-v.y * 0.5 + 0.5) * c.height };
    });
    await page.mouse.move(pt.x, pt.y);
    await page.waitForTimeout(300);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(4500);
  }
  const r = await page.evaluate(
    () =>
      new Promise((res) => {
        const gl = window.__hqGl;
        const orig = gl.render.bind(gl);
        const renderMs = [];
        gl.render = (s, c) => {
          const t = performance.now();
          orig(s, c);
          renderMs.push(performance.now() - t);
        };
        gl.info.autoReset = false;
        const dts = [];
        let last = performance.now();
        const start = last;
        let calls = 0;
        let tris = 0;
        const tick = () => {
          const now = performance.now();
          dts.push(now - last);
          last = now;
          if (dts.length > 2) {
            calls = gl.info.render.calls;
            tris = gl.info.render.triangles;
          }
          gl.info.reset();
          if (now - start < 5000) requestAnimationFrame(tick);
          else {
            gl.render = orig;
            const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
            const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
            const ag = [...window.__hqAgents.values()];
            res({
              fps: +(1000 / med(dts.slice(2))).toFixed(1),
              p95ms: +p95(dts.slice(2)).toFixed(1),
              renderMs: +med(renderMs).toFixed(2),
              calls,
              tris,
              inView: ag.filter((a) => a.lod.inView).length,
              partiNascoste: ag.reduce((n, a) => n + a.lod.hidden, 0),
            });
          }
        };
        requestAnimationFrame(tick);
      }),
  );
  const w = await page.evaluate(() => {
    const res = performance.getEntriesByType('resource');

    const sum = (re) =>
      Math.round(res.filter((e) => re.test(e.name)).reduce((a, b) => a + b.transferSize, 0) / 1024);
    return {
      eroiKb: sum(/models\/agents\/.*\.glb/),
      cavernaKb: sum(/models\/cave\.glb/) + sum(/cave_lightmap/),
      dracoKb: sum(/draco/),
      jsKb: sum(/_next\/static\/chunks\/.*\.js/),
    };
  });
  await ctx.close();
  return { ...r, readyMs, allMs, ...w };
}

// filtri opzionali: --scene=insieme|primo-piano, --quality=alta|media|bassa, --nome=<suffisso del file>
const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const configs = [];
for (const scene of ['insieme', 'primo-piano'].filter((s) => !arg('scene') || s === arg('scene')))
  for (const quality of ['alta', 'media', 'bassa'].filter((q) => !arg('quality') || q === arg('quality')))
    for (const lod of scene === 'insieme' ? [false, true] : [true]) configs.push({ scene, quality, lod });
const runs = new Map();
for (let t = 0; t < turni; t++)
  for (const c of configs) {
    const key = `${c.scene}|${c.quality}|${c.lod ? 'lod' : 'senza-lod'}`;
    const r = await run(c.quality, c.lod, c.scene).catch((e) => ({ errore: String(e).slice(0, 120) }));
    console.log(t + 1, key, JSON.stringify(r));
    if (!r.errore) runs.set(key, [...(runs.get(key) ?? []), r]);
  }
const summary = {};
for (const [key, list] of runs) {
  const m = (f) => +median(list.map((x) => x[f])).toFixed(2);
  summary[key] = {
    turni: list.length,
    fps: m('fps'),
    p95ms: m('p95ms'),
    renderMs: m('renderMs'),
    calls: m('calls'),
    tris: m('tris'),
    partiNascoste: m('partiNascoste'),
    inView: m('inView'),
    primoFotogrammoMs: m('readyMs'),
    tuttiGli19Ms: m('allMs'),
    eroiKb: m('eroiKb'),
    cavernaKb: m('cavernaKb'),
    dracoKb: m('dracoKb'),
    jsKb: m('jsKb'),
  };
}
const name = `misure-19-eroi-${software ? 'cpu' : 'gpu'}${arg('nome') ? `-${arg('nome')}` : ''}.json`;
writeFileSync(join(out, name), JSON.stringify({ turni, summary, grezzi: Object.fromEntries(runs) }, null, 2));
console.table(
  Object.fromEntries(
    Object.entries(summary).map(([k, v]) => [
      k,
      {
        fps: v.fps,
        p95ms: v.p95ms,
        renderMs: v.renderMs,
        calls: v.calls,
        nascoste: v.partiNascoste,
        inView: v.inView,
        primo: v.primoFotogrammoMs,
        tutti19: v.tuttiGli19Ms,
      },
    ]),
  ),
);
console.log(
  'peso (KB trasferiti):',
  JSON.stringify(
    Object.values(summary)[0] && {
      eroi: Object.values(summary)[0].eroiKb,
      caverna: Object.values(summary)[0].cavernaKb,
      draco: Object.values(summary)[0].dracoKb,
      js: Object.values(summary)[0].jsKb,
    },
  ),
);
await browser.close();
