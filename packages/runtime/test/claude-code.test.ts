import { EventEmitter } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { datoLocale, generaHqLight } from '../../../scripts/hq-light/genera.ts';
import {
  applyEntry,
  emptyState,
  nextAgents,
  RESTING_MESSAGE,
  SLUG_BY_TYPE,
  statesEntry,
} from '../src/claude-code/events.ts';
import { bridgeFiles, claudeCodeBaseDir, turnOffOthers } from '../src/claude-code/files.ts';
import { claudeCodeFolder, isLocalData, prepareClaudeCodeFolder } from '../src/claude-code/folder.ts';
import {
  cleanWindowEnv,
  listClaudeSessions,
  openClaudeCodeWindow,
  stopClaudeSession,
  windowArgs,
  windowScript,
} from '../src/claude-code/launcher.ts';
import { cleanText, cutText, HIDDEN, obscureSecrets } from '../src/claude-code/redact.ts';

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

  // una password inventata, scritta come la scrivono le persone
  const parola = `Gatto${2026}!`;
  const esa = (n: number) => '3f9a'.repeat(20).slice(0, n);
  it.each([
    ['Authorization con uno schema qualsiasi', `Authorization: Token ${x(20)}`],
    ['cookie, tutti', `Cookie: sid=${x(12)}; altro=${x(14)}`],
    ['password di un servizio', `la password di Instagram è ${parola}`],
    ['password più avanti nella frase', `la password è quella di sempre, cioè ${parola}`],
    ['password sulla riga dopo', `Password:\n${parola}`],
    ['password senza due punti', `pass ${parola}`],
    ['password con una freccia', `password -> ${parola}`],
    ['psw', `utente mario, psw: ${parola}`],
    ['password con virgole', `password=Gatto,${2026};x&Gatto`],
    ['password con gli spazi', `password: Gatto verde ${2026}`],
    ['riga di tabella', `| Password | ${parola} |`],
    ['foglio incollato', `Servizio\tUtente\tPassword\nInstagram\tmario\t${parola}\nMeta\tmario\t${parola}`],
    ['tabella con intestazione', `| Sito | Password |\n|---|---|\n| a.example | ${parola} |`],
    ['variabile con un nome qualsiasi', `STRIPE_KEY=${x(12)}`],
    ['file .env intero', `DB_HOST=Gatto.example\n# commento\n\nDB_USER=Gatto\nALTRO="${parola}"`],
    ['chiave spezzata su due righe', `sk-${'ant-'}${x(30)}\n${x(28)}\n`],
    ['chiave senza nome, esadecimale', `usa questa ${esa(40)}`],
    ['chiave senza nome, mista', `prova con ${x(40)}`],
    ['npm', `npm${'_'}${x(36)}`],
    ['Shopify', `shpat${'_'}${esa(32)}`],
    ['curl -u', `curl -u mario:${parola} https://api.example`],
    ['opzione di un comando', `programma --password ${parola}`],
    ['indirizzo con @ nella password', `postgres://utente:Gatto@${2026}/x@db.example/y`],
    ['webhook di Slack', `https://hooks.slack.com/services/T000/B000/${x(24)}`],
    ['firma di un indirizzo', `https://file.example/a?X-Amz-Signature=${esa(64)}&x=1`],
  ])('oscura %s (come la scrive una persona)', (_nome, testo) => {
    const out = obscureSecrets(testo);
    expect(out).toContain(HIDDEN);
    for (const pezzo of ['Gatto', '2026', x(10), esa(12)]) expect(out).not.toContain(pezzo);
  });

  it('oscura codici usa e getta e carte', () => {
    for (const t of [
      'il codice di verifica è 482913',
      'il codice è 482 913',
      'codice 2FA: 482913',
      'OTP 482913',
      '482913 è il tuo codice di accesso',
      '482913',
      `carta 4111 1111 1111 ${1111}`,
    ])
      expect(obscureSecrets(t), t).not.toMatch(/482|1111/);
  });

  it('un percorso del computer non porta il nome della persona', () => {
    expect(obscureSecrets('C:\\Users\\Mario Rossi\\Documents\\x.txt')).toBe('~\\Documents\\x.txt');
    expect(obscureSecrets('ho letto "C:/Users/mario/hq/a.md"')).toBe('ho letto "~/hq/a.md"');
    expect(obscureSecrets('/home/mario/hq')).toBe('~/hq');
  });

  it('un testo lungo e ripetitivo non ferma il computer', () => {
    // con la versione di prima «token_» ripetuto per 20.000 caratteri teneva fermo il servizio 48 secondi
    for (const pezzo of [
      'token_',
      'a-',
      '-eyJaaaaaaaa',
      'password ',
      '→token',
      'cookie:\t',
      '://',
      'A_',
      '\t|',
    ]) {
      const lungo = pezzo.repeat(Math.ceil(40_000 / pezzo.length));
      const t0 = performance.now();
      obscureSecrets(cleanText(lungo));
      expect(performance.now() - t0, pezzo).toBeLessThan(1500);
    }
  });

  it('via ciò che il database rifiuta o che nasconde una chiave; il taglio non spezza un’emoji', () => {
    expect(cleanText('a\u0000b\r\nc\td')).toBe('ab\nc\td');
    expect(cleanText('mezza \ud83d emoji, intera \u{1f600}')).toBe('mezza \ufffd emoji, intera \u{1f600}');
    const colorata = `sk-${'ant-'}\u001b[31m${x(20)}\u001b[0m\u200b${x(20)}`;
    expect(obscureSecrets(cleanText(colorata))).toBe(HIDDEN);
    expect(cutText('corto', 10)).toBe('corto');
    for (let n = 0; n < 4; n++) {
      const t = cutText('x'.repeat(n) + '\u{1f600}'.repeat(100), 100);
      expect(t.length).toBeLessThanOrEqual(100);
      expect(t).toBe(cleanText(t));
      expect(t).toContain('finestra sul computer');
    }
  });

  it('lascia stare il testo normale', () => {
    for (const t of [
      'Prepara tre annunci per la palestra: budget 300 euro, durata 2 settimane.',
      'Il file è in clienti/pizzeria-ancora/scheda.md, account act_123456.',
      'La password la scrivo io nella finestra.',
      'Token usati: pochi. https://sito.example/pagina?pagina=2',
      'Non scrivere mai la password: la metti tu nel browser.',
      'La password è sbagliata, dimmi come si cambia.',
      'Il token è scaduto: ricollega Meta da Connessioni.',
      'Impostazioni → Password → Modifica, poi API Keys → Crea.',
      'Mai password o codici nel **browser**. Login o 2FA: ti fermi.',
      'Parola chiave: palestra roma centro, volume 1200.',
      'Codice sconto ESTATE2026 fino al 31/08/2026, codice cliente 12345.',
      'Campagna SP_2026-12_LeadGen_Palestra_Roma_Donne25-45_V2 in pausa.',
      'https://drive.google.com/drive/folders/1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P7',
      'https://sito.example:8080/home/pagina?utm_campaign=natale_2026&keyword=palestra',
      'Campagna 120213456789012345, pagina 102345678901234, telefono +39 333 123 4567.',
      'Sessione 550e8400-e29b-41d4-a716-446655440000 alle 10:32:15.',
      '| Campagna | Spesa | Lead |\n|---|---|---|\n| Natale | 300 | 24 |',
      'CPL 12,40 €, CTR 1,8%, ROAS 3.2, spesa 1.234,56 €.',
      '1500',
    ])
      expect(obscureSecrets(t)).toBe(t);
  });
});

