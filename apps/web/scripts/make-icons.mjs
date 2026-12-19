// Genera le icone dell'app installabile (public/icons) a partire da src/app/icon.svg.
// Uso: node scripts/make-icons.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'src/app/icon.svg'), 'utf8');
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
// [file, lato, quota del lato occupata dal logo]: la "maskable" tiene il logo nella zona sicura (60%)
for (const [file, size, scale] of [
  ['icon-192.png', 192, 0.72],
  ['icon-512.png', 512, 0.72],
  ['icon-maskable-512.png', 512, 0.56],
  ['apple-touch-icon.png', 180, 0.7],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<body style="margin:0;background:#0b0f14;display:grid;place-items:center;width:${size}px;height:${size}px">${svg.replace('<svg ', `<svg width="${size * scale}" height="${size * scale}" `)}</body>`,
  );
  await page.screenshot({ path: join(root, 'public/icons', file) });
  await page.close();
}
await browser.close();
