// File generato da `pnpm hq-light` dalle fonti della versione web: non modificarlo a mano (vedi LEGGIMI.md).
// Apre una sessione di Claude Code per ogni agente di HQ Light: node avvia-squadra.mjs

export const SQUADRA = [
  { eroe: "Zeno", tipo: "zeno" },
  { eroe: "Teo", tipo: "teo" },
  { eroe: "Kai", tipo: "kai", browser: true },
  { eroe: "Nilo", tipo: "nilo" },
  { eroe: "Lin", tipo: "lin" },
  { eroe: "Sole", tipo: "sole", browser: true },
  { eroe: "Pia", tipo: "pia", browser: true },
  { eroe: "Gus", tipo: "gus" },
  { eroe: "Rio", tipo: "rio" },
  { eroe: "Vera", tipo: "vera" },
  { eroe: "Eco", tipo: "eco" },
  { eroe: "Mira", tipo: "mira" },
  { eroe: "Dario", tipo: "dario", browser: true },
  { eroe: "Nina", tipo: "nina" },
  { eroe: "Ada", tipo: "ada" },
  { eroe: "Bit", tipo: "bit" },
  { eroe: "Iris", tipo: "iris" },
  { eroe: "Bruno", tipo: "bruno", browser: true },
  { eroe: "Orso", tipo: "orso" },
];

export const NOTA_SESSIONE = "Sessione tutta tua di HQ Light: non sei stato creato da una Regia. Ti scrive direttamente il Capo. Segui la sezione Sessioni separate di CLAUDE.md.";

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ponteAcceso, scriviEvento } from './.claude/hooks/ponte.mjs';

/** Una sessione ferma pesa circa 300 MB; sotto 2 GB liberi non se ne aprono altre. */
export const PESO_SESSIONE = 300 * 1024 * 1024;
export const MEMORIA_MINIMA = 2 * 1024 * 1024 * 1024;

/**
 * L'ambiente per i comandi di Claude Code: senza le variabili della sessione che ha lanciato lo script (se c'è) e,
 * quando la finestra la apre HQ Lab, senza chiavi API (si usa l'accesso della persona).
 */
export function pulisciAmbiente(env, daHq) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    const n = k.toUpperCase();
    if (n === 'CLAUDECODE' || (n.startsWith('CLAUDE_') && n !== 'CLAUDE_CONFIG_DIR' && n !== 'CLAUDE_CODE_GIT_BASH_PATH'))
      continue;
    if (daHq && n.startsWith('ANTHROPIC_')) continue;
    out[k] = v;
  }
  return out;
}

export function leggiArgomenti(argv) {
  const valore = (nome) => argv.find((a) => a.startsWith('--' + nome + '='))?.split('=')[1] ?? null;
  return {
    daHq: argv.includes('--da-hq'),
    senzaPannello: argv.includes('--senza-pannello'),
    modello: valore('modello'),
    modo: valore('modo') === 'acceptEdits' ? 'acceptEdits' : null,
    solo: valore('solo')?.split(',').filter(Boolean) ?? null,
  };
}

/** L'identificativo che 'claude --bg' stampa («backgrounded · c971e91d · Kai»). */
export function idDaUscita(testo) {
  return /backgrounded[^0-9a-f]+([0-9a-f]{8})/i.exec(String(testo))?.[1] ?? null;
}

const stessa = (a, b) =>
  process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/** Le sessioni in background ancora in piedi in questa cartella: nome → id. */
export function giaAperte(elenco, cartella) {
  const out = new Map();
  for (const s of Array.isArray(elenco) ? elenco : []) {
    if (s?.kind !== 'background' || typeof s.cwd !== 'string' || typeof s.name !== 'string') continue;
    if (['done', 'failed', 'stopped'].includes(s.state) || !stessa(s.cwd, cartella)) continue;
    out.set(s.name, String(s.id ?? ''));
  }
  return out;
}

async function elencoAperte(esegui, cartella) {
  const r = await esegui(['agents', '--json'], { visibile: false });
  try {
    return giaAperte(JSON.parse(r.testo.slice(r.testo.indexOf('['), r.testo.lastIndexOf(']') + 1)), cartella);
  } catch {
    return null;
  }
}

/**
 * Apre le sessioni che mancano. Dipendenze passate da fuori, così si prova senza Claude:
 * esegui(args, {visibile}) → {ok, testo}; memoriaLibera() → byte; ponte = {acceso, segna, togli, riferisci}.
 */
