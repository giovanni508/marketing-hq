// Screenshot del browser degli agenti (F10): piano nella bozza in Approvazioni e passi nel Live.
//   node scripts/browser-agenti-shots.mjs [baseUrl]
// Scrive in screenshots/browser-agenti/. Dati dimostrativi (`dati=fixture`); nessuna GPU necessaria.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://localhost:3100';
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'screenshots', 'browser-agenti');
mkdirSync(out, { recursive: true });
const SP = '00000000-0000-4000-8000-000000000002';
const session = {
  userId: '00000000-0000-4000-8000-0000000000a1',
  displayName: 'Giovanni',
  email: 'giovanni@example.com',
  avatarColor: '#F1B855',
};
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
let failed = false;
for (const w of [1440, 390]) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: w < 500 ? 844 : 1000 },
    deviceScaleFactor: 1,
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
  // Le bozze dimostrative non hanno un piano del browser (le fixture devono combaciare con i manifest, che non
  // dichiarano ancora azioni nel browser): il piano si fotografa solo se c'è una bozza "Post di Natale sul pannello".
  const draftBtn = page.getByRole('button', { name: /Post di Natale sul pannello del partner/ });
  if (await draftBtn.count()) {
    await draftBtn.click();
    const plan = page.getByTestId('browser-plan');
    await plan.waitFor();
    const text = await plan.innerText();
    const ok = /Scrive «Offerta di Natale» nel campo «Titolo»/.test(text) && /pubblica il post/.test(text);
    console.log(`${w}px piano nel browser: ${ok ? 'ok' : 'MANCANTE'}`);
    failed ||= !ok;
    await plan.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(out, `piano-browser-${w}.png`) });
  } else console.log(`${w}px piano nel browser: nessuna bozza dimostrativa, salto`);

  await page.goto(`${base}/live?dati=fixture`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  const live = await page.getByText('Apro panel.example.com/statistiche').count();
  const link = await page.getByRole('link', { name: /Screenshot della pagina Recensioni/ }).count();
  const raw = await page.getByText(/mcp__hq-browser|Page URL|token=/).count();
  console.log(`${w}px Live: passo=${live} screenshot=${link} testo tecnico=${raw}`);
  failed ||= live === 0 || link === 0 || raw > 0;
  await page.screenshot({ path: join(out, `live-browser-${w}.png`) });
  if (errors.length) console.log('errori console:', errors.slice(0, 3));
  await ctx.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
