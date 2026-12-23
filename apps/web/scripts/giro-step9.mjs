// Giro end-to-end dello Step 9 sulla modalità simulata, con Playwright e più contesti del browser.
//
//  1. Multi-utente: l'Operatore lancia Tony Stark sul cliente pilota, il Manager vede la run in tempo reale e
//     modifica la bozza del pacchetto (il Capo vede il blocco), il Capo approva la spesa delle creatività;
//     i file finiscono in workspace/drive-sim/.../03_Marketing/Ads Meta/.
//  2. Briefing di Charles Xavier salvato in 06_Report/Briefing/AAAA-MM/.
//  3. Risposta di Clark Kent approvata e "pubblicata" (azione manuale guidata: "Segna come fatto").
//  4. Controllo a 390 px di tutte le schermate: nessuno scorrimento orizzontale, nessun testo tagliato.
//
// Uso:
//   node scripts/giro-step9.mjs                 avvia da sé l'app (HQ_MODE=simulated, porta 3197, build già fatta
//                                               con `pnpm build`), azzera i dati simulati della copia di lavoro, la
//                                               ferma per PID alla fine
//   node scripts/giro-step9.mjs --port 3201     un'altra porta (mai la 3100: è il server dell'anteprima)
//   node scripts/giro-step9.mjs --base http://127.0.0.1:3197   usa un server già acceso (non lo ferma)
//   node scripts/giro-step9.mjs --solo-mobile   solo il controllo a 390 px (serve un server con dati)
//
// Screenshot e rapporto in apps/web/screenshots/step9/. Esce con codice 1 se una verifica del giro fallisce;
// i difetti dell'interfaccia a 390 px sono riportati nel rapporto (`giro-esito.json`) senza far fallire il giro.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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
const out = join(web, 'screenshots', 'step9');
const driveSim = join(repo, 'workspace', 'drive-sim');
const soloMobile = args.includes('--solo-mobile');
mkdirSync(out, { recursive: true });

const port = Number(opt('--port') ?? 3197);
if (port === 3100) throw new Error('la 3100 è il server dell’anteprima: usa un’altra porta');
const externalBase = opt('--base');
const base = externalBase ?? `http://127.0.0.1:${port}`;
if (new URL(base).port === '3100') throw new Error('la 3100 è il server dell’anteprima: usa un’altra porta');

const SP = '00000000-0000-4000-8000-000000000002';
const PILOT = '00000000-0000-4000-8000-0000000000c1';
const PEOPLE = {
  capo: { email: 'giovanni@example.com', uid: '00000000-0000-4000-8000-0000000000a1' },
  manager: { email: 'socio.demo@example.com', uid: '00000000-0000-4000-8000-0000000000a2' },
  operatore: { email: 'operatore.demo@example.com', uid: '00000000-0000-4000-8000-0000000000a3' },
};

// ---------------------------------------------------------------------------------------------- server
let server = null;
function killTree(pid) {
  if (process.platform === 'win32')
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      process.kill(pid, 'SIGTERM');
    }
  }
}
async function startServer() {
  for (const p of ['pglite', 'pglite.lock', 'drive-sim', 'web-state.json'])
    rmSync(join(repo, 'workspace', p), { recursive: true, force: true });
  const nextBin = createRequire(join(web, 'package.json')).resolve('next/dist/bin/next');
  server = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    cwd: web,
    env: {
      ...process.env,
      HQ_MODE: 'simulated',
      HQ_POLL_MS: '800',
      HQ_LLM_DELAY_MS: '1200',
      NODE_ENV: 'production',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  console.log(`app avviata (HQ_MODE=simulated) su ${base}, PID ${server.pid}`);
  let tail = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (tail = (tail + d).slice(-1500)));
  server.on('exit', (c) => {
    if (c) console.log(`il server si è fermato (codice ${c}): ${tail}`);
  });
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${base}/login`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`il server non risponde su ${base}: ${tail}`);
}
function stopServer() {
  if (!server?.pid) return;
  console.log(`fermo l'app (PID ${server.pid})`);
  killTree(server.pid);
  server = null;
}
process.on('SIGINT', () => {
  stopServer();
  process.exit(130);
});

