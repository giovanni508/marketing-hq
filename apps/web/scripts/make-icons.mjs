// Dai disegni del marchio (docs/marchio/svg) genera tutte le immagini che servono: icone dell'app installabile e del
// browser, icona accanto all'orologio di Windows, anteprima dei link e PNG da dare a chi li chiede.
// Uso, da apps/web: node scripts/make-icons.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(web, '../..');
const brand = join(root, 'docs/marchio');
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });

/** Un disegno del marchio come PNG, con lo sfondo trasparente. */
async function png(name, width, height = width) {
  const svg = readFileSync(join(brand, 'svg', `${name}.svg`), 'utf8');
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(
    `<body style="margin:0">${svg.replace('<svg ', `<svg width="${width}" height="${height}" style="display:block" `)}</body>`,
  );
  const image = await page.screenshot({ omitBackground: true });
  await page.close();
  return image;
}

/** Icona di Windows con più misure (dentro ci sono PNG). Sotto i 40 px usa il disegno fatto apposta. */
async function ico(sizes) {
  const images = [];
  for (const size of sizes) images.push(await png(size < 40 ? 'icona-app-piccola' : 'icona-app', size));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const o = 6 + 16 * i;
    head[o] = size % 256;
    head[o + 1] = size % 256;
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(images[i].length, o + 8);
    head.writeUInt32LE(offset, o + 12);
    offset += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

const icons = join(web, 'public/icons');
writeFileSync(join(icons, 'icon-192.png'), await png('icona-app', 192));
writeFileSync(join(icons, 'icon-512.png'), await png('icona-app', 512));
// a tutto quadro: il telefono taglia gli angoli da sé, il simbolo sta nella zona sicura
writeFileSync(join(icons, 'icon-maskable-512.png'), await png('icona-app-piena', 512));
writeFileSync(join(icons, 'apple-touch-icon.png'), await png('icona-app-piena', 180));
writeFileSync(join(web, 'public/favicon.ico'), await ico([16, 32, 48]));
writeFileSync(join(root, 'scripts/windows/hq-lab.ico'), await ico([16, 20, 24, 32, 48, 64, 256]));
writeFileSync(join(web, 'src/app/opengraph-image.png'), await png('anteprima-link', 1200, 630));

mkdirSync(join(brand, 'png'), { recursive: true });
for (const [name, width, height] of [
  ['orizzontale', 1840, 512],
  ['orizzontale-notte', 1840, 512],
  ['verticale', 1080, 1116],
  ['verticale-notte', 1080, 1116],
  ['simbolo', 1024, 1024],
  ['simbolo-notte', 1024, 1024],
  ['icona-app', 1024, 1024],
])
  writeFileSync(join(brand, 'png', `${name}.png`), await png(name, width, height));
await browser.close();
