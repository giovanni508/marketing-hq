// Screenshot della chat della squadra sulla modalità simulata, con Playwright.
//
//  - lancia Clark Kent dall'app (RPC `launchAgent`, come fa il pulsante "Lancia" della postazione) sul cliente pilota
//  - pagina Chat durante la run (indicatore "sta scrivendo…", messaggi del narratore e dell'agente), a 1440 e a 390 px
//  - pannello "Chat della squadra" nella Caverna e fumetto sopra l'eroe nella scena 3D (e sulla vignetta 2D)
//  - suggerimenti di menzione, proposta di lavoro con il pulsante "Lancia" e passo di conferma
//
// Uso: node scripts/chat-shots.mjs                (avvia da sé l'app su 3207 con dati azzerati; serve `pnpm build`)
//      node scripts/chat-shots.mjs --port 3211
// Screenshot in apps/web/screenshots/chat/. Esce con codice 1 se una verifica fallisce.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(web, '..', '..');
const out = join(web, 'screenshots', 'chat');
mkdirSync(out, { recursive: true });
const port = Number(opt('--port') ?? 3207);
if (port === 3100) throw new Error('la 3100 è il server dell’anteprima: usa un’altra porta');
const base = `http://127.0.0.1:${port}`;

const SP = '00000000-0000-4000-8000-000000000002';
const PILOT = '00000000-0000-4000-8000-0000000000c1';
const CAPO = { email: 'giovanni@example.com', uid: '00000000-0000-4000-8000-0000000000a1' };
const CH = `cliente:${PILOT}`;

let server = null;
const killTree = (pid) =>
  process.platform === 'win32'
    ? spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
    : process.kill(-pid, 'SIGTERM');
async function startServer() {
  for (const p of ['pglite', 'pglite.lock', 'drive-sim', 'web-state.json'])
    rmSync(join(repo, 'workspace', p), { recursive: true, force: true });
  const nextBin = createRequire(join(web, 'package.json')).resolve('next/dist/bin/next');
  server = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: web,
    env: {
      ...process.env,
      HQ_MODE: 'simulated',
      HQ_POLL_MS: '600',
      HQ_LLM_DELAY_MS: '14000',
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  console.log(`app avviata su ${base}, PID ${server.pid}`);
  let tail = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (tail = (tail + d).slice(-1500)));
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${base}/login`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`il server non risponde: ${tail}`);
}
const stopServer = () => {
  if (server?.pid) killTree(server.pid);
  server = null;
};
process.on('SIGINT', () => {
  stopServer();
  process.exit(130);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const check = (cond, msg) => {
  checks.push({ ok: !!cond, msg });
  console.log(`${cond ? 'ok' : 'FALLITA'}: ${msg}`);
  if (!cond) throw new Error(`VERIFICA FALLITA: ${msg}`);
};

let browser;
async function open(w, h, { mobile = false, path, client = PILOT } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    locale: 'it-IT',
  });
  const res = await ctx.request.post(`${base}/api/hq/rpc`, {
    data: { method: 'signIn', args: [{ method: 'google', email: CAPO.email }] },
  });
  if (!res.ok()) throw new Error(`accesso non riuscito: ${await res.text()}`);
  await ctx.addInitScript(
    ([ws, c, uid]) => {
      localStorage.setItem('hq.data', 'backend');
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.client.${ws}`, c);
      localStorage.setItem(`hq.onboarded.${uid}`, '1');
      localStorage.setItem(`hq.tutorial.${uid}`, '1');
    },
    [SP, client, CAPO.uid],
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', async (r) => {
    if (r.status() >= 400 && r.url().includes('/api/hq'))
      errors.push(
        `${r.status()} ${r.request().postData()?.slice(0, 160)} ${(await r.text().catch(() => '')).slice(0, 160)}`,
      );
  });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errors };
}
const shot = async (page, name, o = {}) => {
  await page.screenshot({ path: join(out, `${name}.png`), ...o });
  console.log(`screenshot ${name}`);
};
const rpc = async (ctx, method, ...a) => {
  const r = await ctx.request.post(`${base}/api/hq/rpc`, { data: { method, args: a } });
  const b = await r.json();
  if (b.error) throw new Error(`${method}: ${b.error.message}`);
  return b.result;
};