// ---------------------------------------------------------------------------------------------- utilità
const findings = []; // difetti dell'interfaccia e anomalie raccolte durante il giro
const checks = []; // verifiche del giro
const check = (cond, msg) => {
  checks.push({ ok: !!cond, msg });
  if (!cond) throw new Error(`VERIFICA FALLITA: ${msg}`);
  console.log(`ok: ${msg}`);
};
/** Verifica che non interrompe il giro: l'esito negativo è un difetto da riportare. */
const soft = (cond, msg) => {
  checks.push({ ok: !!cond, msg, bloccante: false });
  if (!cond) findings.push({ tipo: 'verifica-fallita', dettaglio: msg });
  console.log(`${cond ? 'ok' : 'FALLITA'}: ${msg}`);
};
const rpc = async (ctx, method, ...a) => {
  const r = await ctx.request.post(`${base}/api/hq/rpc`, { data: { method, args: a } });
  const b = await r.json();
  if (b.error) throw new Error(`${method}: ${b.error.message}`);
  return b.result;
};
const filesUnder = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? filesUnder(p) : [p];
      });
const rel = (p) => p.replace(driveSim, 'workspace/drive-sim').replaceAll('\\', '/');
const romeMonth = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }).slice(0, 7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, what, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(500);
  }
  throw new Error(`attesa scaduta: ${what}`);
}
const waitDrafts = (ctx, n, agent, extra = () => true) =>
  waitFor(async () => {
    const d = (await rpc(ctx, 'listDrafts', SP)).filter(
      (x) => x.draft.agentSlug === agent && x.draft.status === 'pending' && extra(x),
    );
    return d.length >= n ? d : null;
  }, `bozze di ${agent}`);

