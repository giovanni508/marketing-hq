import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AGENT_CATALOG } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generaHqLight } from '../../scripts/hq-light/genera.ts';

/**
 * «Passa a Claude Code» nella light (decisioni 515-517): lo script che apre le sessioni, il ponte e le sessioni separate.
 * Si provano i file veri di `hq-light/`, con un Claude finto: nessuna sessione si apre.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIGHT = join(ROOT, 'hq-light');
const generati = generaHqLight(ROOT);
const carica = (p: string) => import(pathToFileURL(join(LIGHT, p)).href);
const impostazioni = (tipo: string) => JSON.parse(generati.get(`.claude/sessioni/${tipo}.json`) ?? '{}');

// biome-ignore lint/suspicious/noExplicitAny: i file generati sono JavaScript senza tipi
let script: any;
// biome-ignore lint/suspicious/noExplicitAny: come sopra
let ponte: any;
const temporanee: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hq-sessioni-'));
  temporanee.push(d);
  return d;
};

beforeAll(async () => {
  script = await carica('avvia-squadra.mjs');
  ponte = await carica('.claude/hooks/ponte.mjs');
});
afterAll(() => {
  for (const d of temporanee) rmSync(d, { recursive: true, force: true });
});

const GB = 1024 ** 3;

interface Finto {
  chiamate: Array<{ args: string[]; visibile: boolean }>;
  righe: string[];
  segnate: string[];
  tolte: string[];
  riferite: Array<Record<string, unknown>>;
}

/** Un Claude finto: `rifiuta` dice quali avvii non riescono. */
function finto(
  o: {
    aperte?: Array<Record<string, unknown>>;
    rifiuta?: (args: string[], visibile: boolean) => boolean | string;
    memoria?: () => number;
    acceso?: () => boolean;
    opzioni?: Record<string, unknown>;
    /** Id → tipo annotati da HQ Lab aprendole. */
    registrate?: Map<string, string>;
    /** Cosa risponde `claude agents` (default: le aperte e quelle nate qui). */
    agents?: (args: string[]) => { ok: boolean; testo: string };
    /** Testo di un avvio riuscito, al posto di quello normale. */
    avviata?: (eroe: string, id: string) => string;
    /** Stato delle sessioni nate qui (default `blocked`: aspettano il primo messaggio). */
    statoNuove?: (eroe: string) => string;
  } = {},
) {
  const f: Finto = { chiamate: [], righe: [], segnate: [], tolte: [], riferite: [] };
  const elenco = (o.aperte ?? []).map((s) => ({ ...s }));
  let n = 0;
  const avvia = () =>
    script.avvia({
      squadra: script.SQUADRA,
      cartella: LIGHT,
      memoriaLibera: o.memoria ?? (() => 16 * GB),
      scrivi: (r: string) => f.righe.push(r),
      opzioni: o.opzioni ?? {},
      esegui: async (args: string[], { visibile }: { visibile: boolean }) => {
        f.chiamate.push({ args, visibile });
        if (args[0] === 'agents') return o.agents?.(args) ?? { ok: true, testo: JSON.stringify(elenco) };
        if (args[0] === 'stop' || args[0] === 'rm') return { ok: true, testo: '' };
        const rifiuto = o.rifiuta?.(args, visibile);
        if (rifiuto) return { ok: false, testo: rifiuto === true ? 'rifiutato' : rifiuto };
        if (args[0] === 'respawn') {
          // dal vivo: la sessione ferma riparte e l'elenco la dà `working`
          for (const s of elenco) if (s.id === args[1]) s.state = 'working';
          return { ok: true, testo: `restarted ${args[1]}` };
        }
        const id = (++n).toString(16).padStart(8, '0');
        const eroe = String(args[2]);
        elenco.push({
          kind: 'background',
          cwd: LIGHT,
          name: eroe,
          id,
          state: o.statoNuove?.(eroe) ?? 'blocked',
        });
        // con la finestra visibile l'uscita la vede la persona, non lo script
        if (visibile) return { ok: true, testo: '' };
        return { ok: true, testo: o.avviata?.(eroe, id) ?? `backgrounded · ${id} · ${eroe} (idle)` };
      },
      ponte: {
        acceso: o.acceso ?? (() => true),
        registrate: () => o.registrate ?? new Map(),
        segna: (id: string) => f.segnate.push(id),
        togli: (id: string) => f.tolte.push(id),
        riferisci: (v: Record<string, unknown>) => f.riferite.push(v),
      },
    });
  const avvii = () => f.chiamate.filter((c) => c.args[0] === '--bg');
  const modo = (args: string[]) => args[args.indexOf('--permission-mode') + 1];
  return { f, avvia, avvii, modo };
}

