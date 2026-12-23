// Giro completo nel browser sul backend simulato, con tre persone in tre contesti (Capo, Manager, Operatore).
// Salva gli screenshot in apps/web/screenshots/backend/.
//
// Uso (server attivo, database azzerato; per vedere bene lo stato "in coda" si possono rallentare worker e Claude finto):
//   pnpm --filter @hq/web sim:reset
//   HQ_POLL_MS=6000 HQ_LLM_DELAY_MS=2200 pnpm --filter @hq/web dev
//   node scripts/giro-backend.mjs [baseUrl]
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:3100';
const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(web, 'screenshots', 'backend');
const driveSim = join(web, '..', '..', 'workspace', 'drive-sim');
mkdirSync(out, { recursive: true });

const SP = '00000000-0000-4000-8000-000000000002';
const PILOT = '00000000-0000-4000-8000-0000000000c1';
const PEOPLE = {
  capo: { email: 'giovanni@example.com', uid: '00000000-0000-4000-8000-0000000000a1' },
  manager: { email: 'socio.demo@example.com', uid: '00000000-0000-4000-8000-0000000000a2' },
  operatore: { email: 'operatore.demo@example.com', uid: '00000000-0000-4000-8000-0000000000a3' },
};

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL ?? 'msedge',
  args: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
  ],
});

async function person(key) {
  const p = PEOPLE[key];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'it-IT' });
  const res = await ctx.request.post(`${base}/api/hq/rpc`, {
    data: { method: 'signIn', args: [{ method: 'google', email: p.email }] },
  });
  if (!res.ok()) throw new Error(`accesso di ${key} non riuscito: ${await res.text()}`);
  await ctx.addInitScript(
    ([ws, client, uid]) => {
      localStorage.setItem('hq.data', 'backend');
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.client.${ws}`, client);
      localStorage.setItem(`hq.onboarded.${uid}`, '1');
      localStorage.setItem(`hq.tutorial.${uid}`, '1');
    },
    [SP, PILOT, p.uid],
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${key}] errore di pagina:`, e.message));
  return { ctx, page };
}

const shot = async (page, name, opts = {}) => {
  await page.screenshot({ path: join(out, `${name}.png`), ...opts });
  console.log(`screenshot ${name}`);
};
const check = (cond, msg) => {
  if (!cond) throw new Error(`VERIFICA FALLITA: ${msg}`);
  console.log(`ok: ${msg}`);
};
/** Apre una bozza già decisa dalla scheda "Decise" (dall'elenco "In attesa" sparisce appena è decisa). */
const openDecided = async (page, title) => {
  await page.getByRole('tab', { name: /Decise/ }).click();
  await page.getByRole('button', { name: title }).click();
};
/** Apre una bozza approvata che aspetta ancora un passo a mano, dalla scheda "Da fare" (c'è solo quando serve). */
const openToDo = async (page, title) => {
  await page.getByRole('tab', { name: /Da fare/ }).click();
  await page.getByRole('button', { name: title }).click();
};
const rpc = async (ctx, method, ...args) => {
  const r = await ctx.request.post(`${base}/api/hq/rpc`, { data: { method, args } });
  const b = await r.json();
  if (b.error) throw new Error(`${method}: ${b.error.message}`);
  return b.result;
};
const waitDrafts = async (ctx, n, agent) => {
  for (let i = 0; i < 80; i++) {
    const d = (await rpc(ctx, 'listDrafts', SP)).filter(
      (x) => x.draft.agentSlug === agent && x.draft.status === 'pending',
    );
    if (d.length >= n) return d;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`le bozze di ${agent} non sono comparse`);
};
const filesUnder = (dir) =>
  !existsSync(dir)
    ? []
    : readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? filesUnder(p) : [p];
      });

