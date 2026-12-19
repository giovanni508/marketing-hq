// Sincronizza gli asset 3D e i manifest degli agenti dentro apps/web. Ripetibile: `pnpm --filter @hq/web sync-assets`.
//  - assets/3d/out/cave/cave.glb            -> public/models/cave.glb
//  - assets/3d/out/kai/kai.glb              -> public/models/agents/tony-stark.glb (Kai = personaggio della postazione 01)
//  - three/examples/jsm/libs/draco/gltf     -> public/draco/   (decoder servito in locale, niente CDN)
//  - render di fallback della Caverna       -> public/images/ (PNG + WebP + AVIF)
//  - avatar_1024.png di Kai                 -> public/images/agents/tony-stark.{webp,avif,png}
//  - assets/3d/shared/stations.json         -> src/data/generated/stations.json (slug -> numero postazione)
//  - agents/*/agent.json                    -> src/data/generated/agent-manifests.json (opzioni e automazioni)
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(web, '..', '..');
const pub = join(web, 'public');
const gen = join(web, 'src', 'data', 'generated');
const out3d = join(root, 'assets', '3d', 'out');
for (const d of ['models/agents', 'images/agents', 'draco']) mkdirSync(join(pub, d), { recursive: true });
mkdirSync(gen, { recursive: true });

const kb = (p) => `${(statSync(p).size / 1024).toFixed(0)} KB`;
const copy = (from, to) => {
  copyFileSync(from, to);
  console.log(`copiato  ${to.replace(web, '.')}  (${kb(to)})`);
};

// --- modelli
copy(join(out3d, 'cave', 'cave.glb'), join(pub, 'models', 'cave.glb'));
copy(join(out3d, 'kai', 'kai.glb'), join(pub, 'models', 'agents', 'tony-stark.glb'));

// --- decoder Draco (stessa versione di three)
const dracoSrc = join(web, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'gltf');
for (const f of readdirSync(dracoSrc)) copy(join(dracoSrc, f), join(pub, 'draco', f));

// --- immagini
const img = async (from, name, width, opts = {}) => {
  const base = join(pub, 'images', name);
  const src = () => {
    let s = sharp(from);
    if (width) s = s.resize({ width, withoutEnlargement: true });
    return s;
  };
  await src()
    .webp({ quality: opts.webpQ ?? 82, effort: 6 })
    .toFile(`${base}.webp`);
  await src()
    .avif({ quality: opts.avifQ ?? 55, effort: 6 })
    .toFile(`${base}.avif`);
  await src()
    .png({ compressionLevel: 9, palette: opts.palette ?? false })
    .toFile(`${base}.png`);
  console.log(
    `immagine ${name}: webp ${kb(`${base}.webp`)}, avif ${kb(`${base}.avif`)}, png ${kb(`${base}.png`)}`,
  );
};
await img(join(out3d, 'cave', 'cave_fallback_desktop.png'), 'cave_fallback_desktop', 1920, { palette: true });
await img(join(out3d, 'cave', 'cave_fallback_mobile.png'), 'cave_fallback_mobile', 1080, { palette: true });
await img(join(out3d, 'kai', 'avatar_1024.png'), 'agents/tony-stark', 256, { webpQ: 88, avifQ: 62 });

// --- mappa slug -> numero postazione
const st = JSON.parse(readFileSync(join(root, 'assets', '3d', 'shared', 'stations.json'), 'utf8'));
const stations = {};
for (const s of st.stations)
  stations[s.agent] = { n: String(s.n).padStart(2, '0'), color: s.color, label: s.label };
writeFileSync(join(gen, 'stations.json'), `${JSON.stringify(stations, null, 2)}\n`);
console.log(`scritto  src/data/generated/stations.json (${Object.keys(stations).length} postazioni)`);

// --- manifest degli agenti: opzioni (JSON Schema + valori di default) e automazioni
const defaultsOf = (schema) => {
  const v = {};
  for (const [k, p] of Object.entries(schema.properties ?? {})) if ('default' in p) v[k] = p.default;
  return v;
};
const manifests = {};
const agentsDir = join(root, 'agents');
for (const slug of readdirSync(agentsDir).sort()) {
  let m;
  try {
    m = JSON.parse(readFileSync(join(agentsDir, slug, 'agent.json'), 'utf8'));
  } catch {
    continue;
  }
  if (m.id !== slug) throw new Error(`agents/${slug}/agent.json: id "${m.id}" diverso dalla cartella`);
  const options = m.options ?? { type: 'object', properties: {} };
  manifests[slug] = {
    options,
    optionDefaults: defaultsOf(options),
    automations: (m.automations ?? []).map((a) => ({
      id: a.id,
      number: a.number ?? 0,
      name: a.name,
      trigger: a.trigger,
      tools: a.tools ?? [],
      level: a.level,
      phase1: a.phase1 ?? 'coming_soon',
      defaultEnabled: a.defaultEnabled ?? false,
      outputFolder: a.outputFolder ?? m.output?.folder ?? null,
      options: a.options ?? {},
    })),
  };
}
writeFileSync(join(gen, 'agent-manifests.json'), `${JSON.stringify(manifests, null, 2)}\n`);
console.log(`scritto  src/data/generated/agent-manifests.json (${Object.keys(manifests).length} agenti)`);
