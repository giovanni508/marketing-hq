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
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { freemem, homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ponteAcceso, scriviEvento } from './.claude/hooks/ponte.mjs';

/**
 * Misurato con Claude Code 2.1.355: una sessione ferma occupa 200-250 MB, circa 400 con il browser della light. Sotto
 * 2 GB liberi non se ne aprono altre.
 */
export const PESO_SESSIONE = 300 * 1024 * 1024;
export const PESO_BROWSER = 200 * 1024 * 1024;
export const MEMORIA_MINIMA = 2 * 1024 * 1024 * 1024;

/** Identificativo breve di una sessione in background: solo questo finisce in un comando o nel nome di un file. */
const ID = /^[0-9a-f]{6,36}$/;

/**
 * L'ambiente per i comandi di Claude Code. Quando la finestra la apre HQ Lab: niente variabili di altre sessioni e
 * niente chiavi API (si usa l'accesso della persona). A mano: si tolgono solo quelle della sessione di Claude Code
 * che ha lanciato lo script, se c'è; le scelte della persona restano.
 */
export function pulisciAmbiente(env, daHq) {
  const dentroClaude = Object.keys(env).some((k) => k.toUpperCase() === 'CLAUDECODE');
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    const n = k.toUpperCase();
    if (n === 'CLAUDECODE') continue;
    if ((daHq || dentroClaude) && n.startsWith('CLAUDE_') && n !== 'CLAUDE_CONFIG_DIR' && n !== 'CLAUDE_CODE_GIT_BASH_PATH')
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
    solo: valore('solo')?.split(',').filter(Boolean).map((t) => t.toLowerCase()) ?? null,
  };
}

/** L'identificativo che 'claude --bg' stampa («backgrounded · c971e91d · Kai»). */
export function idDaUscita(testo) {
  return /backgrounded[^0-9a-f]+([0-9a-f]{8})/i.exec(String(testo))?.[1] ?? null;
}

