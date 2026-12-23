// Crea le bozze demo per provare le Approvazioni: lancia Clark Kent su "Palestra Demo Pilota" (4 risposte alle recensioni).
// Uso: node scripts/mobile-seed.mjs [baseUrl]
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:3200';
/** Accesso demo: Giovanni Capo, link finto, workspace Sales Process (la sessione sta nel cookie del contesto). */
async function demoLogin(page) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page
    .getByRole('button', { name: /Giovanni/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Invia il link di accesso' }).click();
  await page.getByRole('button', { name: 'Apri il link' }).click();
  await page.getByRole('button', { name: /Entra in Sales Process/ }).click();
  await page.waitForURL(/caverna|onboarding/, { timeout: 15000 });
  if (page.url().includes('onboarding'))
    await page.evaluate((id) => {
      localStorage.setItem(`hq.onboarded.${id}`, '1');
      localStorage.setItem(`hq.tutorial.${id}`, '1');
    }, '00000000-0000-4000-8000-0000000000a1');
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
const page = await (
  await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'it-IT' })
).newPage();
await demoLogin(page);
await page.goto(`${base}/agenti/clark-kent`, { waitUntil: 'networkidle' });
await page.locator('#cliente-attivo').selectOption({ label: 'Palestra Demo Pilota' });
await page.getByRole('button', { name: 'Lancia sul cliente' }).click();
await page
  .getByRole('dialog')
  .getByRole('button', { name: /^Lancia / })
  .click();
await page.waitForTimeout(15000);
await page.goto(`${base}/approvazioni`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
console.log('bozze in attesa:', await page.locator('[aria-label="Elenco delle bozze"] > li').count());
await browser.close();