try {
  const capo = await person('capo');
  const manager = await person('manager');
  const op = await person('operatore');

  // il Manager tiene aperte le Approvazioni: vedrà arrivare le bozze senza ricaricare
  await manager.page.goto(`${base}/approvazioni`);
  await manager.page.getByText('Niente in attesa').waitFor();
  await capo.page.goto(`${base}/caverna?vista=2d`);
  await capo.page.waitForTimeout(1500);
  await shot(capo.page, '00-capo-caverna-prima', { fullPage: false });

  // ---- 1. L'Operatore lancia Clark Kent sul cliente pilota
  await op.page.goto(`${base}/agenti/clark-kent`);
  await op.page.getByRole('button', { name: /Lancia sul cliente/ }).waitFor();
  await shot(op.page, '01-operatore-postazione-clark');
  await op.page.getByRole('button', { name: /Lancia sul cliente/ }).click();
  await op.page
    .getByRole('dialog')
    .getByRole('button', { name: /^Lancia / })
    .click();
  await op.page.waitForURL(/\/live\//);
  await op.page.waitForTimeout(700);
  await shot(op.page, '02-live-in-coda');
  const queuedSeen = await op.page
    .getByText('In coda', { exact: true })
    .first()
    .waitFor({ timeout: 1500 })
    .then(() => true)
    .catch(() => false);
  console.log(
    queuedSeen ? 'stato "In coda" visibile in Live subito dopo il lancio' : 'il worker ha già preso il job',
  );

  // ---- 2. La run compare in Live con gli eventi
  await op.page
    .getByText('Al lavoro', { exact: true })
    .or(op.page.getByText(/^\d+ consegne$/))
    .filter({ visible: true })
    .first()
    .waitFor({ timeout: 20000 });
  await op.page.waitForTimeout(1500);
  await shot(op.page, '03-live-eventi-in-corso');
  await op.page.getByText(/^\d+ consegne$/).waitFor({ timeout: 40000 });
  await op.page.waitForTimeout(500);
  await shot(op.page, '04-live-run-conclusa');

  // ---- 3. Nascono le bozze, una per recensione; il Manager le vede in tempo reale
  const drafts = await waitDrafts(op.ctx, 4, 'clark-kent');
  check(
    drafts.length === 4,
    'quattro bozze di Clark Kent (una per recensione, quella con istruzioni nascoste esclusa)',
  );
  await manager.page
    .getByText(/Risposta a Marco B\./)
    .first()
    .waitFor({ timeout: 15000 });
  check(true, 'il Manager vede le bozze senza ricaricare la pagina');
  await shot(manager.page, '05-manager-vede-le-bozze-in-tempo-reale');
  await shot(op.page, '05b-operatore-vede-le-bozze', {});
  await op.page.goto(`${base}/approvazioni`);
  await op.page
    .getByText(/Risposta a Davide R\./)
    .first()
    .waitFor();
  await op.page
    .getByText(/Gli Operatori preparano le bozze/)
    .first()
    .waitFor();
  await shot(op.page, '06-operatore-approvazioni-solo-lettura');

  // ---- 4. Il Capo modifica una bozza: il Manager vede il lock
  await capo.page.goto(`${base}/approvazioni`);
  await capo.page.getByRole('button', { name: /Risposta a Davide R\./ }).click();
  await capo.page.getByRole('button', { name: 'Modifica', exact: true }).click();
  const editor = capo.page.locator('#editor');
  await editor.waitFor();
  const before = await editor.inputValue();
  await editor.fill(`${before} Scrivici pure in privato quando vuoi.`);
  await manager.page
    .getByText(/Giovanni la modifica/)
    .first()
    .waitFor({ timeout: 15000 });
  await manager.page.getByRole('button', { name: /Risposta a Davide R\./ }).click();
  await manager.page.getByText(/Giovanni sta modificando questa bozza/).waitFor({ timeout: 10000 });
  check(true, 'il Manager vede il blocco "Giovanni sta modificando questa bozza"');
  await shot(manager.page, '07-manager-vede-il-lock-del-capo');
  await shot(capo.page, '08-capo-modifica-la-bozza');
  const feedBefore = await rpc(capo.ctx, 'getCave', SP, null);
  check(
    feedBefore.team.some((t) => t.editingDraftTitle?.includes('Davide R.')),
    'la Caverna indica chi sta modificando quale bozza',
  );

  // ---- 5. Il Capo salva e approva: l'esecuzione simulata parte una volta sola
  await capo.page.getByRole('button', { name: 'Salva e approva' }).click();
  await capo.page.getByText('Modifica salvata e approvata.').waitFor({ timeout: 15000 });
  // la pubblicazione delle risposte è manuale (mcpOperations: []): la bozza passa in «Da fare», con i passi da seguire
  await openToDo(capo.page, /Risposta a Davide R\./);
  await capo.page.getByText('Adesso tocca a te: va fatta a mano').waitFor({ timeout: 15000 });
  await shot(capo.page, '09-capo-modificata-approvata-da-eseguire-a-mano');
  await capo.page.getByRole('button', { name: 'Segna come fatto' }).click();
  await capo.page.getByText('Segnata come fatta.').first().waitFor({ timeout: 15000 });
  await capo.page.getByText('Niente da fare a mano').waitFor({ timeout: 15000 });
  check(true, 'fatta la parte a mano, «Da fare» resta vuota');
  await capo.page.getByRole('tab', { name: /In attesa/ }).click();
  await capo.page.getByRole('button', { name: /Risposta a Marco B\./ }).click();
  const approve = capo.page.getByRole('button', { name: 'Approva', exact: true });
  await approve.dblclick();
  await capo.page.getByText(/Ora va fatta a mano: la trovi in «Da fare»/).waitFor({ timeout: 15000 });
  await openToDo(capo.page, /Risposta a Marco B\./);
  await capo.page.getByRole('button', { name: 'Segna come fatto' }).dblclick();
  await capo.page.getByText('Segnata come fatta.').first().waitFor({ timeout: 15000 });
  await capo.page.waitForTimeout(600);
  const cave = await rpc(capo.ctx, 'getCave', SP, null);
  const exec = cave.feed.filter((e) => e.type === 'draft.executed');
  check(
    exec.length === 2,
    `una sola esecuzione per bozza (2 bozze chiuse, ${exec.length} esecuzioni nel feed)`,
  );
  await shot(capo.page, '10-capo-approva-bozza-eseguita-una-volta');

  // ---- 6. Il riepilogo è nella cartella giusta di workspace/drive-sim/
  const report = filesUnder(driveSim).filter((f) =>
    /06_Report[\\/]\d{4}-\d{2}[\\/].*clark-kent.*Risposte alle recensioni\.md$/.test(f),
  );
  check(
    report.length === 1,
    `file di riepilogo in 06_Report/AAAA-MM: ${report[0]?.replace(driveSim, 'workspace/drive-sim')}`,
  );
  await capo.page.goto(`${base}/clienti/palestra-demo-pilota`);
  await capo.page
    .getByText(/Risposte alle recensioni/)
    .first()
    .waitFor({ timeout: 10000 });
  await shot(capo.page, '11-capo-scheda-cliente-con-il-file');

  // ---- 6b. Richiesta di recensione via SMS: la chiamata mcp in forma leggibile, e la modifica coerente
  await rpc(op.ctx, 'launchAgent', SP, {
    agentSlug: 'clark-kent',
    clientId: PILOT,
    automationId: 'clark-kent.richiesta-recensioni',
  });
  await manager.page
    .getByRole('button', { name: /Richiesta di recensione a Giulia/ })
    .waitFor({ timeout: 40000 });
  await manager.page.getByRole('button', { name: /Richiesta di recensione a Giulia/ }).click();
  await manager.page.getByRole('region', { name: 'Chiamata che partirà' }).waitFor();
  await shot(manager.page, '11b-manager-chiamata-sms-leggibile');
  await manager.page.getByRole('button', { name: 'Modifica', exact: true }).click();
  const sms = manager.page.locator('#editor');
  await sms.fill(
    'Ciao Giulia, grazie per la lezione! Una recensione ci aiuta tanto: https://g.page/r/demo/review Per non ricevere più SMS rispondi STOP',
  );
  await manager.page.getByRole('button', { name: 'Salva e approva' }).click();
  await manager.page.getByText('Modifica salvata e approvata.').waitFor({ timeout: 15000 });
  check(
    true,
    'il testo dell’SMS modificato aggiorna anche mcp.params.body.message (nessun errore di coerenza)',
  );
  await manager.page.getByRole('tab', { name: /Decise/ }).click();
  await manager.page.getByRole('button', { name: /Richiesta di recensione a Giulia/ }).click();
  await manager.page
    .getByText(/Ciao Giulia, grazie per la lezione!/)
    .first()
    .waitFor();
  await shot(manager.page, '11c-manager-sms-modificato-e-coerente');
  await manager.page.getByRole('tab', { name: /In attesa/ }).click();

  // ---- 7. Tony Stark: pacchetto annunci + bozza della creatività con il costo stimato
  await capo.page.goto(`${base}/agenti/tony-stark`);
  const toggle = capo.page.getByRole('switch', { name: /bozza di spesa per le creatività/ });
  await toggle.waitFor();
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await capo.page.getByRole('button', { name: 'Salva le opzioni' }).click();
  await capo.page
    .getByText(/Opzioni salvate|salvate/i)
    .first()
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  await capo.page.getByRole('button', { name: /Lancia sul cliente/ }).click();
  await capo.page
    .getByRole('dialog')
    .getByRole('button', { name: /^Lancia / })
    .click();
  await capo.page.waitForURL(/\/live\//);
  await capo.page.getByText(/^\d+ consegne$/).waitFor({ timeout: 40000 });
  await shot(capo.page, '12-tony-live-conclusa');
  const tony = await waitDrafts(capo.ctx, 2, 'tony-stark');
  const spend = tony.find((d) => d.draft.level === 'spend');
  check(
    !!spend && spend.draft.estimatedCostEur > 0,
    `bozza della creatività con costo stimato (${spend?.draft.estimatedCostEur} €)`,
  );
  check(
    spend.spend?.mode === 'confirm' && spend.spend.capEur === 0,
    'con tetto 0 € la regola chiede la conferma del Capo',
  );

  // il Manager prende il lock del pacchetto annunci (non di spesa, non di pubblicazione) e lo modifica
  await manager.page.getByRole('button', { name: /Pacchetto annunci/ }).click();
  await manager.page.getByRole('button', { name: 'Modifica', exact: true }).click();
  const ed2 = manager.page.locator('#editor');
  await ed2.waitFor();
  // ogni testo ha il suo campo: qui si cambia il primo
  const testo = `${await ed2.inputValue()} (rivisto dal socio)`;
  await ed2.fill(testo);
  await capo.page.goto(`${base}/approvazioni`);
  await capo.page
    .getByText(/Socio Demo la modifica/)
    .first()
    .waitFor({ timeout: 15000 });
  await capo.page.getByRole('button', { name: /Pacchetto annunci/ }).click();
  await capo.page.getByText(/Socio Demo sta modificando questa bozza/).waitFor();
  check(true, 'il Capo vede il blocco del Manager sul pacchetto annunci');
  await shot(capo.page, '13-capo-vede-il-lock-del-manager');
  await shot(manager.page, '14-manager-modifica-il-pacchetto');
  await manager.page.getByRole('button', { name: 'Salva e approva' }).click();
  await manager.page.getByText('Modifica salvata e approvata.').waitFor({ timeout: 10000 });
  await manager.page.getByRole('tab', { name: /Decise/ }).click();
  await manager.page.getByRole('button', { name: /Pacchetto annunci/ }).click();
  await shot(manager.page, '15-manager-pacchetto-approvato');
  await manager.page.getByRole('tab', { name: /In attesa/ }).click();

  // il Manager non può approvare la spesa: la approva solo il Capo, con la conferma
  await manager.page.getByRole('button', { name: /Creatività statiche/ }).click();
  await manager.page
    .getByText(/Le spese le approva solo il Capo/)
    .first()
    .waitFor();
  await shot(manager.page, '16-manager-non-puo-approvare-la-spesa');
  await capo.page.getByRole('button', { name: /Creatività statiche/ }).click();
  await capo.page.getByText('Serve la conferma del Capo').waitFor();
  await shot(capo.page, '17-capo-conferma-della-spesa-con-tetto-zero');
  await capo.page.getByRole('button', { name: /Approva la spesa di/ }).click();
  await capo.page.getByText('Approvata. Alfred ne prende nota.').waitFor({ timeout: 15000 });
  await openDecided(capo.page, /Creatività statiche/);
  await capo.page
    .getByText(/Azione eseguita \(simulata\)/)
    .first()
    .waitFor({ timeout: 15000 });
  await shot(capo.page, '18-capo-spesa-approvata-ed-eseguita');
  const creatives = filesUnder(driveSim).filter((f) => /03_Marketing[\\/]Ads Meta[\\/].*\.svg$/.test(f));
  check(creatives.length === 6, `6 creatività simulate in 03_Marketing/Ads Meta (${creatives.length})`);
  await capo.page.goto(`${base}/costi`);
  await capo.page.getByText(/MuAPI/).first().waitFor({ timeout: 10000 });
  await shot(capo.page, '19-capo-costi-registro-con-conferma');

  // ---- 8. Le altre schermate sul backend
  await capo.page.goto(`${base}/live`);
  await capo.page.waitForTimeout(1500);
  await shot(capo.page, '20-capo-live-elenco-run');
  await capo.page.goto(`${base}/caverna?vista=2d`);
  await capo.page.waitForTimeout(2000);
  await shot(capo.page, '21-capo-caverna-dopo-il-giro');
  console.log('\nGiro completo riuscito.');
} finally {
  await browser.close();
}