describe('eventi', () => {
  const at = '2026-12-22T10:00:00.000Z';
  const base = { v: 1 as const, at, claude: 'c-1', agente: 'kai' };
  const kai = SLUG_BY_TYPE.get('kai') as string;
  it('ogni eroe ha il suo slug della web', () => {
    expect(SLUG_BY_TYPE.size).toBe(19);
    expect(SLUG_BY_TYPE.get('zeno')).toBe('nick-fury');
  });

  it('testo, attività senza input né ripetizioni, stati', () => {
    const s = emptyState(0);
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

  it('vale l’ordine: un agente chiuso dopo il riassunto resta chiuso, uno morto appena aperto non è aperto', () => {
    const s = emptyState(0);
    const zeno = { ...base, claude: 'c-0', agente: 'zeno' };
    const squadra = { v: 1 as const, at, evento: 'Squadra', testo: '1 su 2' };
    // senza rete per un po': tutto arriva nello stesso giro
    applyEntry(s, { ...base, evento: 'SessionStart', origine: 'startup' }, 'a');
    applyEntry(s, { ...zeno, evento: 'SessionStart', origine: 'startup' }, 'b');
    applyEntry(s, { ...squadra, aperte: ['zeno'], nonAperte: ['kai'] }, 'c');
    applyEntry(s, { ...zeno, evento: 'SessionEnd', motivo: 'other' }, 'd');
    const righe = [
      { slug: 'nick-fury', state: 'da_aprire' as const },
      { slug: kai, state: 'da_aprire' as const },
    ];
    expect(nextAgents(righe, s).map((a) => a.state)).toEqual(['chiuso', 'non_aperto']);
    // chi sta già lavorando non torna «pronto» per il riassunto
    applyEntry(s, { ...zeno, evento: 'UserPromptSubmit', testo: 'vai' }, 'e');
    applyEntry(s, { ...squadra, aperte: ['zeno', 'kai'], nonAperte: [] }, 'f');
    expect(nextAgents(righe, s).map((a) => a.state)).toEqual(['al_lavoro', 'pronto']);
    // aperto davvero al secondo tentativo: si annuncia
    applyEntry(s, { ...squadra, aperte: [], nonAperte: ['kai'] }, 'g');
    expect(applyEntry(s, { ...base, evento: 'SessionStart', origine: 'startup' }, 'h')?.text).toBe(
      'Sessione aperta',
    );
  });

  it('un testo lungo si accorcia dopo aver oscurato, e lo dice', () => {
    const e = applyEntry(emptyState(0), { ...base, evento: 'Stop', testo: 'x'.repeat(20_000) }, 'a');
    expect(e?.text).toHaveLength(8000);
    expect(e?.text).toContain('Il resto è nella finestra');
    // la chiave a cavallo del taglio è già nascosta
    const chiave = `sk-${'Ab9'.repeat(12)}`;
    const t = applyEntry(
      emptyState(0),
      { ...base, evento: 'Stop', testo: 'x '.repeat(3985) + chiave + ' y'.repeat(200) },
      'a',
    );
    expect(t?.text).not.toContain('Ab9');
  });

  it('una risposta finita in errore o interrotta non lascia l’agente «al lavoro»', () => {
    const s = emptyState(0);
    applyEntry(s, { ...base, evento: 'UserPromptSubmit', testo: 'vai' }, 'a');
    const errore = applyEntry(s, { ...base, evento: 'StopFailure', motivo: 'rate_limit' }, 'b');
    expect(errore).toMatchObject({ kind: 'stato', agentSlug: kai });
    expect(errore?.text).toContain('limite');
    expect(s.changes[kai]).toBe('aspetta_te');
    expect(applyEntry(s, { ...base, evento: 'StopFailure', motivo: 'mai_visto' }, 'c')?.text).toContain(
      'finestra',
    );
    applyEntry(s, { ...base, evento: 'UserPromptSubmit', testo: 'riprova' }, 'd');
    expect(applyEntry(s, { ...base, evento: 'Interrupt', motivo: 'stop' }, 'e')?.text).toBe(
      'Risposta interrotta.',
    );
    expect(s.changes[kai]).toBe('pronto');
  });

  it('se un evento si perde, un minuto dopo l’agente torna pronto; una domanda ancora aperta resta', () => {
    const s = emptyState(0);
    applyEntry(s, { ...base, evento: 'PreToolUse', strumento: 'Read' }, 'a');
    expect(applyEntry(s, { ...base, evento: 'Notification', tipo: 'idle_prompt' }, 'b')).toBeNull();
    expect(s.changes[kai]).toBe('pronto');
    applyEntry(s, { ...base, evento: 'Notification', tipo: 'elicitation_url_dialog' }, 'c');
    applyEntry(s, { ...base, evento: 'Notification', tipo: 'idle_prompt' }, 'd');
    expect(s.changes[kai]).toBe('aspetta_te');
  });

  it('un evento arrivato fuori ordine non cambia lo stato; con l’orologio corretto indietro si riparte', () => {
    const s = emptyState(0);
    const alle = (ora: string) => ({ ...base, at: `2026-12-22T${ora}Z` });
    applyEntry(s, { ...alle('10:00:05.000'), evento: 'Stop', testo: 'fatto' }, 'a');
    expect(
      applyEntry(s, { ...alle('10:00:04.900'), evento: 'PreToolUse', strumento: 'Read' }, 'b'),
    ).toBeNull();
    expect(s.changes[kai]).toBe('pronto');
    // il testo della persona arriva comunque
    expect(
      applyEntry(s, { ...alle('10:00:04.800'), evento: 'UserPromptSubmit', testo: 'ciao' }, 'c'),
    ).not.toBeNull();
    expect(s.changes[kai]).toBe('pronto');
    applyEntry(s, { ...alle('09:00:00.000'), evento: 'UserPromptSubmit', testo: 'ciao' }, 'd');
    expect(s.changes[kai]).toBe('al_lavoro');
  });

  it('i riavvii di Claude Code non riempiono la conversazione di «Sessione aperta»', () => {
    const s = emptyState(0);
    const avvio = { ...base, evento: 'SessionStart', origine: 'startup' };
    expect(applyEntry(s, avvio, 'a')?.text).toBe('Sessione aperta');
    expect(applyEntry(s, avvio, 'b')).toBeNull();
    // lo stesso file rimandato dopo un errore di rete torna uguale
    s.pending.a = 0;
    expect(applyEntry(s, avvio, 'a')?.text).toBe('Sessione aperta');
    applyEntry(s, { ...base, evento: 'SessionEnd', motivo: 'other' }, 'c');
    expect(applyEntry(s, avvio, 'd')?.text).toBe('Sessione aperta');
  });

  it('la chiusura della squadra di prima non finisce nella conversazione nuova; due sessioni dello stesso agente', () => {
    const s = emptyState(0);
    expect(
      applyEntry(s, { ...base, claude: 'vecchia', evento: 'SessionEnd', motivo: 'other' }, 'a'),
    ).toBeNull();
    expect(s.changes[kai]).toBeUndefined();
    applyEntry(s, { ...base, evento: 'SessionStart', origine: 'startup' }, 'b');
    applyEntry(s, { ...base, claude: 'c-2', evento: 'SessionStart', origine: 'startup' }, 'c');
    expect(applyEntry(s, { ...base, claude: 'c-2', evento: 'SessionEnd', motivo: 'other' }, 'd')).toBeNull();
    expect(s.changes[kai]).toBe('pronto');
    expect(applyEntry(s, { ...base, evento: 'SessionEnd', motivo: 'other' }, 'e')?.text).toBe(
      'Sessione chiusa',
    );
    expect(s.changes[kai]).toBe('chiuso');
  });
});

describe('stati veri dall’elenco di Claude Code', () => {
  const at = '2026-12-22T10:00:00.000Z';
  const riga = (id: string, state: string, status?: string) => ({
    id,
    sessionId: `${id}-intero`,
    state,
    status,
    alive: status !== undefined,
  });

  it('con la squadra in piedi: chi lavora, chi aspetta, chi dorme per risparmiare memoria, chi si è chiuso', () => {
    const e = statesEntry(
      [
        riga('a1', 'working', 'busy'),
        riga('a2', 'blocked', 'waiting'),
        riga('a3', 'done', 'idle'),
        riga('a4', 'done'),
        riga('a5', 'stopped'),
        riga('a7', 'failed'),
        { id: undefined, sessionId: 'finestra', state: undefined, status: 'busy', alive: true },
        riga('estranea', 'working', 'busy'),
      ],
      [
        ['a1', 'kai'],
        ['a2', 'rio'],
        ['a3', 'pia'],
        ['a4', 'gus'],
        ['a5', 'eco'],
        ['a6', 'mira'],
        // due sessioni dello stesso agente: vale quella che lavora, anche se è una finestra della persona
        ['a7', 'vera'],
        ['finestra', 'vera'],
      ],
      at,
    );
    expect(e.stati).toEqual({
      kai: 'al_lavoro',
      rio: 'aspetta_te',
      pia: 'pronto',
      gus: 'pronto',
      eco: 'chiuso',
      mira: 'chiuso',
      vera: 'al_lavoro',
    });
    expect(e.testo).toBeNull();
  });

  it('nemmeno un processo acceso: la squadra è ferma, anche se le altre sessioni della persona girano', () => {
    const e = statesEntry(
      [riga('a1', 'done'), riga('a2', 'failed'), riga('estranea', 'working', 'busy')],
      [
        ['a1', 'kai'],
        ['a2', 'rio'],
      ],
      at,
    );
    expect(e).toMatchObject({
      evento: 'Stati',
      stati: { kai: 'chiuso', rio: 'chiuso' },
      testo: RESTING_MESSAGE,
    });
  });

  it('una voce rovinata non inventa agenti né stati; dopo una chiusura la sessione nuova si annuncia', () => {
    const s = emptyState(0);
    const kai = SLUG_BY_TYPE.get('kai') as string;
    const avvio = { v: 1 as const, at, evento: 'SessionStart', agente: 'kai', origine: 'startup' };
    applyEntry(s, { ...avvio, claude: 'c-1' }, 'a');
    applyEntry(s, { v: 1, at, evento: 'Stati', stati: { nessuno: 'pronto', [kai]: 'boh' as never } }, 'b');
    expect(s.current).toEqual({ [kai]: 'pronto' });
    applyEntry(s, { v: 1, at, evento: 'Stati', stati: { [kai]: 'chiuso' } }, 'c');
    expect(applyEntry(s, { ...avvio, claude: 'c-2' }, 'd')?.text).toBe('Sessione aperta');
    // quella di prima non conta più: chiusa la nuova, l'agente è chiuso
    applyEntry(s, { ...avvio, claude: 'c-2', evento: 'SessionEnd', motivo: 'other' }, 'e');
    expect(s.current[kai]).toBe('chiuso');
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
    prepareClaudeCodeFolder(modello, cartella, 'capo');
    const leggi = (p: string) => readFileSync(join(cartella, p), 'utf8');
    expect(leggi('CLAUDE.md')).toBe('nuovo');
    expect(leggi('bozze/_modello.md')).toBe('modello');
    for (const p of ['clienti/mio/scheda.md', 'bozze/mia.md']) expect(leggi(p)).toBe('mia');
    expect(leggi('chat-squadra.md')).toBe('mia chat');
    expect(existsSync(join(cartella, 'bozze/bozza-di-chi-ha-il-repo.md'))).toBe(false);
    expect(existsSync(join(cartella, 'clienti/vero'))).toBe(false);
    expect(prepareClaudeCodeFolder(modello, cartella, 'capo')).toBe(0);
    // il ruolo si aggiorna a ogni apertura: lo legge la guardia della light quando qualcuno approva una bozza
    expect(prepareClaudeCodeFolder(modello, cartella, 'manager')).toBe(0);
    expect(JSON.parse(leggi('.claude/hq-lab.json')).role).toBe('manager');
  });

  it('un file che la light non ha più si toglie, ma solo se è ancora quello copiato', () => {
    const modello = temp();
    const cartella = temp();
    put(modello, 'CLAUDE.md', 'x');
    put(modello, 'avvia-squadra.mjs', 'x');
    put(modello, '.claude/agents/vecchio.md', 'agente');
    put(modello, '.claude/agents/cambiato.md', 'agente');
    prepareClaudeCodeFolder(modello, cartella, 'capo');
    rmSync(join(modello, '.claude/agents'), { recursive: true });
    put(cartella, '.claude/agents/cambiato.md', 'riscritto dalla persona');
    put(cartella, '.claude/agents/suo.md', 'della persona');
    prepareClaudeCodeFolder(modello, cartella, 'capo');
    expect(readdirSync(join(cartella, '.claude/agents')).sort()).toEqual(['cambiato.md', 'suo.md']);
    // un elenco manomesso non porta fuori dalla cartella né sui dati della persona
    const fuori = join(cartella, '..', `fuori-${process.pid}.txt`);
    writeFileSync(fuori, 'x');
    put(cartella, 'clienti/mio/scheda.md', 'mia');
    const elenco = JSON.parse(readFileSync(join(cartella, '.claude/hq-lab.json'), 'utf8'));
    const x = elenco.files['CLAUDE.md'];
    elenco.files = {
      ...elenco.files,
      [`../fuori-${process.pid}.txt`]: x,
      [`..\\fuori-${process.pid}.txt`]: x,
      [`.claude\\..\\..\\fuori-${process.pid}.txt`]: x,
      [fuori]: x,
      'clienti/mio/scheda.md': x,
    };
    writeFileSync(join(cartella, '.claude/hq-lab.json'), JSON.stringify(elenco));
    prepareClaudeCodeFolder(modello, cartella, 'capo');
    expect(existsSync(fuori)).toBe(true);
    expect(existsSync(join(cartella, 'clienti/mio/scheda.md'))).toBe(true);
    rmSync(fuori);
  });

  it('dentro la cartella: percorsi scritti in altro modo non toccano i dati della persona né i file di adesso', () => {
    const modello = temp();
    const cartella = temp();
    put(modello, 'CLAUDE.md', 'x');
    put(modello, 'avvia-squadra.mjs', 'x');
    put(modello, '.claude/agents/kai.md', 'agente');
    put(modello, '.claude/vecchio/nota.md', 'x');
    prepareClaudeCodeFolder(modello, cartella, 'capo');
    put(cartella, 'clienti/mio/scheda.md', 'x');
    // nella light una cartella ha preso il posto di un file: non deve rompere ogni apertura
    rmSync(join(cartella, '.claude/vecchio/nota.md'));
    mkdirSync(join(cartella, '.claude/vecchio/nota.md'));
    rmSync(join(modello, '.claude/vecchio'), { recursive: true });
    const elenco = JSON.parse(readFileSync(join(cartella, '.claude/hq-lab.json'), 'utf8'));
    const x = elenco.files['CLAUDE.md'];
    elenco.files = {
      ...elenco.files,
      './clienti/mio/scheda.md': x,
      'Clienti/mio/scheda.md': x,
      './/clienti/mio/scheda.md': x,
      // su Windows e macOS è lo stesso file di quello appena copiato
      '.claude/agents/KAI.md': elenco.files['.claude/agents/kai.md'],
      './CLAUDE.md': x,
    };
    writeFileSync(join(cartella, '.claude/hq-lab.json'), JSON.stringify(elenco));
    expect(() => prepareClaudeCodeFolder(modello, cartella, 'capo')).not.toThrow();
    expect(existsSync(join(cartella, 'clienti/mio/scheda.md'))).toBe(true);
    expect(existsSync(join(cartella, '.claude/agents/kai.md'))).toBe(true);
    expect(existsSync(join(cartella, 'CLAUDE.md'))).toBe(true);
  });

  it('senza il modello l’errore è chiaro', () => {
    expect(() => prepareClaudeCodeFolder(temp(), temp(), 'capo')).toThrow(/versione light non c’è/);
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
    // una riga sola fino in fondo: cmd rilegge il file mentre lavora, e un aggiornamento può averlo cambiato
    expect(cmd).toContain('"C:\\Program Files\\node.exe" avvia-squadra.mjs --da-hq & exit /b\r\n');
    // una seconda finestra non riscrive il file che la prima sta usando
    const prima = new Date(Date.now() - 60_000);
    utimesSync(join(folder, 'avvia.cmd'), prima, prima);
    await openClaudeCodeWindow({
      folder,
      env,
      node: 'C:\\Program Files\\node.exe',
      hasTerminal: false,
      spawnFn,
    });
    expect(statSync(join(folder, 'avvia.cmd')).mtimeMs).toBe(prima.getTime());
    expect(windowScript({ node: 'n', claudeBin: 'claude' })).not.toContain('HQ_CLAUDE_BIN');
  });

  it('chiudere una sessione: stop e poi rm, solo un identificativo di Claude Code, senza shell', async () => {
    const calls: Array<[string, string[]]> = [];
    let fallisce = (_args: string[]): string | null => null;
    const execFn = ((
      file: string,
      args: string[],
      _o: unknown,
      done: (e: Error | null, out: string, err: string) => void,
    ) => {
      calls.push([file, args]);
      const errore = fallisce(args);
      done(errore ? new Error(errore) : null, '', errore ?? '');
    }) as never;
    const o = { claudeBin: 'C:\\x\\claude.exe', env, execFn };
    await stopClaudeSession('c971e91d', o);
    expect(calls).toEqual([
      ['C:\\x\\claude.exe', ['stop', 'c971e91d']],
      ['C:\\x\\claude.exe', ['rm', 'c971e91d']],
    ]);
    for (const id of ['--all', 'c971e91d --all', '../c971e91d', ''])
      await expect(stopClaudeSession(id, o)).rejects.toThrow('non valido');
    expect(calls).toHaveLength(2);
    // già tolta dalla persona nel pannello
    fallisce = () => "No session matching 'c971e91d'";
    await stopClaudeSession('c971e91d', o);
    fallisce = (args) => (args[0] === 'stop' ? 'occupata' : null);
    await stopClaudeSession('c971e91d', o);
    fallisce = (args) => `${args[0]} no`;
    await expect(stopClaudeSession('c971e91d', o)).rejects.toThrow('stop no');
  });

  it('l’elenco delle sessioni: solo identificativi e stato, mai nomi o cartelle, nemmeno nell’errore', async () => {
    const calls: string[][] = [];
    let risposta: [Error | null, string] = [null, ''];
    const execFn = ((
      _file: string,
      args: string[],
      _o: unknown,
      done: (e: Error | null, out: string, err: string) => void,
    ) => {
      calls.push(args);
      done(risposta[0], risposta[1], '');
    }) as never;
    const o = { claudeBin: 'C:\\x\\claude.exe', env, execFn };
    const elenco = [
      {
        id: 'c971e91d',
        sessionId: 's-1',
        name: 'Kai',
        cwd: 'C:\\Clienti',
        state: 'done',
        status: 'idle',
        pid: 7,
      },
      { sessionId: 's-2', name: 'Contratto riservato', cwd: 'C:\\Privato', kind: 'interactive' },
      null,
    ];
    risposta = [null, `Avviso: [aggiornamento] disponibile\n${JSON.stringify(elenco, null, 2)}\n`];
    expect(await listClaudeSessions(o)).toEqual([
      { id: 'c971e91d', sessionId: 's-1', state: 'done', status: 'idle', alive: true },
      { id: undefined, sessionId: 's-2', state: undefined, status: undefined, alive: false },
      { id: undefined, sessionId: undefined, state: undefined, status: undefined, alive: false },
    ]);
    expect(calls).toEqual([['agents', '--json', '--all']]);
    for (const r of [
      [null, '[{"name":"Contratto riservato"'],
      [null, '{"name":"Contratto riservato"}'],
      [null, ''],
      [new Error('Contratto riservato'), '[]'],
    ] as [Error | null, string][]) {
      risposta = r;
      const e = await listClaudeSessions(o).catch((x: Error) => x.message);
      expect(e).toBe('non riesco a leggere le sessioni di Claude Code');
    }
  });

  it('il ponte e il servizio usano la stessa cartella', async () => {
    const ponte = await import(pathToFileURL(join(ROOT, 'hq-light/.claude/hooks/ponte.mjs')).href);
    for (const e of [{ LOCALAPPDATA: 'C:\\L' }, {}, { HQ_CLAUDE_CODE_DIR: '/x' }])
      expect(ponte.cartellaPonte(e)).toBe(claudeCodeBaseDir(e));
  });

  it('il ponte delle agenzie che questo computer non serve più si spegne; le altre restano', () => {
    const base = temp();
    const [mia, altra] = ['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2'];
    for (const ws of [mia, altra])
      bridgeFiles(join(base, ws as string)).turnOn({ sessionId: 'aaaaaaaa-0000', folder: 'C:\\x' });
    expect(turnOffOthers(base, [mia as string])).toEqual([altra]);
    expect(bridgeFiles(join(base, mia as string)).read()).not.toBeNull();
    expect(bridgeFiles(join(base, altra as string)).read()).toBeNull();
  });
});
