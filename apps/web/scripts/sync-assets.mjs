// Sincronizza gli asset 3D e i manifest degli agenti dentro apps/web. Ripetibile: `pnpm --filter @hq/web sync-assets`.
//  - assets/3d/out/cave/cave.glb            -> public/models/cave.glb
//  - assets/3d/out/cave/cave_lightmap.webp  -> public/models/cave_lightmap.webp (+ parametri del report in src/data/generated/cave-params.json)
//  - assets/3d/out/<id>/<id>.glb            -> public/models/agents/<slug>.glb (slug dall'`agent` di assets/3d/characters/<id>.json)
//  - three/examples/jsm/libs/draco/gltf     -> public/draco/   (decoder servito in locale, niente CDN)
//  - render di fallback della Caverna       -> public/images/ (PNG + WebP + AVIF)
//  - avatar_1024.png (out/<id>/ o out/ritratti/<nome>/) -> public/images/agents/<slug>.{webp,avif,png} + packages/ui/src/portraits.json
//  - assets/3d/shared/stations.json         -> src/data/generated/stations.json (slug -> numero postazione)
//  - agents/*/agent.json                    -> src/data/generated/agent-manifests.json (opzioni e automazioni)
//  - agents/*/agent.json                    -> server/generated/agent-manifests.full.json (manifest completi per il server di produzione)
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { writeFullManifests } from './agent-manifests-full.mjs';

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

// --- modelli: Caverna (GLB + lightmap + parametri del report)
copy(join(out3d, 'cave', 'cave.glb'), join(pub, 'models', 'cave.glb'));
copy(join(out3d, 'cave', 'cave_lightmap.webp'), join(pub, 'models', 'cave_lightmap.webp'));
const caveReport = JSON.parse(readFileSync(join(out3d, 'cave', 'report.json'), 'utf8'));
const caveParams = {
  version: caveReport.version,
  lightmapScale: caveReport.lightmap.lightmap_scale,
  lightmapSize: caveReport.lightmap.lightmap_size,
  fog: { color: caveReport.fog.color, density: caveReport.fog.density },
  bloom: {
    threshold: caveReport.bloom.threshold,
    strength: caveReport.bloom.strength,
    radius: caveReport.bloom.radius,
  },
  camera: caveReport.recommended_camera,
  triangles: caveReport.triangles,
};
mkdirSync(gen, { recursive: true });
writeFileSync(join(gen, 'cave-params.json'), `${JSON.stringify(caveParams, null, 2)}\n`);
console.log(`scritto  src/data/generated/cave-params.json (lightmap x${caveParams.lightmapScale})`);

// --- personaggi: `assets/3d/characters/<id>.json` dice a quale agente (slug) appartiene ogni personaggio.
//  - GLB:    out/<id>/<id>.glb                      -> public/models/agents/<slug>.glb
//  - avatar: out/<id>/avatar_1024.png, oppure out/ritratti/<nome>/avatar_1024.png (chi ha solo il ritratto)
// Di default si prendono i personaggi nello stile da eroe (campo `hero` nel JSON) e quelli che hanno solo il
// ritratto; i personaggi ancora nello stile v2 (Nilo) restano fuori finche' lo stile non e' approvato: `--tutti`.
const all = process.argv.includes('--tutti');
const slugify = (x) =>
  String(x)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const charDir = join(root, 'assets', '3d', 'characters');