async function main() {
  await startServer();
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL ?? 'msedge',
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
    ],
  });
  const problems = [];

  // 1. Caverna 3D aperta (pannello e fumetto) e Chat aperta, entrambe a 1440, prima del lancio
  const cave = await open(1440, 900, { path: '/caverna?vista=3d' });
  await cave.page
    .waitForFunction(() => performance.getEntriesByName('hq-cave-ready').length > 0, null, {
      timeout: 150000,
    })
    .catch(() => {});
  const chat = await open(1440, 900, { path: `/chat?canale=${encodeURIComponent(CH)}` });
  await chat.page.getByRole('heading', { name: /#palestra-demo-pilota/ }).waitFor({ timeout: 30000 });
  await shot(chat.page, '00-chat-vuota-1440');

  // 2. Clark Kent lanciato dall'app sul cliente pilota
  const launch = await rpc(chat.ctx, 'launchAgent', SP, { agentSlug: 'clark-kent', clientId: PILOT });
  check(launch.job?.id, 'Clark Kent è stato accodato dall’app (launchAgent)');

  await chat.page.getByTestId('chat-typing').waitFor({ timeout: 60000 });
  check(true, 'durante la run compare "sta scrivendo…" con l’orb');
  await chat.page.waitForTimeout(1200);
  await shot(chat.page, '01-chat-durante-la-run-1440');

  // fumetto nella scena 3D e pannello nella Caverna
  const bubble = cave.page.getByTestId('cave-bubble').first();
  await bubble
    .waitFor({ timeout: 60000 })
    .catch(() => problems.push('il fumetto 3D non è comparso entro 60 s'));
  if (await bubble.isVisible().catch(() => false)) {
    await cave.page.waitForTimeout(600);
    await shot(cave.page, '03-caverna-fumetto-3d-1440');
    check(true, 'il fumetto compare sopra l’eroe nella scena 3D');
  }

  // 3. fine della run: bozza pronta, messaggio dell'agente
  await chat.page
    .getByText(/serve l’ok/)
    .first()
    .waitFor({ timeout: 150000 });
  await chat.page.waitForTimeout(600);
  await shot(chat.page, '02-chat-bozza-pronta-1440');
  await cave.page.getByRole('tab', { name: /Chat/ }).first().waitFor();
  await shot(cave.page, '04-caverna-pannello-chat-1440');

  // 4. menzione con suggerimenti e proposta di lavoro
  const box = chat.page.getByRole('combobox', { name: /Scrivi nel canale/ });
  await box.click();
  await box.pressSequentially('@Ni', { delay: 40 });
  await chat.page.getByRole('listbox').getByRole('option').first().waitFor();
  await shot(chat.page, '05-chat-suggerimenti-menzione-1440');
  await box.press('Enter');
  await sleep(400);
  await box.pressSequentially('rispondi alle recensioni di oggi con tono caloroso', { delay: 10 });
  await box.press('Enter');
  const launchBtn = chat.page.getByRole('button', { name: /Lancia Nilo/ }).first();
  await launchBtn.waitFor({ timeout: 15000 });
  check(
    true,
    'una menzione di un agente crea una proposta con il pulsante "Lancia" (nessun lancio automatico)',
  );
  const runsBefore = (await rpc(chat.ctx, 'listRuns', SP)).length;
  await launchBtn.click();
  await chat.page.getByRole('dialog').waitFor();
  await sleep(500);
  await shot(chat.page, '06-chat-proposta-lancia-1440');
  const runsAfter = (await rpc(chat.ctx, 'listRuns', SP)).length;
  check(runsBefore === runsAfter, 'aprire il passo di lancio non avvia nessuna run');
  await chat.page.getByRole('button', { name: 'Annulla' }).click();

  // 5. approvazione: il narratore scrive "approvata"
  const drafts = await rpc(chat.ctx, 'listDrafts', SP);
  const first = drafts.find((d) => d.draft.status === 'pending' && d.draft.agentSlug === 'clark-kent');
  if (first) {
    await rpc(chat.ctx, 'decideDraft', SP, first.draft.id, { action: 'approve' });
    await chat.page
      .getByText(/ha approvato «/)
      .first()
      .waitFor({ timeout: 15000 });
    check(true, 'l’approvazione pubblica draft.approved e la chat scrive "approvata"');
    await shot(chat.page, '07-chat-approvata-1440');
  }

  // 6. telefono, 390 px
  const mob = await open(390, 844, { mobile: true, path: `/chat?canale=${encodeURIComponent(CH)}` });
  await mob.page.getByRole('heading', { name: /#palestra-demo-pilota/ }).waitFor({ timeout: 30000 });
  await mob.page.waitForTimeout(800);
  await shot(mob.page, '10-chat-390');
  const overflow = await mob.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 0) problems.push(`chat a 390 px: scorrimento orizzontale di ${overflow}px`);

  // una run nuova per il telefono: typing e fumetto sulla vignetta 2D
  const mobCave = await open(390, 844, { mobile: true, path: '/caverna' });
  await mobCave.page.getByRole('tab', { name: /Chat/ }).first().waitFor({ timeout: 30000 });
  await mobCave.page.waitForTimeout(1200);
  await rpc(chat.ctx, 'launchAgent', SP, { agentSlug: 'clark-kent', clientId: PILOT });
  await mob.page.getByTestId('chat-typing').waitFor({ timeout: 60000 });
  await mob.page.waitForTimeout(1000);
  await shot(mob.page, '11-chat-sta-scrivendo-390');
  await mobCave.page
    .getByTestId('cave-bubble')
    .first()
    .waitFor({ timeout: 60000 })
    .catch(() => problems.push('fumetto 2D assente'));
  await mobCave.page.waitForTimeout(500);
  await shot(mobCave.page, '12-caverna-2d-fumetto-390', { fullPage: true });
  const ov2 = await mobCave.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (ov2 > 0) problems.push(`caverna a 390 px: scorrimento orizzontale di ${ov2}px`);

  // 7. 1440, 2D con riduzione del movimento (fallback): vignetta con fumetto
  const rm = await open(1440, 900, { path: '/caverna?vista=2d' });
  await rm.page.emulateMedia({ reducedMotion: 'reduce' });
  await rm.page.getByRole('tab', { name: /Chat/ }).first().waitFor({ timeout: 30000 });
  await rm.page.waitForTimeout(1500);
  await rpc(chat.ctx, 'launchAgent', SP, { agentSlug: 'clark-kent', clientId: PILOT });
  await rm.page
    .getByTestId('cave-bubble')
    .first()
    .waitFor({ timeout: 60000 })
    .catch(() => problems.push('fumetto 2D (1440) assente'));
  await rm.page.waitForTimeout(500);
  await shot(rm.page, '13-caverna-2d-fumetto-1440');

  console.log(problems.length ? `PROBLEMI:\n- ${problems.join('\n- ')}` : 'nessun problema rilevato');
  for (const [n, c] of [
    ['caverna', cave],
    ['chat', chat],
    ['mobile', mob],
    ['mobile-caverna', mobCave],
  ])
    if (c.errors.length) console.log(`errori nella console (${n}):`, c.errors.slice(0, 4));
  await browser.close();
}

try {
  await main();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  stopServer();
}