export async function avvia({ squadra, cartella, esegui, memoriaLibera, scrivi, opzioni = {}, ponte = null }) {
  const daAvviare = opzioni.solo ? squadra.filter((m) => opzioni.solo.includes(m.tipo)) : squadra;
  const prima = await elencoAperte(esegui, cartella);
  if (prima === null) scrivi('Non riesco a leggere le sessioni già aperte: vado avanti.');
  const aperte = [];
  const saltate = [];
  const nuove = [];
  const nonAperte = [];
  let modo = opzioni.modo ?? null;
  let domandaFatta = false;
  let motivo = null;
  const iniziale = memoriaLibera();

  const argomenti = (m, permessi) => [
    '--bg',
    '--name',
    m.eroe,
    '--agent',
    m.tipo,
    '--permission-mode',
    permessi,
    '--append-system-prompt',
    NOTA_SESSIONE,
    ...(m.browser ? [] : ['--settings', '.claude/senza-browser.json']),
    ...(opzioni.modello ? ['--model', opzioni.modello] : []),
  ];

  /** Il modo più autonomo che la persona ha già accettato: senza il suo consenso si ripiega su acceptEdits. */
  const apri = async (m) => {
    if (modo !== 'acceptEdits') {
      const r = await esegui(argomenti(m, 'bypassPermissions'), { visibile: false });
      if (r.ok) {
        modo = 'bypassPermissions';
        return r;
      }
    }
    const r = await esegui(argomenti(m, 'acceptEdits'), { visibile: false });
    if (r.ok) {
      if (modo !== 'acceptEdits')
        scrivi('Permessi: non hai accettato la modalità senza autorizzazioni, quindi le sessioni chiedono conferma per i comandi.');
      modo = 'acceptEdits';
      return r;
    }
    if (domandaFatta) return r;
    domandaFatta = true;
    scrivi('Claude Code può farti una domanda qui sotto (per esempio se ti fidi della cartella). Rispondi tu.');
    return esegui(argomenti(m, 'acceptEdits'), { visibile: true });
  };

  let chiusaDaHq = false;
  for (const m of daAvviare) {
    if (opzioni.daHq && ponte && !ponte.acceso()) {
      chiusaDaHq = true;
      break;
    }
    if (prima?.has(m.eroe)) {
      saltate.push(m);
      aperte.push(m);
      continue;
    }
    if (motivo === 'memoria' || Math.min(memoriaLibera(), iniziale - nuove.length * PESO_SESSIONE) - PESO_SESSIONE < MEMORIA_MINIMA) {
      motivo = 'memoria';
      nonAperte.push(m);
      continue;
    }
    scrivi('Apro ' + m.eroe + '…');
    const r = await apri(m);
    if (!r.ok) {
      nonAperte.push(m);
      scrivi('Non sono riuscito ad aprire ' + m.eroe + '. ' + String(r.testo ?? '').trim().slice(0, 300));
      // se non si apre nemmeno la prima, il problema è di tutte: inutile insistere
      if (nuove.length === 0 && saltate.length === 0) {
        nonAperte.push(...daAvviare.slice(daAvviare.indexOf(m) + 1));
        motivo = 'errore';
        break;
      }
      continue;
    }
    const id = idDaUscita(r.testo) ?? (await elencoAperte(esegui, cartella))?.get(m.eroe) ?? null;
    aperte.push(m);
    nuove.push({ ...m, id });
    if (id) ponte?.segna(id);
  }

  if (chiusaDaHq || (opzioni.daHq && ponte && !ponte.acceso())) {
    for (const n of nuove) {
      if (!n.id) continue;
      await esegui(['stop', n.id], { visibile: false });
      ponte?.togli(n.id);
    }
    scrivi('La sessione è stata chiusa da HQ Lab: ho fermato quelle appena aperte.');
    return { aperte: [], saltate, nuove, nonAperte: daAvviare, modo, motivo: 'chiusa' };
  }

  const n = aperte.length + ' sessioni su ' + daAvviare.length;
  let riassunto = 'Squadra aperta: ' + n + '.';
  if (motivo === 'memoria')
    riassunto =
      'Ho aperto ' + n + ': con altre la memoria libera scenderebbe sotto 2 GB. Chiudi qualche programma e scrivi: node avvia-squadra.mjs';
  else if (nonAperte.length) riassunto = 'Ho aperto ' + n + '. Per riprovare le altre scrivi: node avvia-squadra.mjs';
  if (saltate.length) scrivi(saltate.length + ' erano già aperte e non le ho duplicate.');
  scrivi(riassunto);
  ponte?.riferisci({
    v: 1,
    at: new Date().toISOString(),
    evento: 'Squadra',
    aperte: aperte.map((m) => m.tipo),
    nonAperte: nonAperte.map((m) => m.tipo),
    testo: riassunto,
  });
  return { aperte, saltate, nuove, nonAperte, modo, motivo };
}

