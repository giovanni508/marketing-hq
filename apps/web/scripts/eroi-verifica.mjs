// Verifica dei 19 eroi nella Caverna 3D (Playwright, GPU vera di default; `PW_SW=1` per SwiftShader).
//   node scripts/eroi-verifica.mjs [baseUrl]
// Server di produzione gia' attivo (`pnpm build && next start -p <porta libera>`). Controlla:
//  1. che i 19 GLB si carichino (risposta 200) e che ogni personaggio compaia nella scena;
//  2. che le clip `working`, `talking`, `celebrate` partano quando si cambia lo stato (azione attiva con peso pieno e tempo che avanza);
//  3. che i pezzi solo per `working` (fumetti di Pia, mixer di Dario, nodi di Zeno, cavo di Bit...) siano nascosti
//     (scala del mondo ~0) in tutte le altre clip, sia nelle chiavi delle clip sia a runtime dopo il crossfade.
//     Per disegno (assets/3d/README.md) i fumetti di Pia restano nella posa finale di `celebrate` ("ring light alzata
//     con i fumetti"): sono ammessi li', e solo li'.
// Scrive screenshots/finale/verifica-eroi.json e stampa un riepilogo.
import { mkdirSync, writeFileSync } from 'node:fs';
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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
await ctx.addInitScript(
  ([s, ws]) => {
    localStorage.setItem('hq.session', JSON.stringify(s));
    localStorage.setItem('hq.ws', ws);
    localStorage.setItem(`hq.onboarded.${s.userId}`, '1');
    localStorage.setItem(`hq.tutorial.${s.userId}`, '1');
    localStorage.setItem('hq.cave.quality', 'media');
  },
  [session, SP],
);
const page = await ctx.newPage();
const glb = new Map();
page.on('response', (r) => {
  const m = /\/models\/agents\/([a-z-]+)\.glb/.exec(r.url());
  if (m && r.request().method() === 'GET') glb.set(m[1], r.status());
});
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await page.goto(`${base}/caverna?vista=3d&dati=fixture`, { waitUntil: 'domcontentloaded' });
await page
  .waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, { timeout: 120000 })
  .catch(() => console.log('ATTENZIONE: la scena non e` pronta'));
await page
  .waitForFunction(() => (window.__hqAgents?.size ?? 0) >= 19, null, { timeout: 120000 })
  .catch(() => {});
await page.waitForTimeout(2500);

const result = await page.evaluate(async () => {
  const agents = window.__hqAgents;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const frames = (n) =>
    new Promise((r) => {
      let i = 0;
      const t = () => (++i >= n ? r() : requestAnimationFrame(t));
      requestAnimationFrame(t);
    });
  const out = { slugs: [...agents.keys()].sort(), agents: {} };
  const scaleOf = (o) => {
    o.updateWorldMatrix(true, false);
    const v = o.getWorldScale(new o.position.constructor());
    return Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
  };
  for (const [slug, a] of agents) {
    const rep = { clips: a.clips.map((c) => c.name).sort(), states: {}, workOnly: [], leaks: [] };
    // 1. pezzi solo per working, letti dalle chiavi di scala delle clip
    const maxScale = {};
    for (const clip of a.clips)
      for (const tr of clip.tracks) {
        const m = /^(.+)\.scale$/.exec(tr.name);
        if (!m) continue;
        let mx = 0;
        for (let i = 0; i < tr.values.length; i += 3)
          mx = Math.max(mx, Math.abs(tr.values[i]), Math.abs(tr.values[i + 1]), Math.abs(tr.values[i + 2]));
        maxScale[m[1]] ??= {};
        maxScale[m[1]][clip.name] = mx;
      }
    for (const [bone, byClip] of Object.entries(maxScale)) {
      const w = byClip.working ?? 0;
      const others = Object.entries(byClip).filter(([c]) => c !== 'working');
      if (w > 0.5 && others.length && others.every(([, v]) => v <= 0.01)) rep.workOnly.push(bone);
      else if (w > 0.5 && others.some(([, v]) => v <= 0.01) && others.some(([, v]) => v > 0.5)) {
        // visibile anche in altre clip: lo si dichiara (per disegno solo nella posa finale di celebrate)
        const shown = others.filter(([, v]) => v > 0.5).map(([c]) => c);
        rep.leaks.push({ bone, shownIn: shown, byClip });
        if (shown.length === 1 && shown[0] === 'celebrate')
          rep.alsoCelebrate = [...(rep.alsoCelebrate ?? []), bone];
        else rep.unexpected = [...(rep.unexpected ?? []), bone];
      }
    }
    const nodes = [...rep.workOnly, ...(rep.alsoCelebrate ?? [])]
      .map((n) => a.scene.getObjectByName(n))
      .filter(Boolean);
    const celebrateOk = new Set(rep.alsoCelebrate ?? []);
    // 2 e 3. stato per stato
    for (const st of ['idle', 'working', 'talking', 'celebrate', 'waiting', 'working', 'error']) {
      a.force(st);
      await sleep(900); // crossfade 0,4 s + qualche fotogramma
      await frames(4);
      const act = a.actions[st] ?? a.actions.idle;
      const t1 = act.time;
      await sleep(250);
      await frames(2);
      const t2 = act.time;
      const running = Object.entries(a.actions)
        .filter(([, x]) => x.isRunning() && x.getEffectiveWeight() > 0.5)
        .map(([n]) => n);
      let vis = Object.fromEntries(nodes.map((n) => [n.name, +scaleOf(n).toFixed(3)]));
      if (st === 'working') {
        // alcuni pezzi compaiono a meta' clip (spie, collegamento): si campiona la clip a otto istanti
        const dur = act.getClip().duration;
        const mx = Object.fromEntries(nodes.map((n) => [n.name, 0]));
        const keep = act.time;
        // il LOD riduce la frequenza del mixer dei personaggi piccoli: per campionare la clip serve l'aggiornamento pieno
        a.lod.rate = 0;
        a.lod.acc = 0;
        for (let k = 0; k < 16; k++) {
          act.time = (dur * k) / 16;
          a.mixer.update(0);
          for (const n of nodes) mx[n.name] = Math.max(mx[n.name], scaleOf(n));
        }
        act.time = keep;
        vis = Object.fromEntries(Object.entries(mx).map(([k, v]) => [k, +v.toFixed(3)]));
      }
      rep.states[st] = {
        running,
        weight: +act.getEffectiveWeight().toFixed(2),
        advancing: t2 !== t1 || (st === 'celebrate' && act.paused === false),
        time: [+t1.toFixed(2), +t2.toFixed(2)],
        workOnlyScale: vis,
      };
    }
    a.force(null);
    rep.celebrateOk = [...celebrateOk];
    out.agents[slug] = rep;
  }
  return out;
});
await page.screenshot({ path: join(out, 'verifica-ultima.png') });