/** L'elenco JSON dentro l'uscita di 'claude agents', anche con righe di avviso prima. null = non si legge. */
export function leggiElenco(testo) {
  const t = String(testo ?? '');
  for (const m of t.matchAll(/^\s*\[/gm)) {
    try {
      const v = JSON.parse(t.slice(m.index, t.lastIndexOf(']') + 1));
      if (Array.isArray(v)) return v;
    } catch {
      /* era una riga di avviso: si prova la prossima */
    }
  }
  return null;
}

const stessa = (a, b) =>
  process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/**
 * Le sessioni in background di questa cartella: tipo dell'agente → { id, ferma }. Una sessione che ha già risposto è
 * 'done' e aspetta il prossimo messaggio: è aperta, anche se Claude Code ne ha spento il processo per risparmiare
 * memoria (riparte quando le si scrive). 'failed' e 'stopped' (computer spento, sessione fermata) sono ferme: si
 * riprendono con la loro conversazione, non si duplicano. registrate = id → tipo annotati aprendole (il nome lo può
 * cambiare la persona). soloNostre: con HQ Lab collegato, una sessione ferma che la persona ha aperto a mano non si
 * riprende, perché chiudendo da HQ Lab sparirebbe dal suo elenco.
 */
export function sessioniDellaSquadra(elenco, cartella, squadra, registrate = new Map(), soloNostre = false) {
  const out = new Map();
  for (const s of Array.isArray(elenco) ? elenco : []) {
    if (s?.kind !== 'background' || typeof s.cwd !== 'string' || !ID.test(String(s.id ?? ''))) continue;
    if (!stessa(s.cwd, cartella)) continue;
    const tipo = registrate.get(s.id) ?? squadra.find((m) => m.eroe === s.name)?.tipo;
    if (!tipo) continue;
    const trovata = { id: s.id, ferma: s.state === 'failed' || s.state === 'stopped', inizio: Number(s.startedAt) || 0 };
    if (soloNostre && trovata.ferma && !registrate.has(s.id)) continue;
    const altra = out.get(tipo);
    // più sessioni dello stesso agente: prima quella in piedi, poi la più recente
    if (!altra || (altra.ferma && !trovata.ferma) || (altra.ferma === trovata.ferma && trovata.inizio > altra.inizio))
      out.set(tipo, trovata);
  }
  return out;
}

/** Tutte le sessioni di Claude Code, anche quelle ferme (le versioni vecchie non hanno '--all'). null = non si legge. */
async function elencoSessioni(esegui) {
  for (const args of [['agents', '--json', '--all'], ['agents', '--json']]) {
    const r = await esegui(args, { visibile: false });
    const elenco = r.ok ? leggiElenco(r.uscita ?? r.testo) : null;
    if (elenco) return elenco;
  }
  return null;
}

/** La frase finale: la persona la legge nella finestra e, con il ponte acceso, anche in HQ Lab. */
export function riassumi({ aperte, nonAperte, motivo, daHq }) {
  const rifai = daHq ? 'premi «Riapri la finestra» in HQ Lab' : 'scrivi: node avvia-squadra.mjs';
  const totale = aperte.length + nonAperte.length;
  if (motivo === 'elenco')
    return 'Non riesco a leggere le sessioni di Claude Code già aperte, quindi non ne apro altre: sarebbero doppie. Aggiorna Claude Code (claude update) e poi ' + rifai + '.';
  if (motivo === 'memoria' && aperte.length === 0)
    return 'Non ho aperto nessun agente: la memoria libera del computer non basta. Chiudi qualche programma e poi ' + rifai + '.';
  if (motivo === 'memoria')
    return 'Ho aperto ' + aperte.length + ' agenti su ' + totale + ': per gli altri la memoria libera del computer non basta. Quelli aperti funzionano. Per aprire gli altri chiudi qualche programma e poi ' + rifai + '.';
  if (aperte.length === 0) return 'Non sono riuscito ad aprire gli agenti: il motivo è scritto nella finestra sul computer. Per riprovare ' + rifai + '.';
  if (nonAperte.length) return 'Ho aperto ' + aperte.length + ' agenti su ' + totale + '. Per riprovare con gli altri ' + rifai + '.';
  return totale === 1 ? 'Agente aperto: ' + aperte[0].eroe + '.' : 'Squadra aperta: ' + totale + ' agenti su ' + totale + '.';
}

/**
 * Apre le sessioni che mancano. Dipendenze passate da fuori, così si prova senza Claude:
 * esegui(args, {visibile}) → {ok, testo, uscita?}; memoriaLibera() → byte;
 * ponte = {acceso, registrate, segna, togli, riferisci}.
 */
export async function avvia({ squadra, cartella, esegui, memoriaLibera, scrivi, opzioni = {}, ponte = null }) {
  const daAvviare = opzioni.solo ? squadra.filter((m) => opzioni.solo.includes(m.tipo)) : squadra;
  const aperte = [];
  const saltate = [];
  const riprese = [];
  const nuove = [];
  const nonAperte = [];
  let modo = opzioni.modo ?? null;
  let motivo = null;
  const fine = () => {
    const riassunto = riassumi({ aperte, nonAperte, motivo, daHq: opzioni.daHq });
    if (saltate.length) scrivi(saltate.length + ' erano già aperte e non le ho duplicate.');
    if (nonAperte.length && aperte.length) scrivi('Non aperti: ' + nonAperte.map((m) => m.eroe).join(', ') + '.');
    scrivi(riassunto);
    ponte?.riferisci({
      v: 1,
      at: new Date().toISOString(),
      evento: 'Squadra',
      aperte: aperte.map((m) => m.tipo),
      nonAperte: nonAperte.map((m) => m.tipo),
      testo: riassunto,
    });
    return { aperte, saltate, riprese, nuove, nonAperte, modo, motivo };
  };

  if (daAvviare.length === 0) {
    scrivi('Nessun agente con questo nome. I nomi sono: ' + squadra.map((m) => m.tipo).join(', ') + '.');
    return { aperte, saltate, riprese, nuove, nonAperte, modo, motivo: 'nome' };
  }
  const elenco = await elencoSessioni(esegui);
  if (elenco === null) {
    motivo = 'elenco';
    nonAperte.push(...daAvviare);
    return fine();
  }
  const esistenti = sessioniDellaSquadra(elenco, cartella, squadra, ponte?.registrate(), Boolean(ponte?.acceso()));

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
    '--settings',
    '.claude/sessioni/' + m.tipo + '.json',
    ...(opzioni.modello ? ['--model', opzioni.modello] : []),
  ];

  /** Un agente che non esiste parte lo stesso, ma senza le sue regole, e si chiude subito: vale come non riuscito. */
  const riuscita = (r) => r.ok && !/no agent named/i.test(String(r.testo ?? ''));

  let domandaFatta = false;
  /** Il modo più autonomo che la persona ha già accettato: senza il suo consenso si ripiega su acceptEdits. */
  const apri = async (m) => {
    let primo = null;
    if (modo !== 'acceptEdits') {
      primo = await esegui(argomenti(m, 'bypassPermissions'), { visibile: false });
      if (primo.ok) {
        modo = 'bypassPermissions';
        return primo;
      }
    }
    const r = await esegui(argomenti(m, 'acceptEdits'), { visibile: false });
    if (r.ok) {
      if (modo !== 'acceptEdits')
        scrivi('Permessi: non hai accettato la modalità senza autorizzazioni, quindi gli agenti chiedono conferma nella loro finestra prima di alcune azioni.');
      modo = 'acceptEdits';
      return r;
    }
    if (domandaFatta) return r;
    domandaFatta = true;
    scrivi('Claude Code può farti una domanda qui sotto (per esempio se ti fidi della cartella). Rispondi tu.');
    // se il primo rifiuto era per la cartella e non per i permessi, il consenso c'è già: anche il primo agente parte come gli altri
    const permessi = /not trusted/i.test(String(primo?.testo ?? '')) ? 'bypassPermissions' : 'acceptEdits';
    const v = await esegui(argomenti(m, permessi), { visibile: true });
    if (v.ok) modo = permessi === 'bypassPermissions' ? permessi : modo;
    return v;
  };

  const iniziale = memoriaLibera();
  let previsto = 0;
  const pesoDi = (m) => PESO_SESSIONE + (m.browser ? PESO_BROWSER : 0);
  /**
   * C'è posto per un'altra? Conta la peggiore tra la memoria letta adesso e quella stimata: un processo appena partito
   * non ha ancora preso la sua parte. Se finora ognuna ha pesato più del previsto, vale il peso visto.
   */
  const basta = (m) => {
    const adesso = memoriaLibera();
    const partite = nuove.length + riprese.length;
    const peso = Math.max(pesoDi(m), partite ? (iniziale - adesso) / partite : 0);
    return Math.min(adesso, iniziale - previsto) - peso >= MEMORIA_MINIMA;
  };

  let chiusaDaHq = false;
  for (const m of daAvviare) {
    if (opzioni.daHq && ponte && !ponte.acceso()) {
      chiusaDaHq = true;
      break;
    }
    const gia = esistenti.get(m.tipo);
    if (gia && !gia.ferma) {
      saltate.push(m);
      aperte.push(m);
      continue;
    }
    if (motivo === 'memoria' || !basta(m)) {
      motivo = 'memoria';
      nonAperte.push(m);
      continue;
    }
    if (gia) {
      scrivi('Riprendo ' + m.eroe + '…');
      const r = await esegui(['respawn', gia.id], { visibile: false });
      if (r.ok) {
        aperte.push(m);
        riprese.push({ ...m, id: gia.id });
        previsto += pesoDi(m);
        ponte?.segna(gia.id, m.tipo);
        continue;
      }
      // conversazione non più sul disco, o aperta altrove: se ne apre una nuova
    }
    scrivi('Apro ' + m.eroe + '…');
    const r = await apri(m);
    if (!riuscita(r)) {
      nonAperte.push(m);
      scrivi('Non sono riuscito ad aprire ' + m.eroe + '. ' + String(r.testo ?? '').trim().slice(0, 300));
      const resto = idDaUscita(r.testo);
      if (resto) await esegui(['rm', resto], { visibile: false });
      // se non si apre nemmeno la prima, il problema è di tutte: inutile insistere
      if (aperte.length === 0) {
        nonAperte.push(...daAvviare.slice(daAvviare.indexOf(m) + 1));
        motivo = 'errore';
        break;
      }
      continue;
    }
    const id =
      idDaUscita(r.testo) ??
      sessioniDellaSquadra(await elencoSessioni(esegui), cartella, [m]).get(m.tipo)?.id ??
      null;
    aperte.push(m);
    nuove.push({ ...m, id });
    previsto += pesoDi(m);
    if (id) ponte?.segna(id, m.tipo);
  }

  if (chiusaDaHq || (opzioni.daHq && ponte && !ponte.acceso())) {
    // come fa HQ Lab quando si chiude: ferma e toglie dal pannello (la conversazione resta: claude --resume)
    for (const n of [...nuove, ...riprese]) {
      if (!n.id) continue;
      await esegui(['stop', n.id], { visibile: false });
      await esegui(['rm', n.id], { visibile: false });
      ponte?.togli(n.id);
    }
    scrivi('La sessione è stata chiusa da HQ Lab: ho fermato quelle appena aperte.');
    return { aperte: [], saltate, riprese, nuove, nonAperte: daAvviare, modo, motivo: 'chiusa' };
  }

  // una sessione può morire appena partita (poca memoria): si controlla prima di dire che è aperta
  if (nuove.length + riprese.length) {
    const morte = new Set((await elencoSessioni(esegui))?.filter((s) => s?.state === 'failed').map((s) => s.id));
    for (const n of [...nuove, ...riprese]) {
      if (!n.id || !morte.has(n.id)) continue;
      aperte.splice(aperte.findIndex((m) => m.tipo === n.tipo), 1);
      nonAperte.push(daAvviare.find((m) => m.tipo === n.tipo));
      scrivi(n.eroe + ' si è chiuso appena aperto.');
    }
  }
  return fine();
}