/** Il programma 'claude': quello indicato, quello nel PATH o quello installato nella cartella della persona. */
export function trovaClaude(env = process.env, platform = process.platform) {
  if (env.HQ_CLAUDE_BIN) return env.HQ_CLAUDE_BIN;
  if (platform !== 'win32') return 'claude';
  const cartelle = String(env.PATH ?? env.Path ?? '').split(delimiter).filter((d) => d && isAbsolute(d));
  cartelle.push(join(homedir(), '.local', 'bin'));
  for (const nome of ['claude.exe', 'claude.cmd'])
    for (const d of cartelle) if (existsSync(join(d, nome))) return join(d, nome);
  return 'claude';
}

/** Esegue Claude Code: senza shell, tranne lo shim .cmd di npm (argomenti controllati e tra virgolette). */
export function eseguiClaude(bin, args, { cwd, env, visibile }) {
  const shim = /\.(cmd|bat)$/i.test(bin);
  const opzioni = {
    cwd,
    env,
    encoding: 'utf8',
    stdio: visibile ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    ...(visibile ? {} : { timeout: 120000 }),
  };
  const r = shim
    ? spawnSync([bin, ...args].map((a) => '"' + String(a).replace(/["%!\r\n]/g, ' ') + '"').join(' '), {
        ...opzioni,
        shell: true,
      })
    : spawnSync(bin, args, opzioni);
  return { ok: r.status === 0, testo: String(r.stdout ?? '') + String(r.stderr ?? '') + (r.error ? r.error.message : '') };
}

/** Il ponte visto dallo script: acceso o no, gli id avviati (per fermare solo quelli) e il riassunto. */
export function ponteDellaCartella(cartella) {
  const ora = () => ponteAcceso(cartella);
  return {
    acceso: () => ora() !== null,
    segna(id) {
      const p = ora();
      if (!p) return;
      mkdirSync(join(p.dir, 'avviate'), { recursive: true });
      writeFileSync(join(p.dir, 'avviate', id), '');
    },
    togli(id) {
      const p = ora();
      if (p) rmSync(join(p.dir, 'avviate', id), { force: true });
    },
    riferisci(voce) {
      const p = ora();
      if (p) scriviEvento(p, voce);
    },
  };
}

async function principale() {
  const cartella = dirname(fileURLToPath(import.meta.url));
  const opzioni = leggiArgomenti(process.argv.slice(2));
  const env = pulisciAmbiente(process.env, opzioni.daHq);
  const bin = trovaClaude(env);
  const scrivi = (riga) => process.stdout.write(riga + '\n');
  const esegui = (args, o) => eseguiClaude(bin, args, { cwd: cartella, env, visibile: o.visibile });
  scrivi('HQ Light: apro una sessione di Claude Code per ogni agente.');
  scrivi('Restano ferme e non consumano finché non scrivi.');
  const libera = (freemem() / 1024 / 1024 / 1024).toFixed(1);
  scrivi('Memoria libera: ' + libera + ' GB.');
  const esito = await avvia({
    squadra: SQUADRA,
    cartella,
    esegui,
    memoriaLibera: freemem,
    scrivi,
    opzioni,
    ponte: ponteDellaCartella(cartella),
  });
  if (opzioni.senzaPannello || esito.motivo === 'chiusa' || esito.aperte.length === 0) return;
  scrivi('Apro il pannello: scegli un agente con le frecce, Invio per parlargli.');
  eseguiClaude(bin, ['agents', '--cwd', cartella], { cwd: cartella, env, visibile: true });
  scrivi('Pannello chiuso. Le sessioni restano aperte: per rivederle scrivi claude agents');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principale().catch((e) => {
    process.stdout.write('HQ Light: non riesco ad aprire la squadra. ' + (e?.message ?? e) + '\n');
    process.exitCode = 1;
  });
}