const stationsJson = JSON.parse(readFileSync(join(root, 'assets', '3d', 'shared', 'stations.json'), 'utf8'));
/** id/nome del personaggio (minuscolo, senza accenti) -> slug dell'agente */
const slugOfChar = new Map();
for (const s of stationsJson.stations) {
  for (const k of [s.character_id, s.character, s.agent]) if (k) slugOfChar.set(slugify(k), s.agent);
}
const characters = [];
for (const f of readdirSync(charDir).filter((x) => x.endsWith('.json'))) {
  let c = JSON.parse(readFileSync(join(charDir, f), 'utf8'));
  // Personaggi completi della seconda ondata: design e `agent` stanno nel ritratto indicato da `base`.
  if (typeof c.base === 'string' && existsSync(join(charDir, c.base))) {
    c = { ...JSON.parse(readFileSync(join(charDir, c.base), 'utf8')), ...c };
  }
  if (!c.id || !c.agent) continue;
  slugOfChar.set(slugify(c.id), c.agent);
  if (c.name) slugOfChar.set(slugify(c.name), c.agent);
  characters.push({ id: c.id, slug: c.agent, hero: !!c.hero });
}
// I ritratti (solo avatar, nessun GLB) hanno la configurazione in characters/ritratti/<nome>.json.
const ritrCharDir = join(charDir, 'ritratti');
if (existsSync(ritrCharDir)) {
  for (const f of readdirSync(ritrCharDir).filter((x) => x.endsWith('.json'))) {
    const c = JSON.parse(readFileSync(join(ritrCharDir, f), 'utf8'));
    if (!c.agent) continue;
    for (const k of [c.id, c.name, f.replace(/\.json$/, '')]) if (k) slugOfChar.set(slugify(k), c.agent);
  }
}
const portraits = new Set();
const done = new Set();
const avatarJobs = [];
for (const c of characters) {
  const glb = join(out3d, c.id, `${c.id}.glb`);
  const wanted = c.hero || all;
  if (!existsSync(glb)) continue;
  if (!wanted) {
    console.log(
      `salto    ${c.id} (${c.slug}): stile v2, in attesa di approvazione (usa --tutti per includerlo)`,
    );
    continue;
  }
  copy(glb, join(pub, 'models', 'agents', `${c.slug}.glb`));
  done.add(c.slug);
  const av = join(out3d, c.id, 'avatar_1024.png');
  if (existsSync(av)) {
    avatarJobs.push([av, c.slug]);
    portraits.add(c.slug);
  }
}
const ritrDir = join(out3d, 'ritratti');
if (existsSync(ritrDir)) {
  for (const d of readdirSync(ritrDir)) {
    const slug = slugOfChar.get(slugify(d));
    const av = join(ritrDir, d, 'avatar_1024.png');
    if (!slug || portraits.has(slug) || !existsSync(av)) {
      if (!slug) console.log(`salto    ritratti/${d}: nome non presente in stations.json ne' in characters/`);
      continue;
    }
    avatarJobs.push([av, slug]);
    portraits.add(slug);
  }
}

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

// la nebbia dietro alle schede: la stessa stanza, piccola e già sfocata (la usa .cave-fog in globals.css)
const fog = join(pub, 'images', 'cave_fog.webp');
await sharp(join(out3d, 'cave', 'cave_fallback_desktop.png'))
  .resize({ width: 320 })
  .blur(11)
  .modulate({ saturation: 1.25 })
  .webp({ quality: 70, effort: 6 })
  .toFile(fog);
console.log(`immagine cave_fog: webp ${kb(fog)}`);

for (const [av, slug] of avatarJobs) await img(av, `agents/${slug}`, 256, { webpQ: 88, avifQ: 62 });

// elenco degli agenti con ritratto: lo legge AgentAvatar (packages/ui) per scegliere tra ritratto e busto SVG
const uiPortraits = join(root, 'packages', 'ui', 'src', 'portraits.json');
// stesso formato che darebbe Biome (una riga se sta nei 110 caratteri, altrimenti uno per riga)
const plist = [...portraits].sort();
const oneLine = `[${plist.map((x) => `"${x}"`).join(', ')}]`;
writeFileSync(
  uiPortraits,
  `${oneLine.length <= 110 ? oneLine : `[\n${plist.map((x) => `  "${x}"`).join(',\n')}\n]`}\n`,
);
console.log(`scritto  packages/ui/src/portraits.json (${[...portraits].sort().join(', ')})`);
if (done.size === 0) console.log('attenzione: nessun GLB di personaggio copiato');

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
      builtin: a.builtin ?? false,
      ...(a.startsFrom ? { startsFrom: a.startsFrom } : {}),
      ...(a.scope === 'workspace' ? { scope: a.scope } : {}),
      ...(a.perPerson ? { perPerson: true } : {}),
      ...(a.ghlReads ? { ghlReads: { groups: a.ghlReads.groups, names: a.ghlReads.names === true } } : {}),
      outputFolder: a.outputFolder ?? m.output?.folder ?? null,
      options: a.options ?? {},
    })),
  };
}
writeFileSync(join(gen, 'agent-manifests.json'), `${JSON.stringify(manifests, null, 2)}\n`);
console.log(`scritto  src/data/generated/agent-manifests.json (${Object.keys(manifests).length} agenti)`);
const full = writeFullManifests(root);
console.log(`scritto  server/generated/agent-manifests.full.json (${full.count} agenti)`);