/**
 * Il pannello: chi scrive nel campo in basso apre una sessione in più, che così nasce con le regole del coordinatore e
 * senza i programmi MCP della persona (altrimenti sarebbe una sessione qualsiasi).
 */
export function argomentiPannello(cartella, coordinatore, modo = null) {
  return [
    'agents',
    '--cwd',
    cartella,
    '--agent',
    coordinatore,
    '--settings',
    '.claude/sessioni/' + coordinatore + '.json',
    ...(modo ? ['--permission-mode', modo] : []),
  ];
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
  const uscita = String(r.stdout ?? '');
  return { ok: r.status === 0, uscita, testo: uscita + String(r.stderr ?? '') + (r.error ? r.error.message : '') };
}

/**
 * Il ponte visto dallo script: acceso o no, gli id avviati (per fermare solo quelli) e il riassunto. Vale solo per la
 * sessione di HQ Lab che c'era alla partenza: se la persona chiude e riapre, la finestra nuova fa da sé.
 */
export function ponteDellaCartella(cartella) {
  const prima = ponteAcceso(cartella);
  const ora = () => {
    const p = ponteAcceso(cartella);
    return p && p.sessionId === prima?.sessionId ? p : null;
  };
  const avviate = prima ? join(prima.dir, 'avviate') : null;
  return {
    acceso: () => ora() !== null,
    registrate() {
      const out = new Map();
      try {
        for (const id of readdirSync(avviate))
          if (ID.test(id)) out.set(id, readFileSync(join(avviate, id), 'utf8').trim());
      } catch {
        /* nessuna sessione annotata */
      }
      for (const [id, tipo] of out) if (!tipo) out.delete(id);
      return out;
    },
    segna(id, tipo) {
      if (!ora() || !ID.test(String(id))) return;
      mkdirSync(avviate, { recursive: true });
      writeFileSync(join(avviate, id), tipo);
    },
    togli(id) {
      if (avviate && ID.test(String(id))) rmSync(join(avviate, id), { force: true });
    },
    riferisci(voce) {
      const p = ora();
      if (p) scriviEvento(p, voce);
    },
  };
}

