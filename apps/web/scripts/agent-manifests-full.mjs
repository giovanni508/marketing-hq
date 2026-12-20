// Manifest completi degli agenti per il server di produzione (Vercel): `server/generated/agent-manifests.full.json`.
// Su Vercel non c'è il disco di `agents/`: le bozze (`decideDraft`) e il lancio leggono i manifest da qui. Il testo dei
// prompt non serve al server web (lo usa il computer) e non si impacchetta.
// Si lancia da solo (`node scripts/agent-manifests-full.mjs`) e da `sync-assets.mjs`.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function writeFullManifests(root) {
  const agentsDir = join(root, 'agents');
  const out = {};
  for (const slug of readdirSync(agentsDir).sort()) {
    let m;
    try {
      m = JSON.parse(readFileSync(join(agentsDir, slug, 'agent.json'), 'utf8'));
    } catch {
      continue;
    }
    if (m.id !== slug) throw new Error(`agents/${slug}/agent.json: id "${m.id}" diverso dalla cartella`);
    out[slug] = m;
  }
  const dir = join(root, 'apps', 'web', 'server', 'generated');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'agent-manifests.full.json');
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
  return { file, count: Object.keys(out).length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const r = writeFullManifests(root);
  console.log(`scritto  server/generated/agent-manifests.full.json (${r.count} agenti)`);
}