describe('avvia-squadra.mjs', () => {
  it('una sessione per ognuno dei 19 agenti, Zeno per primo, senza un primo messaggio', async () => {
    expect(script.SQUADRA).toHaveLength(19);
    expect(script.SQUADRA[0]).toMatchObject({ eroe: 'Zeno', tipo: 'zeno' });
    expect(script.SQUADRA.map((m: { eroe: string }) => m.eroe).sort()).toEqual(
      AGENT_CATALOG.map((a) => a.hero.name).sort(),
    );
    const { f, avvia, avvii, modo } = finto();
    const esito = await avvia();
    expect(esito.aperte).toHaveLength(19);
    expect(avvii()).toHaveLength(19);
    for (const c of avvii()) {
      expect(c.args.slice(0, 2)).toEqual(['--bg', '--name']);
      expect(c.args[c.args.indexOf('--agent') + 1]).toBe(c.args[2]?.toLowerCase());
      expect(c.visibile).toBe(false);
      expect(modo(c.args)).toBe('bypassPermissions');
      // nessun prompt: ogni argomento dopo un'opzione è il suo valore
      expect(c.args.filter((a, i) => !a.startsWith('--') && !c.args[i - 1]?.startsWith('--'))).toEqual([]);
    }
    expect(f.segnate).toHaveLength(19);
    expect(f.riferite[0]).toMatchObject({ evento: 'Squadra', nonAperte: [] });
  });

  it('ogni sessione parte con le sue impostazioni: niente programmi MCP della persona, browser solo a chi lo usa', async () => {
    const { avvia, avvii } = finto();
    await avvia();
    for (const c of avvii()) {
      const tipo = c.args[c.args.indexOf('--agent') + 1] as string;
      expect(c.args[c.args.indexOf('--settings') + 1]).toBe(`.claude/sessioni/${tipo}.json`);
      const nomi: string[] = impostazioni(tipo).allowedMcpServers.flatMap(
        (v: { serverName?: string }) => v.serverName ?? [],
      );
      // i connettori remoti (claude.ai) ci sono sempre; un programma locale solo se ha il nome di un suo connettore
      expect(impostazioni(tipo).allowedMcpServers[0]).toEqual({ serverUrl: '*://*' });
      for (const n of nomi) expect(n).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(nomi).toContain('google-drive');
    }
    expect(impostazioni('dario').allowedMcpServers).toContainEqual({ serverName: 'hq-browser' });
    expect(impostazioni('dario').disabledMcpjsonServers).toBeUndefined();
    expect(impostazioni('teo').disabledMcpjsonServers).toEqual(['hq-browser']);
    expect(impostazioni('teo').allowedMcpServers).toContainEqual({ serverName: 'meta-ads' });
    expect(impostazioni('teo').allowedMcpServers).not.toContainEqual({ serverName: 'hq-browser' });
    expect(impostazioni('teo').allowedMcpServers).not.toContainEqual({ serverName: 'ghl' });
  });

  it('nella light scaricata con git le sessioni lavorano nella cartella vera, non in una copia', () => {
    expect(JSON.parse(generati.get('.claude/settings.json') ?? '{}').worktree).toEqual({
      bgIsolation: 'none',
    });
  });

  it('salta quelle già aperte in quella cartella (non quelle di altre cartelle)', async () => {
    const { f, avvia, avvii } = finto({
      aperte: [
        { kind: 'background', cwd: LIGHT, name: 'Zeno', id: 'aaaaaaaa', state: 'blocked' },
        { kind: 'background', cwd: join(LIGHT, '..'), name: 'Teo', id: 'bbbbbbbb', state: 'blocked' },
        { kind: 'interactive', cwd: LIGHT, name: 'Kai' },
      ],
    });
    const esito = await avvia();
    expect(esito.saltate.map((m: { eroe: string }) => m.eroe)).toEqual(['Zeno']);
    expect(avvii()).toHaveLength(18);
    expect(f.segnate).not.toContain('aaaaaaaa');
    expect(f.righe.join('\n')).toContain('1 erano già aperte');
    expect(f.chiamate[0]?.args).toEqual(['agents', '--json', '--all']);
  });

  it('chi ha già risposto (`done`) è aperto: non nasce un secondo Kai', async () => {
    const { avvia, avvii } = finto({
      aperte: [
        {
          kind: 'background',
          cwd: LIGHT,
          name: 'Kai',
          id: 'aaaaaaaa',
          state: 'done',
          pid: 1,
          status: 'idle',
        },
        // il processo l'ha spento Claude Code per risparmiare memoria: riparte quando gli si scrive
        { kind: 'background', cwd: LIGHT, name: 'Teo', id: 'bbbbbbbb', state: 'done' },
        { kind: 'background', cwd: LIGHT, name: 'Rino', id: 'cccccccc', state: 'working', status: 'busy' },
      ],
    });
    const esito = await avvia();
    expect(esito.saltate.map((m: { tipo: string }) => m.tipo)).toEqual(
      expect.arrayContaining(['kai', 'teo']),
    );
    expect(avvii().map((c) => c.args[2])).not.toContain('Kai');
    expect(avvii().map((c) => c.args[2])).not.toContain('Teo');
  });

  it('dopo aver spento il computer riprende le sessioni ferme con la loro conversazione, senza doppioni', async () => {
    const { f, avvia, avvii } = finto({
      aperte: [
        { kind: 'background', cwd: LIGHT, name: 'Zeno', id: 'aaaaaaaa', state: 'failed' },
        { kind: 'background', cwd: LIGHT, name: 'Kai', id: 'bbbbbbbb', state: 'stopped', startedAt: 1 },
        // la più recente vince
        { kind: 'background', cwd: LIGHT, name: 'Kai', id: 'cccccccc', state: 'stopped', startedAt: 2 },
      ],
      registrate: new Map([
        ['aaaaaaaa', 'zeno'],
        ['bbbbbbbb', 'kai'],
        ['cccccccc', 'kai'],
      ]),
    });
    const esito = await avvia();
    const riprese = f.chiamate.filter((c) => c.args[0] === 'respawn').map((c) => c.args[1]);
    expect(riprese).toEqual(['aaaaaaaa', 'cccccccc']);
    expect(avvii()).toHaveLength(17);
    expect(esito.aperte).toHaveLength(19);
    // le abbiamo rimesse in piedi noi: alla chiusura da HQ Lab si fermano
    expect(f.segnate).toEqual(expect.arrayContaining(['aaaaaaaa', 'cccccccc']));
  });

  it('una sessione ferma aperta a mano resta alla persona: con HQ Lab ne nasce una nuova', async () => {
    const aMano = { kind: 'background', cwd: LIGHT, name: 'Kai', id: 'dddddddd', state: 'stopped' };
    const conHq = finto({ aperte: [aMano] });
    expect((await conHq.avvia()).aperte).toHaveLength(19);
    expect(conHq.avvii().map((c) => c.args[2])).toContain('Kai');
    expect(conHq.f.segnate).not.toContain('dddddddd');
    expect(conHq.f.chiamate.some((c) => c.args[1] === 'dddddddd')).toBe(false);
    // senza HQ Lab nessuno la toglie dall'elenco: si riprende con la sua conversazione
    const daSola = finto({ aperte: [aMano], acceso: () => false });
    await daSola.avvia();
    expect(daSola.f.chiamate.some((c) => c.args[0] === 'respawn' && c.args[1] === 'dddddddd')).toBe(true);
  });

  it('se una sessione ferma non si riprende, ne apre una nuova', async () => {
    const { avvia, avvii } = finto({
      aperte: [{ kind: 'background', cwd: LIGHT, name: 'Zeno', id: 'aaaaaaaa', state: 'stopped' }],
      registrate: new Map([['aaaaaaaa', 'zeno']]),
      rifiuta: (a) => a[0] === 'respawn',
    });
    expect((await avvia()).aperte).toHaveLength(19);
    expect(avvii()[0]?.args[2]).toBe('Zeno');
  });

  it('riconosce anche una sessione a cui la persona ha cambiato nome', async () => {
    const { avvia, avvii } = finto({
      aperte: [{ kind: 'background', cwd: LIGHT, name: 'campagna estate', id: 'aaaaaaaa', state: 'done' }],
      registrate: new Map([['aaaaaaaa', 'kai']]),
    });
    await avvia();
    expect(avvii().map((c) => c.args[2])).not.toContain('Kai');
  });

  it('legge l’elenco anche con avvisi intorno e con le versioni senza --all; se non lo legge non apre doppioni', async () => {
    const riga = { kind: 'background', cwd: LIGHT, name: 'Zeno', id: 'aaaaaaaa', state: 'done' };
    expect(script.leggiElenco(`[avviso] aggiornamento pronto\n${JSON.stringify([riga], null, 2)}\n`)).toEqual(
      [riga],
    );
    expect(script.leggiElenco('niente')).toBeNull();

    const vecchia = finto({
      agents: (a) =>
        a.includes('--all')
          ? { ok: false, testo: "error: unknown option '--all'" }
          : { ok: true, testo: JSON.stringify([riga]) },
    });
    expect((await vecchia.avvia()).saltate).toHaveLength(1);

    const rotta = finto({ agents: () => ({ ok: false, testo: 'errore' }) });
    const esito = await rotta.avvia();
    expect(esito.motivo).toBe('elenco');
    expect(rotta.avvii()).toEqual([]);
    expect(rotta.f.righe.at(-1)).toContain('sarebbero doppie');
  });

  it('un agente senza la sua definizione non conta come aperto', async () => {
    const { f, avvia } = finto({
      avviata: (eroe, id) =>
        eroe === 'Teo'
          ? `warning: no agent named 'teo' — starting with the default template\nbackgrounded · ${id} · Teo`
          : `backgrounded · ${id} · ${eroe}`,
    });
    const esito = await avvia();
    expect(esito.nonAperte.map((m: { tipo: string }) => m.tipo)).toEqual(['teo']);
    expect(f.chiamate.filter((c) => c.args[0] === 'rm')).toHaveLength(1);
  });

  it('una sessione morta appena partita non risulta aperta', async () => {
    const { f, avvia } = finto({ statoNuove: (eroe) => (eroe === 'Kai' ? 'failed' : 'blocked') });
    const esito = await avvia();
    expect(esito.nonAperte.map((m: { tipo: string }) => m.tipo)).toEqual(['kai']);
    expect(esito.aperte).toHaveLength(18);
    expect(f.riferite[0]).toMatchObject({ nonAperte: ['kai'] });
  });

  it('si ferma prima di scendere sotto 2 GB liberi e dice come aprire le altre', async () => {
    // la memoria letta non scende (i processi appena partiti non l'hanno ancora presa): vale la stima
    const { f, avvia, avvii } = finto({ memoria: () => 3 * GB });
    const esito = await avvia();
    const aperti = avvii().length;
    expect(aperti).toBeGreaterThan(0);
    expect(aperti).toBeLessThanOrEqual(3);
    expect(esito.motivo).toBe('memoria');
    expect(esito.nonAperte).toHaveLength(19 - aperti);
    expect(f.righe.at(-1)).toContain(`Ho aperto ${aperti} agenti su 19`);
    expect(f.righe.at(-1)).toContain('node avvia-squadra.mjs');
    expect(f.righe.join('\n')).toContain('Non aperti: ');
    expect(f.riferite[0]?.nonAperte).toHaveLength(19 - aperti);
  });

  it('se le sessioni pesano più del previsto se ne accorge e si ferma prima', async () => {
    // 6 GB liberi e 1,2 GB a sessione: con la stima di 300 MB ne aprirebbe 13 e il computer resterebbe senza memoria
    let aperti = 0;
    const { f, avvia, avvii } = finto({
      memoria: () => 6 * GB - aperti * 1.2 * GB,
      avviata: (eroe, id) => {
        aperti++;
        return `backgrounded · ${id} · ${eroe}`;
      },
    });
    await avvia();
    expect(avvii()).toHaveLength(3);
    expect(f.riferite[0]?.testo).toContain('la memoria libera del computer non basta');
  });

  it('da HQ Lab il consiglio è un bottone, non un comando', async () => {
    const { f, avvia } = finto({ memoria: () => 3 * GB, opzioni: { daHq: true } });
    await avvia();
    expect(f.riferite[0]?.testo).toContain('«Riapri la finestra»');
    expect(f.riferite[0]?.testo).not.toContain('node ');
    expect(String(f.riferite[0]?.testo).length).toBeLessThanOrEqual(400);
    const nessuno = finto({ memoria: () => 2 * GB, opzioni: { daHq: true } });
    expect((await nessuno.avvia()).aperte).toEqual([]);
    expect(nessuno.f.riferite[0]?.testo).toContain('Non ho aperto nessun agente');
  });

  it('--solo: un nome sbagliato non apre niente e dice i nomi giusti', async () => {
    const { f, avvia, avvii } = finto({ opzioni: { solo: ['nessuno'] } });
    await avvia();
    expect(avvii()).toEqual([]);
    expect(f.righe.at(-1)).toContain('zeno');
    const kai = finto({ opzioni: script.leggiArgomenti(['--solo=Kai']) });
    expect((await kai.avvia()).aperte).toHaveLength(1);
    expect(kai.f.righe.at(-1)).toBe('Agente aperto: Kai.');
  });

  it('senza il consenso alla modalità senza autorizzazioni ripiega da solo su acceptEdits', async () => {
    const { avvia, avvii, modo } = finto({ rifiuta: (a) => a.includes('bypassPermissions') });
    const esito = await avvia();
    expect(esito.modo).toBe('acceptEdits');
    expect(avvii().filter((c) => modo(c.args) === 'bypassPermissions')).toHaveLength(1);
    expect(avvii().every((c) => !c.visibile)).toBe(true);
    expect(esito.aperte).toHaveLength(19);
  });

  it('la domanda sulla fiducia compare nella finestra una volta, e la risposta la dà la persona', async () => {
    let fidata = false;
    const { avvia, avvii, modo } = finto({
      rifiuta: (args, visibile) => {
        if (visibile) fidata = true;
        return !fidata || args.includes('bypassPermissions');
      },
    });
    const esito = await avvia();
    const visibili = avvii().filter((c) => c.visibile);
    expect(visibili).toHaveLength(1);
    // nella finestra non si propone mai l'avviso sui permessi
    expect(modo(visibili[0]?.args ?? [])).toBe('acceptEdits');
    expect(esito.aperte).toHaveLength(19);
  });

  it('se manca solo la fiducia nella cartella, anche il primo agente parte nel modo già accettato', async () => {
    let fidata = false;
    const { avvia, avvii, modo } = finto({
      rifiuta: (_args, visibile) => {
        if (visibile) fidata = true;
        return fidata
          ? false
          : 'Workspace not trusted. Run `claude` in … once and accept the trust prompt, then retry.';
      },
    });
    const esito = await avvia();
    expect(esito.aperte).toHaveLength(19);
    expect(modo(avvii().find((c) => c.visibile)?.args ?? [])).toBe('bypassPermissions');
    // l'id di quella aperta con la domanda si ritrova dall'elenco
    expect(esito.nuove[0]).toMatchObject({ tipo: 'zeno', id: '00000001' });
  });

  it('se non si apre nemmeno la prima, non insiste', async () => {
    const { avvia, avvii } = finto({ rifiuta: () => true });
    const esito = await avvia();
    expect(esito.aperte).toEqual([]);
    expect(esito.nonAperte).toHaveLength(19);
    expect(avvii().every((c) => c.args[2] === 'Zeno')).toBe(true);
  });

  it('se HQ Lab chiude mentre apre, ferma solo le sessioni appena aperte', async () => {
    let n = 0;
    const { f, avvia } = finto({ opzioni: { daHq: true }, acceso: () => n++ < 3 });
    const esito = await avvia();
    expect(esito.motivo).toBe('chiusa');
    expect(f.chiamate.filter((c) => c.args[0] === 'stop').map((c) => c.args[1])).toEqual(f.segnate);
    expect(f.tolte).toEqual(f.segnate);
  });

  it('due finestre insieme: la seconda aspetta, e un blocco rimasto da una finestra chiusa non ferma nessuno', () => {
    const file = join(temp(), 'x.blocco');
    const vivo = () => true;
    expect(script.prendiBlocco(file, { pid: 11, vivo })).toBe(true);
    expect(script.prendiBlocco(file, { pid: 22, vivo })).toBe(false);
    expect(script.prendiBlocco(file, { pid: 22, vivo: () => false })).toBe(true);
    expect(script.prendiBlocco(file, { pid: 33, vivo, adesso: () => Date.now() + 3_600_000 })).toBe(true);
    // file appena creato dall'altra finestra, ancora vuoto
    writeFileSync(file, '');
    expect(script.prendiBlocco(file, { pid: 44, vivo })).toBe(false);
    expect(script.fileBlocco(join(LIGHT, 'a'))).not.toBe(script.fileBlocco(join(LIGHT, 'b')));
  });

  it('il pannello: una sessione nata scrivendo lì ha le regole del coordinatore e non i programmi della persona', () => {
    expect(script.argomentiPannello('C', 'zeno', 'acceptEdits')).toEqual([
      'agents',
      '--cwd',
      'C',
      '--agent',
      'zeno',
      '--settings',
      '.claude/sessioni/zeno.json',
      '--permission-mode',
      'acceptEdits',
    ]);
    expect(script.argomentiPannello('C', 'zeno')).not.toContain('--permission-mode');
  });

  it('non accetta niente al posto della persona e non scrive nelle impostazioni di Claude Code', () => {
    const testo = generati.get('avvia-squadra.mjs') ?? '';
    expect(testo).not.toContain('.claude.json');
    expect(testo).not.toContain('dangerously');
    expect(testo).not.toContain("'.claude', 'settings.json'");
  });

  it.runIf(process.platform === 'win32')('lo shim .cmd di npm, anche in un percorso con spazi', () => {
    const dir = join(temp(), 'con spazi');
    mkdirSync(dir);
    writeFileSync(join(dir, 'claude.cmd'), '@echo off\r\necho %~1 %~2\r\n');
    const r = script.eseguiClaude(join(dir, 'claude.cmd'), ['agents', '--json'], {
      cwd: dir,
      env: process.env,
      visibile: false,
    });
    expect(r).toMatchObject({ ok: true });
    expect(r.testo.trim()).toBe('agents --json');
  });

  it('ambiente: da un terminale normale le scelte della persona restano', () => {
    const env = { PATH: 'x', CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_MODEL: 'm' };
    expect(script.pulisciAmbiente(env, false)).toEqual(env);
    expect(script.pulisciAmbiente(env, true)).toEqual({ PATH: 'x' });
  });

  it('ambiente: via le variabili della sessione che lancia; da HQ Lab anche le chiavi API', () => {
    const env = {
      PATH: 'x',
      CLAUDECODE: '1',
      CLAUDE_CODE_SESSION_ID: 's',
      CLAUDE_CONFIG_DIR: 'c',
      ANTHROPIC_API_KEY: 'k',
    };
    expect(script.pulisciAmbiente(env, false)).toEqual({
      PATH: 'x',
      CLAUDE_CONFIG_DIR: 'c',
      ANTHROPIC_API_KEY: 'k',
    });
    expect(script.pulisciAmbiente(env, true)).toEqual({ PATH: 'x', CLAUDE_CONFIG_DIR: 'c' });
  });
});