const slugs = result.slugs;
const summary = { glb: {}, ok: true, problems: [], errors };
for (const s of slugs) summary.glb[s] = glb.get(s) ?? 'non richiesto';
const ALL = [
  'alfred',
  'barry-allen',
  'bruce-banner',
  'bruce-wayne',
  'charles-xavier',
  'clark-kent',
  'diana-prince',
  'dinah-lance',
  'giovanni',
  'kara-danvers',
  'natasha-romanoff',
  'nick-fury',
  'oliver-queen',
  'peter-parker',
  'stephen-strange',
  'steve-rogers',
  'tony-stark',
  'victor-stone',
  'wanda-maximoff',
];
for (const s of ALL) {
  if (!slugs.includes(s)) summary.problems.push(`${s}: personaggio non presente nella scena`);
  if (glb.get(s) !== 200 && glb.get(s) !== 304)
    summary.problems.push(`${s}: GLB ${glb.get(s) ?? 'mai richiesto'}`);
}
for (const [slug, a] of Object.entries(result.agents)) {
  for (const st of ['working', 'talking', 'celebrate']) {
    const r = a.states[st];
    if (!r.running.includes(st))
      summary.problems.push(
        `${slug}: la clip "${st}" non parte (attive: ${r.running.join(',') || 'nessuna'})`,
      );
    if (st !== 'celebrate' && !r.advancing)
      summary.problems.push(`${slug}: la clip "${st}" non avanza nel tempo`);
  }
  for (const st of ['idle', 'talking', 'celebrate', 'waiting', 'error']) {
    for (const [n, sc] of Object.entries(a.states[st].workOnlyScale))
      if (sc > 0.02 && !(st === 'celebrate' && a.celebrateOk.includes(n)))
        summary.problems.push(`${slug}: "${n}" visibile in "${st}" (scala ${sc})`);
  }
  for (const n of a.unexpected ?? [])
    summary.problems.push(`${slug}: "${n}" visibile in clip diverse da working/celebrate`);
  for (const [n, sc] of Object.entries(a.states.working.workOnlyScale))
    if (sc < 0.3) summary.problems.push(`${slug}: "${n}" non compare in "working" (scala ${sc})`);
}
summary.ok = summary.problems.length === 0;
writeFileSync(join(out, 'verifica-eroi.json'), JSON.stringify({ summary, result }, null, 2));
console.log(
  `GLB caricati: ${Object.values(summary.glb).filter((v) => v === 200 || v === 304).length}/19; personaggi in scena: ${slugs.length}`,
);
for (const [slug, a] of Object.entries(result.agents))
  if (a.workOnly.length) console.log(`  ${slug}: pezzi solo-working ${a.workOnly.join(', ')}`);
for (const [slug, a] of Object.entries(result.agents))
  if (a.alsoCelebrate?.length)
    console.log(
      `  ${slug}: visibili anche nella posa finale di celebrate (per disegno): ${a.alsoCelebrate.join(', ')}`,
    );
console.log(
  summary.ok ? 'TUTTO OK' : `PROBLEMI (${summary.problems.length}):\n - ${summary.problems.join('\n - ')}`,
);
console.log('errori console:', errors.length ? errors.slice(0, 5) : 'nessuno');
await browser.close();
