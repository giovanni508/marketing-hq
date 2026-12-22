import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { datoLocale, generaHqLight } from '../../../scripts/hq-light/genera.ts';
import { applyEntry, emptyState, nextAgents, SLUG_BY_TYPE } from '../src/claude-code/events.ts';
import { claudeCodeBaseDir } from '../src/claude-code/files.ts';
import { claudeCodeFolder, isLocalData, prepareClaudeCodeFolder } from '../src/claude-code/folder.ts';
import {
  cleanWindowEnv,
  openClaudeCodeWindow,
  stopClaudeSession,
  windowArgs,
  windowScript,
} from '../src/claude-code/launcher.ts';
import { HIDDEN, obscureSecrets } from '../src/claude-code/redact.ts';

/** «Passa a Claude Code» sul computer (decisioni 515-519): le parti senza database. Nessun programma si apre davvero. */
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const dirs: string[] = [];
const temp = () => {
  const d = mkdtempSync(join(tmpdir(), 'hq-cc-'));
  dirs.push(d);
  return d;
};
const put = (root: string, path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('segreti', () => {
  // le prove si compongono al momento: nel repository non c'è niente che sembri una chiave vera
  const x = (n: number) => 'Ab9'.repeat(20).slice(0, n);
  it.each([
    ['chiave sk-', `usa sk-${'ant-'}${x(40)} per favore`],
    ['GitHub', `il token è ghp_${x(36)}`],
    ['Google client secret', `GOCSPX-${x(24)}`],
    ['Google API', `AIza${x(35)}`],
    ['JWT', `eyJ${x(20)}.eyJ${x(30)}.${x(20)}`],
    ['Bearer', `Authorization: Bearer ${x(30)}`],
    ['password in chiave=valore', `password=${x(12)}`],
    ['password a parole', `la password è ${x(10)}`],
    ['JSON', `{"client_secret": "${x(16)}"}`],
    ['variabile', `SUPABASE_SERVICE_ROLE_KEY=ignota API_TOKEN=${x(20)}`],
    ['indirizzo con password', `postgres://utente:${x(12)}@db.cliente.example:5432/x`],
    ['query', `https://api.cliente.example/v1?access_token=${x(30)}`],
    ['Meta', `EAA${x(40)}`],
    ['chiave privata', `-----BEGIN ${'PRIVATE'} KEY-----\n${x(40)}\n-----END ${'PRIVATE'} KEY-----`],
  ])('oscura %s', (_nome, testo) => {
    const out = obscureSecrets(testo);
    expect(out).toContain(HIDDEN);
    for (const pezzo of [x(10), x(12), x(16)]) expect(out).not.toContain(pezzo);
  });

  it('lascia stare il testo normale', () => {
    for (const t of [
      'Prepara tre annunci per la palestra: budget 300 euro, durata 2 settimane.',
      'Il file è in clienti/pizzeria-ancora/scheda.md, account act_123456.',
      'La password la scrivo io nella finestra.',
      'Token usati: pochi. https://sito.example/pagina?pagina=2',
    ])
      expect(obscureSecrets(t)).toBe(t);
  });
});

describe('eventi', () => {
  const at = '2026-12-22T10:00:00.000Z';
  const base = { v: 1 as const, at, claude: 'c-1', agente: 'kai' };
  it('ogni eroe ha il suo slug della web', () => {
    expect(SLUG_BY_TYPE.size).toBe(19);
    expect(SLUG_BY_TYPE.get('zeno')).toBe('nick-fury');
  });

  it('testo, attività senza input né ripetizioni, stati', () => {
    const s = emptyState(0);
    const kai = SLUG_BY_TYPE.get('kai') as string;
    expect(applyEntry(s, { ...base, evento: 'UserPromptSubmit', testo: 'vai' }, 'a')).toMatchObject({
      kind: 'persona',
      agentSlug: kai,
    });
    expect(s.changes[kai]).toBe('al_lavoro');
    const read = { ...base, evento: 'PreToolUse', strumento: 'Read' };
    expect(applyEntry(s, read, 'b')?.text).toBe('Sta leggendo un file');
    expect(applyEntry(s, read, 'c')).toBeNull();
    s.pending.b = 1;
    expect(applyEntry(s, read, 'b')).not.toBeNull();
    expect(
      applyEntry(s, { ...base, evento: 'PreToolUse', strumento: 'mcp__claude_ai_Gmail__search' }, 'd')?.text,
    ).toBe('Sta usando il connettore Gmail');
    applyEntry(s, { ...base, evento: 'Notification', tipo: 'permission_prompt' }, 'e');
    expect(s.changes[kai]).toBe('aspetta_te');
    // senza `agente` (un sottoagente) vale quello della sessione
    expect(applyEntry(s, { ...base, agente: null, evento: 'Stop', testo: 'ecco' }, 'f')?.agentSlug).toBe(kai);
    expect(s.changes[kai]).toBe('pronto');
    expect(applyEntry(s, { ...base, evento: 'SessionEnd', motivo: 'clear' }, 'g')).toBeNull();
    applyEntry(s, { ...base, evento: 'SessionEnd', motivo: 'other' }, 'h');
    expect(s.changes[kai]).toBe('chiuso');
  });

  it('il riassunto dello script segna le aperte e le non aperte', () => {
    const s = emptyState(0);
    applyEntry(
      s,
      { v: 1, at, evento: 'Squadra', aperte: ['zeno'], nonAperte: ['kai'], testo: '1 su 2' },
      'a',
    );
    expect(
      nextAgents(
        [
          { slug: 'nick-fury', state: 'da_aprire' },
          { slug: SLUG_BY_TYPE.get('kai') as string, state: 'da_aprire' },
        ],
        s,
      ).map((a) => a.state),
    ).toEqual(['pronto', 'non_aperto']);
  });

  it('un testo lungo si accorcia dopo aver oscurato', () => {
    const e = applyEntry(emptyState(0), { ...base, evento: 'Stop', testo: 'x'.repeat(20_000) }, 'a');
    expect(e?.text).toHaveLength(8000);
  });
});

describe('cartella', () => {
  it('HQ-Lab-Claude/<agenzia> nella cartella della persona, sempre senza spazi', () => {
    expect(claudeCodeFolder('sales-process', { home: '/casa/mario', env: {} })).toBe(
      join('/casa/mario', 'HQ-Lab-Claude', 'sales-process'),
    );
    const conSpazi = claudeCodeFolder('focusin', {
      home: 'C:\\Users\\Mario Rossi',
      env: { SystemDrive: 'C:', USERNAME: 'Mario Rossi' },
    });
    expect(conSpazi).not.toMatch(/\s/);
    expect(() => claudeCodeFolder('../x', { home: '/c', env: {} })).toThrow();
  });

  it('aggiorna i file generati e non tocca né copia i dati della persona', () => {
    const modello = temp();
    const cartella = temp();
    put(modello, 'CLAUDE.md', 'nuovo');
    put(modello, 'avvia-squadra.mjs', 'x');
    put(modello, 'chat-squadra.modello.md', '# chat');
    put(modello, 'bozze/_modello.md', 'modello');
    put(modello, 'bozze/bozza-di-chi-ha-il-repo.md', 'non va copiata');
    put(modello, 'clienti/vero/scheda.md', 'non va copiata');
    put(cartella, 'CLAUDE.md', 'vecchio');
    put(cartella, 'clienti/mio/scheda.md', 'mia');
    put(cartella, 'registro/2026-12-22.md', 'mio');
    put(cartella, 'bozze/mia.md', 'mia');
    put(cartella, 'chat-squadra.md', 'mia chat');
    prepareClaudeCodeFolder(modello, cartella);
    const leggi = (p: string) => readFileSync(join(cartella, p), 'utf8');
    expect(leggi('CLAUDE.md')).toBe('nuovo');
    expect(leggi('bozze/_modello.md')).toBe('modello');
    for (const p of ['clienti/mio/scheda.md', 'bozze/mia.md']) expect(leggi(p)).toBe('mia');
    expect(leggi('chat-squadra.md')).toBe('mia chat');
    expect(existsSync(join(cartella, 'bozze/bozza-di-chi-ha-il-repo.md'))).toBe(false);
    expect(existsSync(join(cartella, 'clienti/vero'))).toBe(false);
    expect(prepareClaudeCodeFolder(modello, cartella)).toBe(0);
  });

  it('senza il modello l’errore è chiaro', () => {
    expect(() => prepareClaudeCodeFolder(temp(), temp())).toThrow(/versione light non c’è/);
  });

  it('dato locale: la stessa regola del generatore della light', () => {
    const percorsi = [
      ...generaHqLight(ROOT).keys(),
      'chat-squadra.md',
      '.claude/settings.local.json',
      '.browser/profilo/x',
      'clienti/a/scheda.md',
      'bozze/a.md',
      'registro/2026.md',
      'memoria/settori/x.md',
    ];
    for (const p of percorsi) expect(isLocalData(p), p).toBe(datoLocale(p));
  });
});

describe('finestra', () => {
  const env = {
    PATH: 'C:\\bin',
    SystemRoot: 'C:\\Windows',
    ComSpec: 'C:\\Windows\\System32\\cmd.exe',
    ANTHROPIC_API_KEY: 'x',
    ANTHROPIC_AUTH_TOKEN: 'x',
    HQ_GOOGLE_OAUTH_CLIENT_SECRET: 'x',
    NEXT_PUBLIC_SUPABASE_URL: 'x',
    CLAUDECODE: '1',
    ELECTRON_RUN_AS_NODE: '1',
  };

  it('riceve solo le variabili di Windows', () => {
    expect(Object.keys(cleanWindowEnv(env)).sort()).toEqual(['ComSpec', 'PATH', 'SystemRoot']);
  });

  it('Windows Terminal se c’è, altrimenti la console; sempre tramite start, senza percorsi', () => {
    expect(windowArgs(true)).toEqual([
      '/d',
      '/c',
      'start',
      'HQ Lab',
      'wt.exe',
      '-w',
      'new',
      '-d',
      '.',
      'cmd.exe',
      '/k',
      '.\\avvia.cmd',
    ]);
    expect(windowArgs(false)).toEqual(['/d', '/c', 'start', 'HQ Lab', 'cmd.exe', '/k', '.\\avvia.cmd']);
  });

  it('apre in modo staccato, con la cartella come cartella di lavoro e avvia.cmd senza chiavi', async () => {
    const folder = temp();
    const calls: Array<{ file: string; args: string[]; o: Record<string, unknown> }> = [];
    let unref = false;
    const spawnFn = ((file: string, args: string[], o: Record<string, unknown>) => {
      calls.push({ file, args, o });
      const child = Object.assign(new EventEmitter(), { unref: () => (unref = true) });
      queueMicrotask(() => child.emit('spawn'));
      return child;
    }) as never;
    await openClaudeCodeWindow({
      folder,
      env,
      node: 'C:\\Program Files\\node.exe',
      hasTerminal: false,
      spawnFn,
    });
    expect(calls[0]?.file).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(calls[0]?.o).toMatchObject({ cwd: folder, detached: true, stdio: 'ignore' });
    expect(calls[0]?.o.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(unref).toBe(true);
    const cmd = readFileSync(join(folder, 'avvia.cmd'), 'utf8');
    expect(cmd).toContain("in ('set ANTHROPIC_ 2^>nul') do set");
    expect(cmd).toContain('"C:\\Program Files\\node.exe" avvia-squadra.mjs --da-hq');
    expect(windowScript({ node: 'n', claudeBin: 'claude' })).not.toContain('HQ_CLAUDE_BIN');
  });

  it('claude stop: solo un identificativo di Claude Code, senza shell', async () => {
    const calls: Array<[string, string[]]> = [];
    const execFn = ((file: string, args: string[], _o: unknown, done: (e: Error | null) => void) => {
      calls.push([file, args]);
      done(null);
    }) as never;
    await stopClaudeSession('c971e91d', { claudeBin: 'C:\\x\\claude.exe', env, execFn });
    expect(calls).toEqual([['C:\\x\\claude.exe', ['stop', 'c971e91d']]]);
    await expect(stopClaudeSession('--all', { execFn })).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('il ponte e il servizio usano la stessa cartella', async () => {
    const ponte = await import(pathToFileURL(join(ROOT, 'hq-light/.claude/hooks/ponte.mjs')).href);
    for (const e of [{ LOCALAPPDATA: 'C:\\L' }, {}, { HQ_CLAUDE_CODE_DIR: '/x' }])
      expect(ponte.cartellaPonte(e)).toBe(claudeCodeBaseDir(e));
  });
});
