/**
 * La cartella di «Passa a Claude Code» (decisione 515): `~/HQ-Lab-Claude/<agenzia>`, calcolata qui e mai presa dalla
 * web. Si prepara copiando la versione light installata: i file generati si aggiornano a ogni apertura, i dati della
 * persona non si toccano mai (e non si copiano dal modello, se chi ha HQ Lab usa anche la light da lì).
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import type { MemberRole } from '@hq/core';
import { readJson } from './files.ts';

export function claudeCodeFolder(
  slug: string,
  o: { home?: string; env?: Record<string, string | undefined> } = {},
): string {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('nome breve dell’agenzia non valido');
  const env = o.env ?? process.env;
  const home = o.home ?? homedir();
  if (!/\s/.test(home)) return join(home, 'HQ-Lab-Claude', slug);
  // percorso senza spazi anche quando il nome della persona ne ha: nella radice del disco, una cartella per persona
  const who = (env.USERNAME ?? 'utente').replace(/[^A-Za-z0-9_-]+/g, '') || 'utente';
  return join(`${env.SystemDrive ?? 'C:'}${sep}`, `HQ-Lab-Claude-${who}`, slug);
}

/** La stessa cartella come la si dice a HQ Lab: il percorso intero contiene il nome utente di Windows. */
export const folderForApp = (slug: string): string => `HQ-Lab-Claude/${slug}`;

/** Dati della persona: stessa regola di `datoLocale` nel generatore della light (un test le confronta). */
export function isLocalData(path: string): boolean {
  if (path === 'chat-squadra.md' || path === '.claude/settings.local.json') return true;
  if (path.startsWith('.browser/')) return true;
  const [top, ...rest] = path.split('/');
  const r = rest.join('/');
  if (top === 'clienti') return !(r === 'LEGGIMI.md' || r.startsWith('_esempio/'));
  if (top === 'bozze') return !(r === 'LEGGIMI.md' || r === '_modello.md');
  if (top === 'registro') return r !== 'LEGGIMI.md';
  if (top === 'memoria') return !['LEGGIMI.md', 'settori/.gitkeep', 'agenti/.gitkeep'].includes(r);
  return false;
}

export const TEMPLATE_MISSING =
  'La versione light non c’è in questo HQ Lab sul computer (cartella hq-light): aggiorna HQ Lab e riprova.';

const isLink = (p: string): boolean => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

const isFile = (p: string): boolean => {
  try {
    return lstatSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * Cosa ha copiato HQ Lab (percorso → impronta): un file tolto dalla light si toglie anche qui, ma solo se è ancora
 * quello. C'è anche il ruolo di chi apre la squadra: la guardia della light approva le bozze come `canDecideDraft`.
 */
const COPIED = '.claude/hq-lab.json';
const fingerprint = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 32);

/** Un agente o un hook che la light non ha più resterebbe attivo per sempre nella cartella. */
function removeOld(target: string, copied: Record<string, string>): void {
  const before = readJson<{ files?: Record<string, unknown> }>(join(target, COPIED))?.files ?? {};
  // Windows e macOS non distinguono maiuscole e minuscole: `Clienti/x` è `clienti/x`
  const current = new Set(Object.keys(copied).map((p) => p.toLowerCase()));
  for (const [rel, print] of Object.entries(before)) {
    // solo percorsi come li scrive questo file (niente `.`, `..`, pezzi vuoti, barre di Windows): un elenco manomesso
    // non porta fuori dalla cartella né, scritti in altro modo, sui dati della persona
    if (/[\\:]/.test(rel) || rel.split('/').some((p) => p === '' || p === '.' || p === '..')) continue;
    const low = rel.toLowerCase();
    if (current.has(low) || isLocalData(rel) || isLocalData(low)) continue;
    const file = join(target, rel);
    // solo file: una cartella al posto di quello copiato resta dov'è
    if (!isFile(file) || fingerprint(file) !== print) continue;
    rmSync(file, { force: true });
  }
}

/** Copia o aggiorna i file generati e scrive il ruolo di adesso. Restituisce quanti file ha copiato. */
export function prepareClaudeCodeFolder(template: string, target: string, role: MemberRole): number {
  if (!existsSync(join(template, 'CLAUDE.md')) || !existsSync(join(template, 'avvia-squadra.mjs')))
    throw new Error(TEMPLATE_MISSING);
  mkdirSync(target, { recursive: true });
  let written = 0;
  const copied: Record<string, string> = {};
  for (const entry of readdirSync(template, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const rel = relative(template, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (isLocalData(rel) || rel.startsWith('.git/') || rel.includes('node_modules/')) continue;
    const from = join(template, rel);
    const to = join(target, rel);
    if (isLink(to)) continue;
    copied[rel] = fingerprint(from);
    if (existsSync(to) && readFileSync(to).equals(readFileSync(from))) continue;
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    written++;
  }
  removeOld(target, copied);
  const manifest = JSON.stringify({ v: 1, role, files: copied }, null, 1);
  const list = join(target, COPIED);
  if (!existsSync(list) || readFileSync(list, 'utf8') !== manifest) {
    mkdirSync(dirname(list), { recursive: true });
    writeFileSync(list, manifest);
  }
  // la chat della squadra serve subito alle sessioni: si crea solo se non c'è
  const chat = join(target, 'chat-squadra.md');
  const model = join(template, 'chat-squadra.modello.md');
  if (!existsSync(chat) && existsSync(model)) writeFileSync(chat, readFileSync(model));
  return written;
}
