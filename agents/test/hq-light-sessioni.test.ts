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

// biome-ignore lint/suspicious/noExplicitAny: i file generati sono JavaScript senza tipi
let script: any;
// biome-ignore lint/suspicious/noExplicitAny: come sopra
let ponte: any;
// biome-ignore lint/suspicious/noExplicitAny: come sopra
let guardia: any;
const temporanee: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hq-sessioni-'));
  temporanee.push(d);
  return d;
};

beforeAll(async () => {
  script = await carica('avvia-squadra.mjs');
  ponte = await carica('.claude/hooks/ponte.mjs');
  guardia = await carica('.claude/hooks/guardia.mjs');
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
    rifiuta?: (args: string[], visibile: boolean) => boolean;
    memoria?: () => number;
    acceso?: () => boolean;
    opzioni?: Record<string, unknown>;
  } = {},
) {
  const f: Finto = { chiamate: [], righe: [], segnate: [], tolte: [], riferite: [] };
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
        if (args[0] === 'agents') return { ok: true, testo: JSON.stringify(o.aperte ?? []) };
        if (args[0] === 'stop') return { ok: true, testo: '' };
        if (o.rifiuta?.(args, visibile)) return { ok: false, testo: 'rifiutato' };
        const id = (++n).toString(16).padStart(8, '0');
        return { ok: true, testo: `backgrounded · ${id} · ${args[2]} (idle)` };
      },
      ponte: {
        acceso: o.acceso ?? (() => true),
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

  it('il browser della light parte solo per chi lo usa', async () => {
    const { avvia, avvii } = finto();
    await avvia();
    const conImpostazioni = avvii().filter((c) => c.args.includes('--settings'));
    expect(conImpostazioni.map((c) => c.args[2])).not.toContain('Dario');
    expect(conImpostazioni.map((c) => c.args[2])).toContain('Teo');
    expect(JSON.parse(generati.get('.claude/senza-browser.json') ?? '{}')).toEqual({
      disabledMcpjsonServers: ['hq-browser'],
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
  });

  it('si ferma prima di scendere sotto 2 GB liberi e dice come aprire le altre', async () => {
    const { f, avvia, avvii } = finto({ memoria: () => 3 * GB });
    const esito = await avvia();
    expect(avvii()).toHaveLength(3);
    expect(esito.motivo).toBe('memoria');
    expect(esito.nonAperte).toHaveLength(16);
    expect(f.righe.at(-1)).toContain('Ho aperto 3 sessioni su 19');
    expect(f.righe.at(-1)).toContain('node avvia-squadra.mjs');
    expect(f.riferite[0]?.nonAperte).toHaveLength(16);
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
    ponte.inoltra(evento('Stop', { agent_id: 'sub-1', last_assistant_message: 'del sottoagente' }), env);
    const righe = leggi();
    expect(righe.map((r) => r.evento)).toEqual(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'Stop']);
    expect(righe[1]).toMatchObject({ agente: 'kai', testo: 'prepara gli annunci' });
    expect(JSON.stringify(righe)).not.toContain('segreto.txt');
    const dir = join(base, 'agenzia-1', 'eventi', '00000000-0000-4000-8000-00000000000a');
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('settings.json: asincrono sui sei eventi, senza bloccare, accanto alla guardia', () => {
    const settings = JSON.parse(generati.get('.claude/settings.json') ?? '{}');
    for (const e of [
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'Notification',
      'Stop',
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

  it('approva solo il Capo da Zeno: la sua sessione sì, gli altri agenti e i sottoagenti no', () => {
    const scrivi = (extra: Record<string, unknown>) =>
      guardia.decidi({
        tool_name: 'Write',
        tool_input: {
          file_path: join(LIGHT, 'bozze', 'x.md'),
          content: 'stato: approvata\napprovata_da: Capo\n',
        },
        cwd: LIGHT,
        ...extra,
      });
    expect(scrivi({})).toBeNull();
    expect(scrivi({ agent_type: 'zeno' })).toBeNull();
    expect(scrivi({ agent_type: 'kai' })?.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(scrivi({ agent_type: 'zeno', agent_id: 'sub-1' })?.hookSpecificOutput.permissionDecision).toBe(
      'deny',
    );
  });
});