/** Oltre questo tempo il blocco di un'altra finestra non vale più. */
const BLOCCO_MASSIMO = 15 * 60 * 1000;

const processoVivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
};

/**
 * Una finestra alla volta apre la squadra di una cartella: due insieme (due clic di fila) non vedrebbero le sessioni
 * l'una dell'altra e le aprirebbero doppie. true = tocca a noi; false = c'è un'altra finestra al lavoro.
 */
export function prendiBlocco(file, { pid = process.pid, vivo = processoVivo, adesso = Date.now } = {}) {
  for (let giro = 0; giro < 3; giro++) {
    try {
      writeFileSync(file, String(pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e?.code !== 'EEXIST') return true; // cartella temporanea non scrivibile: meglio aprire che restare fermi
    }
    let altro = 0;
    let eta = 0;
    try {
      altro = Number(readFileSync(file, 'utf8')) || 0;
      eta = adesso() - statSync(file).mtimeMs;
    } catch {
      continue; // tolto proprio adesso
    }
    if (altro === pid) return true;
    // vuoto = l'altra finestra lo sta scrivendo in questo istante
    if (altro ? eta < BLOCCO_MASSIMO && vivo(altro) : eta < 5000) return false;
    rmSync(file, { force: true });
  }
  return false;
}

export const fileBlocco = (cartella) =>
  join(tmpdir(), 'hq-light-' + createHash('sha256').update(resolve(cartella).toLowerCase()).digest('hex').slice(0, 16) + '.blocco');

async function principale() {
  const cartella = dirname(fileURLToPath(import.meta.url));
  const opzioni = leggiArgomenti(process.argv.slice(2));
  const env = pulisciAmbiente(process.env, opzioni.daHq);
  const bin = trovaClaude(env);
  const scrivi = (riga) => process.stdout.write(riga + '\n');
  const esegui = (args, o) => eseguiClaude(bin, args, { cwd: cartella, env, visibile: o.visibile });
  const ponte = ponteDellaCartella(cartella);
  scrivi('HQ Light: apro una sessione di Claude Code per ogni agente.');
  scrivi('Restano ferme e non consumano finché non scrivi.');
  if (ponte.acceso())
    scrivi('Quello che scrivi agli agenti di questa cartella, e le loro risposte, compare anche in HQ Lab: lo vedete tu e il Capo. Non scrivere password o codici.');
  scrivi('Memoria libera: ' + (freemem() / 1024 / 1024 / 1024).toFixed(1).replace('.', ',') + ' GB.');

  const blocco = fileBlocco(cartella);
  if (!prendiBlocco(blocco)) {
    scrivi('Un\'altra finestra sta già aprendo la squadra: aspetto che finisca.');
    while (!prendiBlocco(blocco)) await new Promise((r) => setTimeout(r, 1000));
  }
  let esito;
  try {
    esito = await avvia({ squadra: SQUADRA, cartella, esegui, memoriaLibera: freemem, scrivi, opzioni, ponte });
  } finally {
    rmSync(blocco, { force: true });
  }
  if (opzioni.senzaPannello || esito.motivo === 'chiusa' || esito.aperte.length === 0) return;
  scrivi('Apro il pannello: scegli un agente con le frecce, Invio per parlargli.');
  eseguiClaude(bin, argomentiPannello(cartella, SQUADRA[0].tipo, esito.modo), { cwd: cartella, env, visibile: true });
  scrivi('Pannello chiuso. Le sessioni restano aperte: per tornarci scrivi node avvia-squadra.mjs');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principale().catch((e) => {
    process.stdout.write('HQ Light: non riesco ad aprire la squadra. ' + (e?.message ?? e) + '\n');
    process.exitCode = 1;
  });
}