let browser;
const livePages = [];
async function person(key, { w = 1440, h = 900, mobile = false, onboarded = true } = {}) {
  const p = PEOPLE[key];
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    locale: 'it-IT',
  });
  const res = await ctx.request.post(`${base}/api/hq/rpc`, {
    data: { method: 'signIn', args: [{ method: 'google', email: p.email }] },
  });
  if (!res.ok()) throw new Error(`accesso di ${key} non riuscito: ${await res.text()}`);
  await ctx.addInitScript(
    ([ws, client, uid, ob]) => {
      localStorage.setItem('hq.data', 'backend');
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.client.${ws}`, client);
      if (ob) localStorage.setItem(`hq.onboarded.${uid}`, '1');
      if (ob) localStorage.setItem(`hq.tutorial.${uid}`, '1');
    },
    [SP, PILOT, p.uid, onboarded],
  );
  const page = await ctx.newPage();
  livePages.push([key, page]);
  page.on('pageerror', (e) => findings.push({ tipo: 'errore-pagina', persona: key, dettaglio: e.message }));
  page.on('response', (r) => {
    if (r.status() >= 500)
      findings.push({ tipo: 'http-5xx', persona: key, dettaglio: `${r.status()} ${r.url()}` });
  });
  return { ctx, page };
}
const shot = async (page, name, o = {}) => {
  await page.screenshot({ path: join(out, `${name}.png`), ...o });
  console.log(`screenshot ${name}`);
};

// ---------------------------------------------------------------------------------------------- giro
async function giroMultiUtente() {
  const capo = await person('capo');
  const manager = await person('manager');
  const op = await person('operatore');

  // Il Capo attiva la bozza di spesa per le creatività (opzione di Tony Stark).
  await capo.page.goto(`${base}/agenti/tony-stark`);
  const toggle = capo.page.getByRole('switch', { name: /bozza di spesa per le creatività/ });
  await toggle.waitFor();
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await capo.page.getByRole('button', { name: 'Salva le opzioni' }).click();
  await sleep(800);

  // Il Manager tiene aperti Live e poi Approvazioni: vedrà arrivare run e bozze senza ricaricare.
  await manager.page.goto(`${base}/live`);
  await manager.page.waitForTimeout(1500);
  await shot(manager.page, 'g01-manager-live-prima-del-lancio');

  // ---- 1. Chi può lanciare Tony Stark: serve Meta Ads sul proprio computer. Con i dati demo ce l'ha solo il PC di
  // Giovanni: all'Operatore (senza Meta Ads) il pulsante è bloccato con la spiegazione, e Tony parte dal Capo.
  await op.page.goto(`${base}/agenti/tony-stark`);
  await op.page.getByRole('button', { name: /Lancia bloccato/ }).waitFor({ timeout: 30000 });
  await op.page
    .getByText(/Meta Ads non è collegato sul tuo computer/)
    .first()
    .waitFor();
  check(true, 'all’Operatore (PC senza Meta Ads) il lancio di Tony Stark è bloccato con la spiegazione');
  await shot(op.page, 'g02-operatore-tony-bloccato-senza-meta-ads');
  await capo.page.goto(`${base}/agenti/tony-stark`);
  await capo.page.getByRole('button', { name: /Lancia sul cliente/ }).click();
  await capo.page
    .getByRole('dialog')
    .getByRole('button', { name: /^Lancia / })
    .click();
  await capo.page.waitForURL(/\/live\//);
  const liveUrl = capo.page.url();
  check(
    /\/live\/[\w-]+/.test(liveUrl),
    'il Capo (PC con Meta Ads) lancia Tony Stark sul cliente pilota e arriva al Live',
  );

  // ---- 2. Il Manager vede la run in tempo reale (senza ricaricare l'elenco)
  await manager.page
    .getByText(/Tony Stark/)
    .first()
    .waitFor({ timeout: 20000 });
  check(true, 'il Manager vede comparire la run di Tony Stark in Live senza ricaricare');
  await shot(manager.page, 'g03-manager-vede-la-run-in-elenco');
  await manager.page.goto(liveUrl);
  await manager.page.getByText('Fase', { exact: true }).first().waitFor({ timeout: 30000 });
  await shot(manager.page, 'g04-manager-live-della-run');
  await capo.page.getByText(/bozze pronte in Approvazioni/).waitFor({ timeout: 60000 });
  await shot(capo.page, 'g05-capo-run-conclusa');

  // ---- 3. Le bozze: il Manager modifica il pacchetto, il Capo vede il blocco
  await manager.page.goto(`${base}/approvazioni`);
  await manager.page.getByRole('button', { name: /Pacchetto annunci/ }).waitFor({ timeout: 30000 });
  const drafts = await waitDrafts(capo.ctx, 2, 'tony-stark');
  check(
    drafts.some((d) => d.draft.level === 'spend') && drafts.some((d) => d.draft.level !== 'spend'),
    'Tony Stark consegna il pacchetto annunci e la bozza di spesa per le creatività',
  );
  await capo.page.goto(`${base}/approvazioni`);
  await capo.page.getByRole('button', { name: /Pacchetto annunci/ }).waitFor();
  await manager.page.getByRole('button', { name: /Pacchetto annunci/ }).click();
  await manager.page.getByRole('button', { name: 'Modifica', exact: true }).click();
  const editor = manager.page.locator('#editor');
  await editor.waitFor();
  const before = await editor.inputValue();
  const edited = before.includes('Prenota la prova')
    ? before.replace('Prenota la prova', 'Prenota la tua prova gratuita')
    : before.replace(/"cta": "([^"]*)"/, '"cta": "Prenota la tua prova gratuita"');
  check(edited !== before, 'il testo del pacchetto nell’editor è modificabile (c’è una CTA da cambiare)');
  await editor.fill(edited);
  await capo.page
    .getByText(/Socio Demo modifica/)
    .first()
    .waitFor({ timeout: 20000 });
  await capo.page.getByRole('button', { name: /Pacchetto annunci/ }).click();
  await capo.page.getByText(/Socio Demo sta modificando questa bozza/).waitFor({ timeout: 15000 });
  const lockedDisabled = await capo.page.getByRole('button', { name: 'Approva', exact: true }).isDisabled();
  check(lockedDisabled, 'il Capo vede il blocco del Manager e non può decidere finché sta modificando');
  await shot(capo.page, 'g06-capo-vede-il-lock-del-manager');
  await shot(manager.page, 'g07-manager-modifica-il-pacchetto');
  await manager.page.getByRole('button', { name: 'Salva e approva' }).click();
  await manager.page.getByText('Modifica salvata e approvata.').waitFor({ timeout: 15000 });
  await manager.page.getByRole('tab', { name: /Decise/ }).click();
  await manager.page.getByRole('button', { name: /Pacchetto annunci/ }).click();
  await shot(manager.page, 'g08-manager-pacchetto-salvato-e-approvato');

  // ---- 4. Il Capo approva la spesa delle creatività (solo il Capo, con tetto 0 € serve la conferma)
  await manager.page.getByRole('tab', { name: /In attesa/ }).click();
  await manager.page.getByRole('button', { name: /Creatività statiche/ }).click();
  await manager.page
    .getByText(/Le spese le approva solo il Capo/)
    .first()
    .waitFor();
  await capo.page.getByRole('button', { name: /Creatività statiche/ }).click();
  await capo.page.getByText('Serve la conferma del Capo').waitFor({ timeout: 15000 });
  await shot(capo.page, 'g09-capo-conferma-della-spesa');
  await capo.page.getByRole('button', { name: /Approva la spesa di/ }).click();
  await capo.page.getByText('Approvata. Alfred ne prende nota.').waitFor({ timeout: 15000 });
  await capo.page.getByRole('tab', { name: /Decise/ }).click();
  await capo.page.getByRole('button', { name: /Creatività statiche/ }).click();
  await capo.page
    .getByText(/Azione eseguita \(simulata\)/)
    .first()
    .waitFor({ timeout: 30000 });
  await shot(capo.page, 'g10-capo-spesa-approvata-ed-eseguita');

  // ---- 5. I file sono nelle cartelle giuste di workspace/drive-sim/
  const ads = filesUnder(driveSim).filter((f) => /03_Marketing[\\/]Ads Meta[\\/]/.test(f));
  const pack = ads.filter((f) => /tony-stark.*\.md$/i.test(f));
  const svgs = ads.filter((f) => f.endsWith('.svg'));
  check(pack.length >= 1, `pacchetto annunci in 03_Marketing/Ads Meta: ${pack.map(rel).join(', ')}`);
  check(
    svgs.length >= 1,
    `${svgs.length} creatività simulate in 03_Marketing/Ads Meta: ${rel(svgs[0] ?? '')}`,
  );
  const stray = filesUnder(driveSim).filter(
    (f) => /tony-stark/i.test(f) && !/03_Marketing[\\/]Ads Meta[\\/]/.test(f),
  );
  check(stray.length === 0, 'nessun file di Tony Stark fuori da 03_Marketing/Ads Meta');
  await op.page.goto(`${base}/clienti/palestra-demo-pilota`);
  await op.page
    .getByText(/tony-stark_Creatività/)
    .first()
    .waitFor({ timeout: 15000 });
  await shot(op.page, 'g11-scheda-cliente-con-i-file');

  // ---- 6. Briefing di Charles Xavier in 06_Report/Briefing/AAAA-MM/
  const launched = await rpc(capo.ctx, 'launchAgent', SP, {
    agentSlug: 'charles-xavier',
    clientId: null,
    automationId: 'charles-xavier.briefing-mattino',
  });
  const briefing = await waitFor(
    () =>
      filesUnder(driveSim).find((f) =>
        new RegExp(`06_Report[\\\\/]Briefing[\\\\/]${romeMonth}[\\\\/].*charles-xavier`, 'i').test(f),
      ),
    'briefing di Charles Xavier in 06_Report/Briefing/AAAA-MM',
    25000,
  ).catch(() => null);
  soft(
    !!briefing,
    briefing
      ? `briefing di Charles Xavier salvato in ${rel(briefing)}`
      : `briefing di Charles Xavier NON salvato: il job resta "${launched.job?.status}" in coda, richiede [${launched.job?.requiredCapabilities?.join(', ')}] e nessun computer del workspace ha Google Calendar`,
  );
  await capo.page.goto(`${base}/live`);
  await capo.page.waitForTimeout(1500);
  await shot(capo.page, 'g12-capo-live-con-il-briefing');

  // ---- 7. Clark Kent: risposta approvata e "pubblicata" (azione manuale guidata)
  await op.page.goto(`${base}/agenti/clark-kent`);
  await op.page.getByRole('button', { name: /Lancia sul cliente/ }).click();
  await op.page
    .getByRole('dialog')
    .getByRole('button', { name: /^Lancia / })
    .click();
  await op.page.waitForURL(/\/live\//);
  await op.page.getByText(/bozze pronte in Approvazioni/).waitFor({ timeout: 60000 });
  const clark = await waitDrafts(op.ctx, 1, 'clark-kent');
  const first = clark[0].draft.title;
  await capo.page.goto(`${base}/approvazioni`);
  await capo.page.getByRole('button', { name: first }).click();
  await shot(capo.page, 'g13-capo-risposta-di-clark-da-approvare');
  await capo.page.getByRole('button', { name: 'Approva', exact: true }).click();
  // la risposta si pubblica a mano: la bozza passa in «Da fare»
  await capo.page.getByText(/Ora va fatta a mano: la trovi in «Da fare»/).waitFor({ timeout: 15000 });
  await capo.page.getByRole('tab', { name: /Da fare/ }).click();
  await capo.page.getByRole('button', { name: first }).click();
  await capo.page.getByText('Adesso tocca a te: va fatta a mano').waitFor({ timeout: 15000 });
  await shot(capo.page, 'g14-capo-da-eseguire-a-mano');
  await capo.page.getByRole('button', { name: 'Segna come fatto' }).click();
  await capo.page.getByText('Segnata come fatta.').first().waitFor({ timeout: 15000 });
  await shot(capo.page, 'g15-capo-segnata-come-fatta');
  await sleep(600);
  const cave = await rpc(capo.ctx, 'getCave', SP, null);
  const executed = cave.feed.filter((e) => e.type === 'draft.executed');
  check(
    executed.length >= 2,
    `risposta di Clark approvata e segnata come fatta (${executed.length} esecuzioni nel feed: spesa e risposta)`,
  );
  const clarkFile = filesUnder(driveSim).filter((f) =>
    new RegExp(`06_Report[\\\\/]${romeMonth}[\\\\/].*clark-kent`, 'i').test(f),
  );
  check(
    clarkFile.length >= 1,
    `riepilogo di Clark Kent in 06_Report/${romeMonth}: ${clarkFile.map(rel).join(', ')}`,
  );

  await Promise.all([capo.ctx.close(), manager.ctx.close(), op.ctx.close()]);
}

// ---------------------------------------------------------------------------------------------- 390 px
/** Eseguito nella pagina: scorrimento orizzontale, elementi fuori schermo, testo tagliato o troncato. */
function inspectLayout() {
  const vw = document.documentElement.clientWidth;
  const res = {
    vw,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
    fuoriSchermo: [],
    tagliati: [],
    troncati: [],
    scorrimentoInterno: 0,
  };
  const desc = (el) => {
    const cls =
      typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    const text = (el.textContent || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''} "${text}"`;
  };
  const hasOwnText = (el) =>
    [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('canvas, script, style, noscript, .sr-only')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (cs.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1 && hasOwnText(el))
      res.troncati.push(desc(el));
    if (!hasOwnText(el)) continue;
    // cerca un antenato che ritaglia l'elemento
    let clip = null;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const ac = getComputedStyle(a);
      if (ac.overflowX !== 'visible') {
        const ar = a.getBoundingClientRect();
        if (r.right > ar.right + 1 || r.left < ar.left - 1) {
          clip = { mode: ac.overflowX, box: a };
          break;
        }
      }
    }
    if (clip) {
      if (clip.mode === 'auto' || clip.mode === 'scroll') res.scorrimentoInterno++;
      else if (r.left < vw && r.right > 0)
        res.tagliati.push(`${desc(el)} (ritagliato da ${desc(clip.box).slice(0, 60)})`);
    } else if (r.right > vw + 1 || r.left < -1)
      res.fuoriSchermo.push(`${desc(el)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
    // testo che sborda dalla propria scatola senza antenati che lo ritaglino
    if (
      cs.textOverflow !== 'ellipsis' &&
      (cs.overflowX === 'hidden' || cs.overflowX === 'clip') &&
      el.scrollWidth > el.clientWidth + 1
    )
      res.tagliati.push(
        `${desc(el)} (la scatola è più stretta del testo: ${el.clientWidth} < ${el.scrollWidth})`,
      );
  }
  for (const k of ['fuoriSchermo', 'tagliati', 'troncati']) res[k] = [...new Set(res[k])].slice(0, 12);
  return res;
}

async function giroMobile() {
  const screens = [
    // nome, percorso, persona, attesa (ms), azione facoltativa
    ['01-login', '/login', null, 900],
    ['02-workspace', '/workspace', 'capo', 1500],
    ['03-onboarding', '/onboarding', 'capo', 1800, 'primo-accesso'],
    ['04-caverna-3d', '/caverna?vista=3d', 'capo', 6000],
    ['05-caverna-2d', '/caverna?vista=2d', 'capo', 2500],
    ['06-clienti', '/clienti', 'capo', 2000],
    ['07-cliente', '/clienti/palestra-demo-pilota', 'capo', 2500],
    ['08-agenti', '/agenti', 'capo', 2000],
    ['09-agente-tony', '/agenti/tony-stark', 'capo', 2500],
    ['10-agente-charles', '/agenti/charles-xavier', 'capo', 2500],
    ['11-approvazioni', '/approvazioni', 'capo', 2500],
    ['12-approvazione-aperta', '/approvazioni', 'capo', 2500, 'apri-bozza'],
    ['13-live', '/live', 'capo', 2500],
    ['14-live-run', '/live', 'capo', 2500, 'apri-run'],
    ['15-team', '/team', 'capo', 2500],
    ['16-connessioni', '/connessioni', 'capo', 2500],
    ['17-costi', '/costi', 'capo', 2500],
    ['18-memoria', '/memoria', 'capo', 2500],
    ['19-apprendimento', '/apprendimento', 'capo', 2500],
    ['20-approvazioni-operatore', '/approvazioni', 'operatore', 2500],
  ];
  const report = [];
  for (const [name, path, who, wait, action] of screens) {
    const { ctx, page } = who
      ? await person(who, { w: 390, h: 844, mobile: true, onboarded: action !== 'primo-accesso' })
      : {
          ctx: await browser.newContext({
            viewport: { width: 390, height: 844 },
            deviceScaleFactor: 2,
            hasTouch: true,
            locale: 'it-IT',
          }),
        };
    const pg = page ?? (await ctx.newPage());
    if (!page)
      pg.on('pageerror', (e) =>
        findings.push({ tipo: 'errore-pagina', persona: 'anonimo', dettaglio: e.message }),
      );
    try {
      await pg.goto(`${base}${path}`, { waitUntil: 'load' });
      await pg.waitForTimeout(wait);
      if (action === 'apri-bozza') {
        const b = pg
          .locator('main button')
          .filter({ hasText: /Risposta|Pacchetto|Creatività/ })
          .first();
        if (await b.count()) await b.click();
        await pg.waitForTimeout(900);
      }
      if (action === 'apri-run') {
        const link = pg.locator('a[href*="/live/"]').first();
        if (await link.count()) {
          await link.click();
          await pg.waitForURL(/\/live\//);
          await pg.waitForTimeout(1500);
        }
      }
      const r = await pg.evaluate(inspectLayout);
      const orizzontale = r.scrollWidth > r.vw + 1 || r.bodyScrollWidth > r.vw + 1;
      await shot(pg, `m${name}-390`, { fullPage: true });
      report.push({ schermata: name, percorso: path, azione: action ?? null, orizzontale, ...r });
      console.log(
        `  ${name}: scrollWidth ${r.scrollWidth}/${r.vw}${orizzontale ? ' SCORRIMENTO ORIZZONTALE' : ''}, fuori schermo ${r.fuoriSchermo.length}, tagliati ${r.tagliati.length}, troncati ${r.troncati.length}`,
      );
    } catch (e) {
      report.push({ schermata: name, percorso: path, errore: e.message });
      console.log(`  ${name}: ERRORE ${e.message}`);
    } finally {
      await ctx.close();
    }
  }
  return report;
}

// ---------------------------------------------------------------------------------------------- main
let exitCode = 0;
let mobile = [];
try {
  if (!externalBase) await startServer();
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL ?? 'msedge',
    args: [
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-webgl',
    ],
  });
  if (!soloMobile) await giroMultiUtente();
  console.log('\nControllo a 390 px');
  mobile = await giroMobile();
  console.log('\nGiro completato.');
} catch (e) {
  console.error(`\nGIRO INTERROTTO: ${e.message}`);
  findings.push({ tipo: 'giro-interrotto', dettaglio: e.message });
  for (const [k, p] of livePages) await p.screenshot({ path: join(out, `errore-${k}.png`) }).catch(() => {});
  exitCode = 1;
} finally {
  writeFileSync(
    join(out, 'giro-esito.json'),
    `${JSON.stringify({ data: new Date().toISOString(), base, verifiche: checks, difetti: findings, mobile390: mobile }, null, 2)}\n`,
  );
  await browser?.close();
  stopServer();
}
if (exitCode === 0 && checks.some((c) => !c.ok)) exitCode = 3;
process.exit(exitCode);
