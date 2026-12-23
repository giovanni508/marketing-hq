// Screenshot di Approvazioni: piano di Zeno (in attesa, approvato, conferma di "Lancia il passo N") e modifica con "Salva".
//   node scripts/approvazioni-shots.mjs [baseUrl]
// Scrive in screenshots/finale/. Dati finti (`dati=fixture`); nessuna GPU necessaria.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3100';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'finale');
mkdirSync(out, { recursive: true });
const SP = '00000000-0000-4000-8000-000000000002';
const session = {
  userId: '00000000-0000-4000-8000-0000000000a1',
  displayName: 'Giovanni',
  email: 'giovanni@example.com',
  avatarColor: '#F1B855',
};
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const open = async (w, h) => {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: w < 500 ? 2 : 1,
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
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(`${base}/approvazioni?dati=fixture`, { waitUntil: 'networkidle' });
  return { ctx, page, errors };
};
const openPlan = async (page, wide) => {
  await page.getByRole('button', { name: /Piano: campagna di febbraio/ }).click();
  await page.getByRole('heading', { name: /Piano: campagna di febbraio/ }).waitFor();
  if (!wide) await page.waitForTimeout(300);
};

for (const w of [1440, 390]) {
  const wide = w >= 1024;
  const { ctx, page, errors } = await open(w, w < 500 ? 844 : 1000);
  await openPlan(page, wide);
  await page.screenshot({ path: join(out, `approvazioni-piano-zeno-attesa-${w}.png`), fullPage: !wide });
  // il pulsante di un passo e' spento finche' il piano non e' approvato
  const before = await page.getByRole('button', { name: /Lancia il passo 1/ }).isDisabled();
  await page.getByRole('button', { name: /^Approva$/ }).click();
  await page.getByText('Approvata. Alfred ne prende nota.').waitFor();
  await page.getByRole('button', { name: /Lancia il passo 1/ }).waitFor();
  await page.waitForTimeout(500);
  const after = await page.getByRole('button', { name: /Lancia il passo 1/ }).isDisabled();
  const inArrivo = await page.getByText(/Automazione in arrivo|in arrivo/).count();
  await page.screenshot({ path: join(out, `approvazioni-piano-zeno-approvato-${w}.png`), fullPage: !wide });
  await page.getByRole('button', { name: /Lancia il passo 2/ }).click();
  await page.getByRole('dialog').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, `approvazioni-lancia-passo-${w}.png`) });
  const url0 = page.url();
  console.log(
    `${w}: pulsante spento prima=${before}, dopo=${after}, passi in arrivo mostrati=${inArrivo}, URL invariato=${page.url() === url0}`,
    errors.length ? errors.slice(0, 3) : 'ok',
  );
  await ctx.close();
}
{
  // modifica con "Salva" (senza approvare)
  const { ctx, page, errors } = await open(1440, 1000);
  await page
    .getByRole('button', { name: /Risposta alla recensione/ })
    .first()
    .click();
  await page.getByRole('button', { name: /^Modifica$/ }).click();
  const box = page.getByLabel('Modifica il contenuto');
  await box.fill('Grazie Giulia, ti aspettiamo in sala pesi: la prima lezione di prova e\u0300 su di noi!');
  await page.getByRole('button', { name: /^Salva$/ }).click();
  await page.getByText('Modifica salvata sulla bozza').waitFor();
  await page.screenshot({ path: join(out, 'approvazioni-salva-1440.png') });
  console.log('salva:', errors.length ? errors.slice(0, 3) : 'ok');
  await ctx.close();
}
await browser.close();
