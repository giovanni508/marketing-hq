// Pagina Agenzie nel browser (backend simulato, Giovanni super admin; il Manager non la vede).
// Uso: HQ_MODE=simulated HQ_PERSIST=0 next dev -p 3187, poi `node scripts/agenzie-shots.mjs http://127.0.0.1:3187`.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:3187';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'agenzie');
mkdirSync(out, { recursive: true });
const SP = '00000000-0000-4000-8000-000000000002';
const PEOPLE = {
  capo: { email: 'giovanni@example.com', uid: '00000000-0000-4000-8000-0000000000a1' },
  manager: { email: 'socio.demo@example.com', uid: '00000000-0000-4000-8000-0000000000a2' },
};
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });

async function person(key, size = { width: 1280, height: 800 }) {
  const p = PEOPLE[key];
  const ctx = await browser.newContext({ viewport: size, locale: 'it-IT' });
  const res = await ctx.request.post(`${base}/api/hq/rpc`, {
    data: { method: 'signIn', args: [{ method: 'google', email: p.email }] },
  });
  if (!res.ok()) throw new Error(await res.text());
  await ctx.addInitScript(
    ([ws, uid]) => {
      localStorage.setItem('hq.data', 'backend');
      localStorage.setItem('hq.ws', ws);
      localStorage.setItem(`hq.onboarded.${uid}`, '1');
      localStorage.setItem(`hq.tutorial.${uid}`, '1');
    },
    [SP, p.uid],
  );
  return ctx;
}

const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`), type: 'png' });

const capo = await person('capo');
const page = await capo.newPage();
await page.goto(`${base}/agenzie`);
await page.getByRole('heading', { name: 'Agenzie', level: 1 }).waitFor();
await page.getByText('Sales Process').first().waitFor();
await shot(page, '01-elenco');

await page.getByRole('button', { name: 'Nuova agenzia' }).click();
await page.getByLabel('Nome dell’agenzia').fill('Studio Verdi');
await page.getByText('È l’agenzia di un’altra persona').click();
await page.getByLabel('Email del Capo').fill('capo@verdi.example');
await shot(page, '02-nuova');
await page.getByRole('button', { name: 'Crea agenzia' }).click();
await page.getByText('Studio Verdi è pronta').waitFor();
await shot(page, '03-invito');
await page.getByRole('button', { name: 'Fatto' }).click();

const card = page.locator('li', { hasText: 'Studio Verdi' }).first();
await card.getByRole('button', { name: 'Sospendi' }).click();
await page.getByLabel('Motivo (lo vedono i membri)').fill('Fattura non pagata');
await shot(page, '04-sospendi');
await page.getByRole('button', { name: 'Sospendi', exact: true }).last().click();
await page.getByText('Fattura non pagata').first().waitFor();
await card.getByRole('button', { name: 'Entra come…' }).click();
await shot(page, '05-entra');
await page.getByRole('button', { name: 'Annulla' }).click();
await page.getByText('Sospesa', { exact: true }).first().waitFor();
await page.screenshot({ path: join(out, '06-registro.png'), type: 'png', fullPage: true });
const menu = await page.getByRole('navigation', { name: 'Principale' }).first().innerText();
console.log('voce Agenzie per Giovanni:', /Agenzie/.test(menu));

const mgr = await person('manager');
const p2 = await mgr.newPage();
await p2.goto(`${base}/team`);
await p2.getByRole('heading', { level: 1 }).first().waitFor();
const menu2 = await p2.getByRole('navigation', { name: 'Principale' }).first().innerText();
console.log('voce Agenzie per il Manager:', /Agenzie/.test(menu2));
await p2.goto(`${base}/agenzie`);
await p2.getByText('Pagina riservata').waitFor();
await shot(p2, '07-manager-riservata');
await browser.close();
