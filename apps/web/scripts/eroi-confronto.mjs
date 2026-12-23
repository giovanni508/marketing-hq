// Scatta le immagini per il confronto prima/dopo degli eroi nella Caverna (Playwright, GPU vera).
//   node scripts/eroi-confronto.mjs <baseUrl> <cartellaDiUscita>
// Stessa camera, stesso livello (alta), `?lod=off`, pose congelate (mixer fermo a un istante fisso della clip) per quattro
// eroi (Kai, Pia, Zeno, Dario) in `idle`, `working`, `celebrate`, piu' la vista d'insieme.Le palpebre sono casuali (gli occhi chiusi in un
// fotogramma e aperti nell'altro sono l'unica differenza attesa).
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3400';
const out = process.argv[3] ?? 'confronto';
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
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-webgl'],
});
const errors = [];
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
  await ctx.addInitScript(
    ([s, ws]) => {
      localStorage.setItem('hq.session', JSON.stringify(s));
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.onboarded.${s.userId}`, '1');
      localStorage.setItem(`hq.tutorial.${s.userId}`, '1');
      localStorage.setItem('hq.cave.quality', 'alta');
    },
    [session, SP],
  );
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${base}/caverna?vista=3d&dati=fixture&lod=off`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, {
    timeout: 120000,
  });
  await page.waitForFunction(() => (window.__hqAgents?.size ?? 0) >= 19, null, { timeout: 120000 });
  await page.waitForTimeout(3500);
  return { ctx, page };
}

{
  const { ctx, page } = await open();
  await page.screenshot({ path: join(out, 'insieme.png') });
  await ctx.close();
}
for (const [slug, nome, full] of [
  ['tony-stark', 'kai', 'Tony Stark'],
  ['kara-danvers', 'pia', 'Kara Danvers'],
  ['nick-fury', 'zeno', 'Nick Fury'],
  ['oliver-queen', 'dario', 'Oliver Queen'],
]) {
  const { ctx, page } = await open();
  await page.getByRole('button', { name: `Seleziona la postazione di ${full}` }).evaluate((el) => el.click());
  await page.waitForTimeout(5500);
  const box = await page.evaluate((s) => {
    const a = window.__hqAnchors.get(s);
    const c = document.querySelector('canvas').getBoundingClientRect();
    const v = a.pos.clone();
    v.y += 0.8;
    v.project(window.__hqCam);
    return { x: c.left + (v.x * 0.5 + 0.5) * c.width, y: c.top + (-v.y * 0.5 + 0.5) * c.height };
  }, slug);
  const clip = {
    x: Math.max(0, Math.round(box.x - 230)),
    y: Math.max(0, Math.round(box.y - 250)),
    width: 460,
    height: 480,
  };
  for (const [st, frac] of [
    ['idle', 0.3],
    ['working', 0.55],
    ['celebrate', 0.98],
  ]) {
    await page.evaluate(
      async ([s, state, f]) => {
        const a = window.__hqAgents.get(s);
        a.mixer.timeScale = 1;
        a.force(state);
        await new Promise((r) => setTimeout(r, 1400));
        const act = a.actions[state] ?? a.actions.idle;
        a.mixer.timeScale = 0;
        act.time = act.getClip().duration * f;
        a.mixer.update(0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      },
      [slug, st, frac],
    );
    await page.screenshot({ path: join(out, `${nome}-${st}.png`), clip });
  }
  await ctx.close();
}
console.log('errori console:', errors.length ? errors.slice(0, 5) : 'nessuno');
await browser.close();