describe('ponte.mjs', () => {
  const evento = (nome: string, extra: Record<string, unknown> = {}) => ({
    session_id: '1234abcd-0000-4000-8000-000000000001',
    hook_event_name: nome,
    agent_type: 'kai',
    ...extra,
  });
  const acceso = () => {
    const base = temp();
    const cartella = temp();
    mkdirSync(join(base, 'agenzia-1'));
    writeFileSync(
      join(base, 'agenzia-1', 'ponte.json'),
      JSON.stringify({ sessionId: '00000000-0000-4000-8000-00000000000a', folder: cartella }),
    );
    const eventi = join(base, 'agenzia-1', 'eventi', '00000000-0000-4000-8000-00000000000a');
    const leggi = () =>
      existsSync(eventi)
        ? readdirSync(eventi)
            .sort()
            .map((f) => JSON.parse(readFileSync(join(eventi, f), 'utf8')))
        : [];
    return { env: { HQ_CLAUDE_CODE_DIR: base, CLAUDE_PROJECT_DIR: cartella }, leggi, base };
  };

  it('spento (chi usa la light da sola) non scrive nulla', () => {
    const base = temp();
    expect(
      ponte.inoltra(evento('UserPromptSubmit', { prompt: 'ciao' }), {
        HQ_CLAUDE_CODE_DIR: base,
        CLAUDE_PROJECT_DIR: temp(),
      }),
    ).toBeNull();
    expect(readdirSync(base)).toEqual([]);
  });

  it('acceso per un’altra cartella non scrive nulla', () => {
    const { env, leggi } = acceso();
    ponte.inoltra(evento('UserPromptSubmit', { prompt: 'ciao' }), { ...env, CLAUDE_PROJECT_DIR: temp() });
    expect(leggi()).toEqual([]);
  });

  it('un file per evento, senza file a metà e senza mai gli input degli strumenti', () => {
    const { env, leggi, base } = acceso();
    ponte.inoltra(evento('SessionStart', { source: 'startup' }), env);
    ponte.inoltra(evento('UserPromptSubmit', { prompt: 'prepara gli annunci' }), env);
    ponte.inoltra(evento('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'segreto.txt' } }), env);
    ponte.inoltra(evento('Stop', { last_assistant_message: 'fatto' }), env);
    ponte.inoltra(evento('UserPromptSubmit', { prompt: '<task-notification>x</task-notification>' }), env);
    ponte.inoltra(evento('UserPromptSubmit', { prompt: '<bash-input>dir</bash-input>' }), env);
    ponte.inoltra(evento('Stop', { agent_id: 'sub-1', last_assistant_message: 'del sottoagente' }), env);
    const righe = leggi();
    expect(righe.map((r) => r.evento)).toEqual(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop']);
    expect(righe[1]).toMatchObject({ agente: 'kai', testo: 'prepara gli annunci' });
    expect(JSON.stringify(righe)).not.toContain('segreto.txt');
    const dir = join(base, 'agenzia-1', 'eventi', '00000000-0000-4000-8000-00000000000a');
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('una risposta interrotta o finita in errore si inoltra (solo il tipo, mai il dettaglio)', () => {
    const { env, leggi } = acceso();
    ponte.inoltra(
      evento('StopFailure', {
        error: 'rate_limit',
        error_details: 'dettaglio',
        last_assistant_message: 'API Error',
      }),
      env,
      1,
    );
    ponte.inoltra(evento('Interrupt', { source: 'user', reason: 'stop' }), env, 2);
    ponte.inoltra(evento('StopFailure', { agent_id: 'sub-1', error: 'rate_limit' }), env, 3);
    expect(leggi().map((r) => [r.evento, r.motivo])).toEqual([
      ['StopFailure', 'rate_limit'],
      ['Interrupt', 'stop'],
    ]);
    expect(JSON.stringify(leggi())).not.toContain('dettaglio');
  });

  it('l’ordine è quello degli eventi, non di quando i processi finiscono di scrivere', () => {
    const { env, leggi } = acceso();
    const t = Date.parse('2026-12-22T10:00:00Z');
    ponte.inoltra(evento('Stop', { last_assistant_message: 'dopo' }), env, t + 50);
    ponte.inoltra(evento('UserPromptSubmit', { prompt: 'prima' }), env, t);
    expect(leggi().map((r) => r.testo)).toEqual(['prima', 'dopo']);
    expect(leggi()[0].at).toBe('2026-12-22T10:00:00.000Z');
  });

  it('con HQ Lab spento a lungo le attività si fermano prima, i messaggi hanno ancora posto', () => {
    const { env, base } = acceso();
    const dir = join(base, 'agenzia-1', 'eventi', '00000000-0000-4000-8000-00000000000a');
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < ponte.MASSIMO_ATTIVITA; i++) writeFileSync(join(dir, `${i}.json`), '');
    expect(ponte.inoltra(evento('PreToolUse', { tool_name: 'Read' }), env)).toBeNull();
    expect(ponte.inoltra(evento('UserPromptSubmit', { prompt: 'ciao' }), env)).not.toBeNull();
    for (let i = ponte.MASSIMO_ATTIVITA; i < ponte.MASSIMO_IN_ATTESA; i++)
      writeFileSync(join(dir, `${i}.json`), '');
    expect(ponte.inoltra(evento('UserPromptSubmit', { prompt: 'ciao' }), env)).toBeNull();
  });

  it('lo script annota solo identificativi validi, con il loro agente, e solo per la sessione di HQ Lab di partenza', () => {
    const { env, base } = acceso();
    const prima = process.env.HQ_CLAUDE_CODE_DIR;
    process.env.HQ_CLAUDE_CODE_DIR = base;
    try {
      const p = script.ponteDellaCartella(env.CLAUDE_PROJECT_DIR);
      p.segna('c971e91d', 'kai');
      p.segna('../../fuori', 'kai');
      expect(p.registrate()).toEqual(new Map([['c971e91d', 'kai']]));
      expect(readdirSync(join(base, 'agenzia-1', 'avviate'))).toEqual(['c971e91d']);
      // la persona ha chiuso e riaperto: questa finestra è di prima, si ferma
      writeFileSync(
        join(base, 'agenzia-1', 'ponte.json'),
        JSON.stringify({ sessionId: '00000000-0000-4000-8000-00000000000b', folder: env.CLAUDE_PROJECT_DIR }),
      );
      expect(p.acceso()).toBe(false);
      p.togli('c971e91d');
      expect(readdirSync(join(base, 'agenzia-1', 'avviate'))).toEqual([]);
    } finally {
      if (prima === undefined) delete process.env.HQ_CLAUDE_CODE_DIR;
      else process.env.HQ_CLAUDE_CODE_DIR = prima;
    }
  });

  it('settings.json: asincrono sugli otto eventi, senza bloccare, accanto alla guardia', () => {
    const settings = JSON.parse(generati.get('.claude/settings.json') ?? '{}');
    for (const e of [
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'Notification',
      'Stop',
      'StopFailure',
      'Interrupt',
      'SessionEnd',
    ]) {
      const hooks = settings.hooks[e].flatMap((g: { hooks: unknown[] }) => g.hooks);
      const mio = hooks.find((h: { args: string[] }) => h.args[0]?.endsWith('/ponte.mjs'));
      expect(mio, e).toMatchObject({ async: true });
      expect(mio.onFailure).toBeUndefined();
    }
    expect(settings.hooks.PreToolUse[0].hooks[0].onFailure).toBe('block');
  });
});

describe('hq-light: sessioni separate', () => {
  it('CLAUDE.md spiega i due modi: l’agente da solo non crea la squadra, Zeno coordina', () => {
    const sezione =
      (generati.get('CLAUDE.md') ?? '').split('## Sessioni separate')[1]?.split('\n## ')[0] ?? '';
    expect(sezione).toContain('Non creare la squadra');
    expect(sezione).toContain('chat-squadra.md');
    expect(sezione).toContain('**Se sei Zeno**');
    // il modo a squadra resta
    expect(generati.get('CLAUDE.md')).toContain('Crea sempre la squadra completa');
  });

  it('LEGGIMI e AVVIO spiegano i due modi', () => {
    for (const f of ['LEGGIMI.md', 'AVVIO.md']) {
      const testo = readFileSync(join(LIGHT, f), 'utf8');
      expect(testo, f).toContain('node avvia-squadra.mjs');
      expect(testo, f).toContain('Passa a Claude Code');
    }
  });

  it('approva solo il Capo da Zeno: la sessione aperta dallo script sì, ogni altro agente no', () => {
    // la guardia vera, come processo, con le variabili che le dà il file di impostazioni della sessione
    const scrivi = (tipo: string | null, sessione: string | null, extra: Record<string, unknown> = {}) => {
      const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PROJECT_DIR: LIGHT };
      delete env.HQ_LIGHT_SESSIONE;
      const r = spawnSync(process.execPath, [join(LIGHT, '.claude', 'hooks', 'guardia.mjs')], {
        input: JSON.stringify({
          hook_event_name: 'PreToolUse',
          tool_name: 'Write',
          tool_input: {
            file_path: join(LIGHT, 'bozze', 'x.md'),
            content: '---\nstato: approvata\napprovata_da: Capo\n---\n',
          },
          cwd: LIGHT,
          ...(tipo ? { agent_type: tipo } : {}),
          ...extra,
        }),
        env: { ...env, ...(sessione ? impostazioni(sessione).env : {}) },
        encoding: 'utf8',
      });
      return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null;
    };
    // a squadra: la Regia non ha un tipo
    expect(scrivi(null, null)).toBeNull();
    expect(scrivi('zeno', 'zeno')).toBeNull();
    expect(scrivi('zeno', 'zeno', { agent_id: 'sub-1' })).toBe('deny');
    // a squadra, con i compagni in riquadri separati, Zeno non ha `agent_id`: senza il segno resta un compagno
    expect(scrivi('zeno', null)).toBe('deny');
    expect(scrivi('kai', 'kai')).toBe('deny');
    expect(script.SQUADRA.filter((m: { tipo: string }) => impostazioni(m.tipo).env)).toEqual([
      expect.objectContaining({ tipo: 'zeno' }),
    ]);
  });
});
