/**
 * Le porte di ferro dell'ingresso, dai render di Blender (assets/3d/scripts/render_porte.py) ai file della pagina.
 * Uso: node apps/web/scripts/porte.mjs. Le ante hanno due tagli: intero, e per gli schermi alti e stretti solo la
 * parte vicino alla fessura (è tutto ciò che un telefono in verticale fa vedere).
 */
import { mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const da = fileURLToPath(new URL('../../../assets/3d/out/porte/', import.meta.url));
const a = fileURLToPath(new URL('../public/images/porte/', import.meta.url));
mkdirSync(a, { recursive: true });

/** La porta è alta 10 unità: ogni anta ne è larga 12, di cui 2 oltre la fessura. Il taglio stretto ne tiene 5. */
async function anta(nome) {
  const { width, height } = await sharp(`${da}anta_${nome}.png`).metadata();
  const u = height / 10;
  const stretto = {
    left: nome === 'sx' ? Math.round(width - 5 * u) : 0,
    top: 0,
    width: Math.round(5 * u),
    height,
  };
  for (const [suffisso, taglio, alto] of [
    ['', null, height],
    ['-stretta', stretto, 1200],
  ]) {
    let img = sharp(`${da}anta_${nome}.png`);
    if (taglio) img = img.extract(taglio);
    img = img.resize({ height: alto });
    await img.clone().avif({ quality: 52, effort: 7 }).toFile(`${a}anta-${nome}${suffisso}.avif`);
    await img
      .clone()
      .webp({ quality: 74, alphaQuality: 80, effort: 6 })
      .toFile(`${a}anta-${nome}${suffisso}.webp`);
  }
}
async function pezzo(nome, alto) {
  const img = sharp(`${da}${nome}.png`).resize({ height: alto, withoutEnlargement: true });
  await img.clone().avif({ quality: 60, effort: 7 }).toFile(`${a}${nome}.avif`);
  await img.clone().webp({ quality: 82, alphaQuality: 85 }).toFile(`${a}${nome}.webp`);
}
await Promise.all([anta('sx'), anta('dx'), pezzo('volano', 420), pezzo('catenaccio')]);
for (const f of ['anta-sx', 'anta-dx', 'anta-sx-stretta', 'anta-dx-stretta', 'volano', 'catenaccio'])
  console.log(
    f,
    ...['avif', 'webp'].map((e) => `${e} ${Math.round(statSync(`${a}${f}.${e}`).size / 1024)} kB`),
  );
