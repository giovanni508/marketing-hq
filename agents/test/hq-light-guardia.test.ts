import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AGENT_CATALOG, GHL_REDUCED_OPERATIONS, ghlReadMismatch, reduceGhlResponse } from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generaHqLight, MATCHER_GUARDIA } from '../../scripts/hq-light/genera.ts';

/**
 * La guardia della light sui file (decisione 545): dove si scrive, chi approva una bozza e cosa resta fermo dopo l'ok.
 * E sulle letture di GoHighLevel con dati di persone (decisione 548): chi le fa, su quale cliente, e la risposta ridotta.
 * Gira sul disco vero, in una cartella temporanea: percorsi strani e collegamenti si provano come li vede Claude Code.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIGHT = join(ROOT, 'hq-light');
const HOOK = join(LIGHT, '.claude', 'hooks');
const WINDOWS = process.platform === 'win32';

type Esito = {
  hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
} | null;
let decidi: (evento: unknown, dati?: unknown, ambiente?: object) => Esito;
let ambienteVero: object;
let cartella = '';
const temporanee: string[] = [];
const progetto = process.env.CLAUDE_PROJECT_DIR;
beforeAll(async () => {
  delete process.env.CLAUDE_PROJECT_DIR;
  const guardia = await import(pathToFileURL(join(HOOK, 'guardia.mjs')).href);
  decidi = guardia.decidi;
  ambienteVero = guardia.AMBIENTE;
});
beforeEach(() => {
  cartella = mkdtempSync(join(tmpdir(), 'hq-guardia-'));
  temporanee.push(cartella);
  for (const d of ['.claude', 'bozze', 'clienti/palestra', 'memoria/agenti', 'registro', 'squadra'])
    mkdirSync(join(cartella, d), { recursive: true });
});
afterAll(() => {
  if (progetto !== undefined) process.env.CLAUDE_PROJECT_DIR = progetto;
  for (const d of temporanee) rmSync(d, { recursive: true, force: true });
});

/** La Regia è la sessione madre: nessun `agent_type`. */
const REGIA = null;
/** Il motivo del rifiuto, o null se la guardia lascia fare. */
const no = (tool_name: string, tool_input: unknown, agente: string | null): string | null => {
  const h = decidi({
    tool_name,
    tool_input,
    agent_type: agente ?? undefined,
    cwd: cartella,
  })?.hookSpecificOutput;
  if (!h) return null;
  expect(h.permissionDecision).toBe('deny');
  return h.permissionDecisionReason;
};
const scrive = (file_path: string, agente: string | null = 'kai', content = 'Testo.') =>
  no('Write', { file_path, content }, agente);

describe('dove si scrive', () => {
  it('nella cartella: solo i dati, per gli agenti e per la Regia', () => {
    for (const chi of ['kai', REGIA]) {
      for (const p of [
        'clienti/palestra/consegne/piano.md',
        'clienti/palestra/scheda.md',
        'memoria/agenti/kai.md',
        'registro/2026-12-22.md',
        'chat-squadra.md',
        'bozze/nuova.md',
      ]) {
        expect(no('Write', { file_path: p, content: 'x' }, chi), p).toBeNull();
        expect(no('Write', { file_path: join(cartella, p), content: 'x' }, chi), p).toBeNull();
      }
      for (const p of [
        '.claude/settings.json',
        '.claude/settings.local.json',
        '.claude/hooks/guardia.mjs',
        '.claude/hq-lab.json',
        '.mcp.json',
        'CLAUDE.md',
        'AVVIO.md',
        'avvia-squadra.mjs',
        'avvia.cmd',
        'squadra/connettori.md',
        'appunti.md',
        'bozze',
        'clienti/../.claude/settings.json',
      ])
        for (const tool of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']) {
          const campo = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path';
          expect(no(tool, { [campo]: join(cartella, p), content: 'x' }, chi), `${tool} ${p}`).toMatch(
            /si scrive solo in|fuori dalla cartella|solo nella cartella/,
          );
        }
      for (const p of [
        'bozze/_modello.md',
        'bozze/LEGGIMI.md',
        'clienti/_esempio/scheda.md',
        'memoria/LEGGIMI.md',
        'registro/ricerche-2026-12-22.md',
      ])
        expect(no('Write', { file_path: p, content: 'x' }, chi), p).toMatch(/lo scrive HQ Light da solo/);
    }
  });

  it('un percorso scritto in modo strano non fa passare un file protetto', () => {
    const strani = ['', '   ', 'bozze/a\0.md'];
    if (WINDOWS)
      strani.push(
        `\\\\?\\${join(cartella, 'bozze', 'a.md')}`,
        `\\\\.\\${join(cartella, 'bozze', 'a.md')}`,
        `//?/${join(cartella, 'clienti', 'a.md')}`,
        'bozze/a.md:altro',
        'clienti/a.md::$DATA',
      );
    for (const p of strani) expect(scrive(p), JSON.stringify(p)).toMatch(/percorso non valido/);
    if (!WINDOWS) return;
    for (const p of [
      '.CLAUDE/settings.json',
      '.claude./settings.json',
      '.claude /settings.json',
      'claude.MD.',
    ])
      for (const chi of ['kai', REGIA])
        expect(no('Write', { file_path: p, content: 'x' }, chi), p).not.toBeNull();
    // come li scrive Git Bash, e con maiuscole diverse: è sempre la stessa cartella
    const bash = join(cartella, 'clienti', 'a.md')
      .replace(/^([a-z]):/i, '/$1')
      .replace(/\\/g, '/');
    expect(scrive(bash)).toBeNull();
    expect(scrive('CLIENTI/palestra/a.md')).toBeNull();
    expect(scrive('BOZZE/_Modello.MD')).toMatch(/da solo/);
  });

  it('un collegamento vale per la cartella a cui porta', () => {
    symlinkSync(join(cartella, '.claude'), join(cartella, 'clienti', 'finto'), 'junction');
    symlinkSync(join(cartella, 'bozze'), join(cartella, 'clienti', 'altre'), 'junction');
    symlinkSync(join(cartella, 'clienti'), join(cartella, 'comoda'), 'junction');
    expect(scrive('clienti/finto/settings.json')).toMatch(/si scrive solo in/);
    expect(scrive('clienti/finto/nuova/regola.md', REGIA)).toMatch(/si scrive solo in/);
    expect(scrive('clienti/altre/x.md', 'kai', '---\nstato: approvata\n---\n')).toMatch(/solo la Regia/);
    expect(scrive('comoda/palestra/a.md')).toBeNull();
  });

  it('fuori dalla cartella: gli agenti mai, la Regia solo documenti', () => {
    const casa = homedir();
    for (const p of ['../fuori.md', '~/Desktop/piano.md', join(casa, 'Documents', 'piano.md')])
      expect(scrive(p), p).toMatch(/solo nella cartella di HQ Light/);
    const regia = (p: string) => no('Write', { file_path: p, content: 'x' }, REGIA);
    for (const p of ['~/Desktop/piano.md', join(casa, 'Documents', 'Clienti', 'landing.html'), '~/costi.csv'])
      expect(regia(p), p).toBeNull();
    for (const p of [
      '~/Desktop/apri.cmd',
      '~/Desktop/apri.ps1',
      '~/Desktop/pagina.html.js',
      '~/Desktop/altro-progetto/package.json',
      '~/Desktop/altro-progetto/CLAUDE.md',
      '~/Desktop/altro-progetto/claude.local.md',
      '~/Desktop/senza-estensione',
    ])
      expect(regia(p), p).toMatch(/solo documenti/);
    const programmi = ['~/.claude/agents/nuovo.md', '~/.ssh/note.txt', '~/Desktop/x/.vscode/note.md'];
    if (WINDOWS)
      programmi.push(
        '~/AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup/note.html',
        `${parse(casa).root}Windows\\note.txt`,
        `${parse(casa).root}ProgramData\\note.txt`,
        '\\\\localhost\\c$\\note.md',
      );
    for (const p of programmi) expect(regia(p), p).toMatch(/file del computer e dei programmi/);
  });
});

const CAMPI = {
  stato: 'da-approvare',
  agente: 'Kai',
  cliente: 'palestra',
  livello: 'draft',
  serve_capo: 'si',
  costo_stimato_eur: '0',
  strumenti: 'meta-ads/ads_update_entity',
  creata: '2026-12-22 09:00',
  approvata_da: '',
  approvata_il: '',
  eseguita_il: '',
  drive: '',
};
const CORPO = `
# Pausa di un annuncio

## Cosa succede se approvi
Metto in pausa l'annuncio 120210000000000001.

## Esito
Approvata dal Capo.

## Esecuzione
La scrive l'agente.
`;
const bozza = (campi: Partial<typeof CAMPI> = {}, corpo = CORPO) =>
  `---\n${Object.entries({ ...CAMPI, ...campi })
    .map(([k, v]) => `${k}: ${v}`.trimEnd())
    .join('\n')}\n---\n${corpo}`;
const APPROVATA = { stato: 'approvata', approvata_da: 'Capo', approvata_il: '2026-12-22 10:00' };
const metti = (testo: string, nome = 'b.md') => writeFileSync(join(cartella, 'bozze', nome), testo);
const cambia = (old_string: string, new_string: string, altro: object = {}, chi: string | null = 'kai') =>
  no('Edit', { file_path: 'bozze/b.md', old_string, new_string, ...altro }, chi);
const riscrive = (testo: string, chi: string | null = 'kai') =>
  no('Write', { file_path: 'bozze/b.md', content: testo }, chi);

describe('una bozza la approva solo la Regia', () => {
  it('nessun modo di cambiare il testo porta un agente ad «approvata»', () => {
    metti(bozza());
    const vietata = /solo la Regia scrive «stato: approvata»/;
    expect(cambia('stato: da-approvare', 'stato: approvata')).toMatch(vietata);
    // la riga non si vede nel testo nuovo: conta la bozza che ne viene fuori
    expect(cambia('da-approvare', 'approvata')).toMatch(vietata);
    expect(cambia('o: da-approvare\nagente: K', 'o: approvata\nagente: K')).toMatch(vietata);
    expect(cambia('da-approvare', 'approvata', { replace_all: true })).toMatch(vietata);
    expect(cambia('drive:', 'stato: Approvata\ndrive:')).toMatch(vietata);
    expect(riscrive(bozza({ stato: 'approvata' }))).toMatch(vietata);
    expect(riscrive(bozza({ stato: '"approvata"' }).replace(/\n/g, '\r\n'))).toMatch(vietata);
    const edits = [
      { old_string: 'da-approvare', new_string: 'qui' },
      { old_string: 'stato: qui', new_string: 'stato: approvata' },
    ];
    expect(no('MultiEdit', { file_path: 'bozze/b.md', edits }, 'kai')).toMatch(vietata);
    expect(no('Write', { file_path: 'bozze/nuova.md', content: bozza(APPROVATA) }, 'kai')).toMatch(vietata);
    // Edit su un file che non c'è lo crea
    expect(
      no('Edit', { file_path: 'bozze/altra.md', old_string: '', new_string: bozza(APPROVATA) }, 'kai'),
    ).toMatch(vietata);
    // un sottoagente della Regia e un agente sconosciuto non sono la Regia
    expect(
      decidi({
        tool_name: 'Write',
        tool_input: { file_path: 'bozze/b.md', content: bozza(APPROVATA) },
        agent_type: 'zeno',
        agent_id: 'a1',
        cwd: cartella,
      }),
    ).not.toBeNull();
    expect(riscrive(bozza(APPROVATA), 'general-purpose')).toMatch(vietata);
  });

  it('nemmeno cancellando una riga (Edit toglie anche il suo a capo) o con gli a capo di Windows', () => {
    metti(bozza().replace('stato: da-approvare\n', 'stato: da-approvare\napprovata\n'));
    expect(cambia('da-approvare', '')).toMatch(/solo la Regia/);
    metti(bozza().replace(/\n/g, '\r\n'));
    expect(cambia('stato: da-approvare\nagente', 'stato: approvata\nagente')).toMatch(/solo la Regia/);
  });

  it('chi ha approvato e quando non lo scrive un agente', () => {
    metti(bozza());
    expect(cambia('approvata_da:', 'approvata_da: Capo')).toMatch(/chi ha approvato/);
    expect(riscrive(bozza({ approvata_il: '2026-12-22 10:00' }))).toMatch(/chi ha approvato/);
    metti(bozza(APPROVATA));
    expect(cambia('approvata_da: Capo', 'approvata_da: Kai')).toMatch(/chi ha approvato/);
  });

  it('se il testo da cambiare non c’è, si rilegge la bozza', () => {
    metti(bozza());
    expect(cambia('stato: bozza', 'stato: approvata')).toMatch(/Rileggila e riprova/);
    expect(cambia('', bozza(APPROVATA))).toMatch(/Rileggila e riprova/);
    expect(no('NotebookEdit', { notebook_path: 'bozze/b.md', new_source: 'x' }, 'kai')).toMatch(/Rileggila/);
  });

  it('il lavoro normale passa: scrivere, correggere, citare le parole nel testo', () => {
    expect(riscrive(bozza())).toBeNull();
    metti(bozza({}, `${CORPO}\nIl cliente dice “ok”.\n`));
    expect(cambia('Metto in pausa', 'Fermo')).toBeNull();
    expect(cambia('dice "ok"', 'dice sì')).toBeNull();
    expect(cambia('La scrive l’agente.', 'Dopo «stato: approvata» la eseguo io.')).toBeNull();
    expect(cambia('strumenti: meta-ads/ads_update_entity', 'strumenti: meta-ads/ads_create_ad')).toBeNull();
  });

  it('la Regia approva', () => {
    metti(bozza());
    expect(cambia('stato: da-approvare', 'stato: approvata', {}, REGIA)).toBeNull();
    expect(riscrive(bozza(APPROVATA), REGIA)).toBeNull();
  });
});

describe('dopo l’ok la bozza resta quella che il Capo ha letto', () => {
  beforeEach(() => metti(bozza(APPROVATA)));

  it('agente, cliente, strumenti e testo approvato non cambiano, nemmeno insieme all’esito', () => {
    const fermi = /non si cambiano agente, cliente e strumenti/;
    expect(cambia('meta-ads/ads_update_entity', 'gmail/send_message')).toMatch(fermi);
    expect(cambia('cliente: palestra', 'cliente: altro')).toMatch(fermi);
    expect(cambia('drive:', 'strumenti: gmail/send_message\ndrive:')).toMatch(fermi);
    const testo = /il testo approvato dal Capo non si cambia/;
    expect(cambia('120210000000000001', '120210000000000002')).toMatch(testo);
    expect(
      riscrive(
        bozza(
          { ...APPROVATA, stato: 'eseguita', eseguita_il: '2026-12-22 11:00' },
          CORPO.replace('120210000000000001', '120210000000000002'),
        ),
      ),
    ).toMatch(testo);
  });

  it('l’agente segna l’esito: stato, data, link e sezione Esecuzione', () => {
    expect(cambia('stato: approvata', 'stato: eseguita')).toBeNull();
    expect(cambia('eseguita_il:', 'eseguita_il: 2026-12-22 11:00')).toBeNull();
    expect(cambia('drive:', 'drive: https://drive.google.com/x')).toBeNull();
    expect(cambia('La scrive l’agente.', 'Annuncio in pausa.')).toBeNull();
    expect(
      riscrive(
        bozza(
          { ...APPROVATA, stato: 'eseguita', eseguita_il: '2026-12-22 11:00' },
          CORPO.replace("La scrive l'agente.", 'Annuncio in pausa.'),
        ),
      ),
    ).toBeNull();
    // senza la sezione nel modello la aggiunge in fondo
    const corta = CORPO.split('## Esecuzione')[0];
    metti(bozza(APPROVATA, corta));
    expect(riscrive(bozza(APPROVATA, `${corta}\n## Esecuzione\nFatto.\n`))).toBeNull();
  });

  it('una bozza eseguita non torna da eseguire', () => {
    metti(bozza({ ...APPROVATA, eseguita_il: '2026-12-22 11:00' }));
    expect(cambia('eseguita_il: 2026-12-22 11:00', 'eseguita_il:')).toMatch(/data di esecuzione/);
    metti(bozza({ ...APPROVATA, stato: 'eseguita', eseguita_il: '2026-12-22 11:00' }));
    expect(cambia('stato: eseguita', 'stato: approvata')).toMatch(/solo la Regia/);
  });

  it('se serve una modifica torna da approvare, senza l’ok di prima', () => {
    expect(riscrive(bozza({}, CORPO.replace('120210000000000001', '120210000000000002')))).toBeNull();
    expect(riscrive(bozza({ ...APPROVATA, stato: 'da-approvare' }))).toBeNull();
  });
});

describe('con «Passa a Claude Code» si approva come in HQ Lab', () => {
  const ruolo = (role: unknown) =>
    writeFileSync(join(cartella, '.claude', 'hq-lab.json'), JSON.stringify({ v: 1, role, files: {} }));
  const ok = () => cambia('stato: da-approvare', 'stato: approvata', {}, REGIA);

  it('il Capo approva tutto, il Manager solo ciò che non spetta al Capo, gli altri niente', () => {
    metti(bozza());
    ruolo('capo');
    expect(ok()).toBeNull();
    ruolo('manager');
    expect(ok()).toMatch(/solo il Capo dell'agenzia/);
    metti(bozza({ serve_capo: 'no' }));
    expect(ok()).toBeNull();
    metti(bozza({ serve_capo: 'no', costo_stimato_eur: '1,20' }));
    expect(ok()).toMatch(/solo il Capo dell'agenzia/);
    metti(bozza({ serve_capo: 'no' }));
    for (const r of ['operatore', 'viewer', '', undefined]) {
      ruolo(r);
      expect(ok(), String(r)).toMatch(/il Capo e i Manager/);
    }
    // rifiutare o correggere resta possibile
    expect(cambia('stato: da-approvare', 'stato: rifiutata', {}, REGIA)).toBeNull();
  });

  it('un file del ruolo che non si legge non vale come Capo', () => {
    metti(bozza());
    writeFileSync(join(cartella, '.claude', 'hq-lab.json'), '{');
    expect(ok()).toMatch(/il Capo e i Manager/);
  });
});

describe('browser e impostazioni', () => {
  it('una lettura della pagina non diventa un file: solo screenshot con un nome semplice', () => {
    const legge = (tool: string, input: object) =>
      decidi({ tool_name: `mcp__hq-browser__${tool}`, tool_input: input, agent_type: 'dario', cwd: cartella })
        ?.hookSpecificOutput.permissionDecision;
    expect(legge('browser_snapshot', {})).toBe('allow');
    expect(legge('browser_snapshot', { filename: 'bozze/b.md' })).toBe('deny');
    expect(legge('browser_take_screenshot', { filename: 'campagna-1.png' })).toBe('allow');
    for (const filename of ['../bozze/b.png', 'C:\\x.png', 'b.md', 'a/b.png', 7])
      expect(legge('browser_take_screenshot', { filename }), String(filename)).toBe('deny');
  });

  it('la guardia vede ogni strumento che scrive file e le impostazioni proteggono i file di HQ Light', () => {
    const vede = new RegExp(`^(?:${MATCHER_GUARDIA})$`);
    for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'SendMessage', 'mcp__x__y'])
      expect(vede.test(t)).toBe(true);
    const { deny } = JSON.parse(generaHqLight(ROOT).get('.claude/settings.json') ?? '{}').permissions;
    for (const f of ['.claude/**', 'CLAUDE.md', 'AVVIO.md', 'avvia-squadra.mjs', 'avvia.cmd', 'squadra/**'])
      expect(deny).toContain(`Edit(./${f})`);
  });
});

/** Claude Code vede anche le altre sessioni aperte sul computer, di altri progetti (decisione 572). */
describe('a chi si scrive', () => {
  const a = (to: string, chi: string | null = 'sole') =>
    no('SendMessage', { to, message: 'Ecco i testi.' }, chi);

  it('alla squadra e alla Regia sì, con ogni modo di chiamarle', () => {
    for (const to of ['kai', 'Kai', 'kai-2', 'kai@hq-light', 'Sole [a45286]', 'zeno', 'a45286d1c0ffee12'])
      expect(a(to), to).toBeNull();
    for (const to of ['main', 'team-lead', 'Regia', 'regia@hq-light']) expect(a(to), to).toBeNull();
    expect(a('sole', REGIA)).toBeNull();
  });

  it('alle altre sessioni del computer mai, nemmeno dalla Regia', () => {
    for (const chi of ['sole', REGIA])
      for (const to of [
        'Sito di un altro cliente',
        'fix-login [b71c02]',
        'kai del negozio',
        'session_01AbC',
        '*',
        '',
      ])
        expect(a(to, chi), to).toMatch(/si scrive solo alla squadra/);
    // Claude Code ripete il destinatario in un secondo campo: non basta che sia giusto il primo
    for (const input of [{ to: 'kai', recipient: 'altro-progetto' }, { to: ['kai'] }, { message: 'x' }])
      expect(no('SendMessage', input, 'sole')).toMatch(/si scrive solo alla squadra/);
    expect(no('SendMessage', { to: 'kai', recipient: 'kai', recipient_kind: 'name' }, 'sole')).toBeNull();
  });
});

/** Letture di GoHighLevel con dati di persone (decisione 548). Tutti i dati qui sotto sono inventati. */
const GHL = 'mcp__claude_ai_GHL__execute_operation';
const LOC = 'loc_demo_001';
const SCHEDA = `# Palestra Prova\n\n## Account\n- Ad account Meta: act_1\n- Location GoHighLevel: Palestra Prova (${LOC})\n- Cartella Google Drive: loc_drive\n`;
const scheda = (testo: string, cliente = 'palestra') => {
  mkdirSync(join(cartella, 'clienti', cliente), { recursive: true });
  writeFileSync(join(cartella, 'clienti', cliente, 'scheda.md'), testo);
};
const chiamata = (operationId: string, params?: object, altro: object = {}) => ({
  operationId,
  locationId: LOC,
  ...(params ? { params } : {}),
  ...altro,
});
const evento = (tool_input: unknown, agente: string | null, tool_name = GHL) => ({
  tool_name,
  tool_input,
  agent_type: agente ?? undefined,
  cwd: cartella,
});
/** Una lettura con l'hook che riduce le risposte acceso: 'allow' oppure il motivo del rifiuto. */
const legge = (input: unknown, agente: string | null = 'rio', tool = GHL) => {
  const h = decidi(evento(input, agente, tool), undefined, { ...ambienteVero, riduce: () => true });
  if (!h) return 'nessuna decisione';
  const { permissionDecision, permissionDecisionReason } = h.hookSpecificOutput;
  return permissionDecision === 'allow' ? 'allow' : permissionDecisionReason;
};
const impostazioni = JSON.parse(generaHqLight(ROOT).get('.claude/settings.json') ?? '{}').hooks;
/** Lancia l'hook che nelle impostazioni ascolta questo strumento, come fa Claude Code. */
const lancia = (nome: 'PreToolUse' | 'PostToolUse', dati: unknown, hook = HOOK) => {
  const voce = impostazioni[nome].find((v: { matcher: string }) =>
    new RegExp(`^(?:${v.matcher})$`).test(GHL),
  );
  const args = voce.hooks[0].args.map((a: string) =>
    a.replace(`${'$'}{CLAUDE_PROJECT_DIR}/.claude/hooks`, hook),
  );
  const r = spawnSync(process.execPath, args, {
    input: typeof dati === 'string' ? dati : JSON.stringify(dati),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: cartella },
  });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};

describe('dati di persone in GoHighLevel: chi li legge e su quale cliente', () => {
  beforeEach(() => scheda(SCHEDA));

  it('solo gli agenti che li dichiarano nel manifest, mai la Regia', () => {
    const chi: Record<string, string[]> = {
      'search-contacts-advanced': ['gus', 'mira'],
      'search-opportunity': ['gus', 'mira'],
      'get-calendar-events': ['gus', 'mira', 'nilo'],
      'list-transactions': ['gus', 'mira', 'vera'],
      'get-messages': ['mira', 'nilo', 'pia', 'rio'],
      'get-contact': ['nilo', 'rio'],
    };
    const tutti = [REGIA, 'general-purpose', ...AGENT_CATALOG.map((a) => a.hero.name.toLowerCase())];
    for (const [op, agenti] of Object.entries(chi))
      expect(tutti.filter((a) => a !== REGIA && legge(chiamata(op), a) === 'allow').sort(), op).toEqual(
        agenti,
      );
    // la Regia può contare le trattative (decisione 582: le arriva solo il totale), e nient'altro
    expect(Object.keys(chi).filter((op) => legge(chiamata(op), REGIA) === 'allow')).toEqual([
      'search-opportunity',
    ]);
    expect(legge(chiamata('get-contact'), 'bruno')).toMatch(
      /Bruno non può farlo\. Chi può: Nilo, Rio\. Chiedi alla Regia/,
    );
    expect(legge(chiamata('get-contact'), REGIA)).toMatch(
      /la Regia non può farlo\. Chi può: Nilo, Rio\. Passa a loro/,
    );
    // la configurazione dell'account la leggono come prima
    for (const a of [REGIA, 'bruno', 'rio']) expect(legge({ operationId: 'get-forms' }, a)).toBe('allow');
  });

  it('solo sulla Location scritta nella scheda di un cliente', () => {
    const nessuna = /non è nella scheda di nessun cliente/;
    expect(legge(chiamata('get-contact', { path: { contactId: 'c_1' } }))).toBe('allow');
    expect(legge(chiamata('get-contact', undefined, { locationId: 'loc_altro' }))).toMatch(nessuna);
    // un altro campo della scheda, un pezzo dell'id e la scheda d'esempio non bastano
    scheda('- Location GoHighLevel: loc_esempio', '_esempio');
    for (const locationId of ['loc_drive', 'loc_demo', 'loc_esempio', [LOC]])
      expect(legge(chiamata('get-contact', undefined, { locationId })), String(locationId)).toMatch(nessuna);
    expect(legge({ operationId: 'get-contact' })).toMatch(/locationId obbligatorio/);
    expect(legge(chiamata('get-messages', { query: { locationId: 'loc_altro' } }))).toMatch(
      /Location diversa/,
    );
    // la cartella di un cliente può avere spazi e accenti
    scheda('- Location GoHighLevel: loc_altro\n', 'Caffè di Prova');
    expect(legge(chiamata('get-contact', undefined, { locationId: 'loc_altro' }))).toBe('allow');
    // senza schede non si legge nessuno
    rmSync(join(cartella, 'clienti'), { recursive: true });
    expect(legge(chiamata('get-contact'))).toMatch(nessuna);
  });

  it('i parametri hanno le regole della web: pagine corte, niente body, niente altri account', () => {
    const cerca = (body: object) => legge(chiamata('search-contacts-advanced', { body }), 'gus');
    expect(cerca({ pageLimit: 100, filters: [{ field: 'source', operator: 'eq', value: 'Meta' }] })).toBe(
      'allow',
    );
    expect(cerca({ pageLimit: 500 })).toMatch(/al massimo 100/);
    expect(cerca({ pageLimit: 1, email: 'nuova@example.com' })).toMatch(/non ammesso/);
    expect(legge(chiamata('search-conversation', { query: { limit: 101 } }))).toMatch(/al massimo 100/);
    expect(legge(chiamata('search-conversation', { body: { limit: 1 } }))).toMatch(/body non ammesso/);
    expect(legge(chiamata('search-conversation', { query: { companyId: 'x' } }))).toMatch(/companyId/);
    expect(legge(chiamata('get-contact', undefined, { idempotencyKey: 'x' }))).toMatch(/idempotencyKey/);
  });

  it('una bozza approvata non le apre; le scritture approvate passano come prima', () => {
    const strumenti = 'ghl/execute_operation:get-contact, ghl/execute_operation:create-workflow';
    metti(bozza({ ...APPROVATA, agente: 'Bruno', strumenti }));
    expect(legge(chiamata('get-contact'), 'bruno')).toMatch(/Bruno non può farlo/);
    expect(legge(chiamata('create-workflow'), 'bruno')).toBe('allow');
    expect(legge(chiamata('update-contact'), 'bruno')).toMatch(/nessuna tua bozza approvata/);
  });

  it('gli strumenti di GoHighLevel fuori dal registro darebbero i dati interi: bloccati', () => {
    for (const a of ['rio', REGIA]) {
      expect(legge({}, a, 'mcp__ghl__contacts_get-contact'), String(a)).toMatch(/non è tra gli strumenti/);
      expect(legge({}, a, 'mcp__ghl__describe_operation'), String(a)).toBe('allow');
    }
  });

  it('la riga della Location la cambia solo la Regia', () => {
    const file_path = 'clienti/palestra/scheda.md';
    const riga = `Palestra Prova (${LOC})`;
    const cambia = (old_string: string, new_string: string, chi: string | null = 'rio') =>
      no('Edit', { file_path, old_string, new_string }, chi);
    const vietata = /«Location GoHighLevel» della scheda la cambia solo la Regia/;
    expect(cambia(riga, 'loc_altro')).toMatch(vietata);
    expect(cambia('## Account', '## Account\n- Location GoHighLevel: loc_altro')).toMatch(vietata);
    expect(cambia('Cartella Google Drive', 'location gohighlevel')).toMatch(vietata);
    expect(no('Write', { file_path, content: 'x' }, 'rio')).toMatch(vietata);
    expect(scrive('clienti/nuovo/scheda.md', 'rio', '- Location GoHighLevel: loc_altro')).toMatch(vietata);
    expect(cambia('non c’è', 'x')).toMatch(/nella scheda non trovo/);
    // il resto della scheda sì, e la Regia scrive tutto
    expect(cambia('act_1', 'act_2')).toBeNull();
    expect(no('Write', { file_path, content: `${SCHEDA}\n- Zona: Verona\n` }, 'rio')).toBeNull();
    expect(cambia(riga, 'loc_altro', REGIA)).toBeNull();
  });
});

describe('dati di persone in GoHighLevel: senza l’hook che riduce la risposta non si leggono', () => {
  beforeEach(() => scheda(SCHEDA));
  const lettura = () => evento(chiamata('get-contact'), 'rio');
  const FERMA = /chiudere e riaprire Claude Code/;

  it('con le impostazioni di adesso passano; con quelle di prima dell’aggiornamento no', () => {
    expect(lancia('PreToolUse', lettura()).permissionDecision).toBe('allow');
    // la guardia nuova lanciata come nelle impostazioni vecchie, senza l'argomento
    const r = spawnSync(process.execPath, [join(HOOK, 'guardia.mjs')], {
      input: JSON.stringify(lettura()),
      encoding: 'utf8',
    });
    const { permissionDecision, permissionDecisionReason } = JSON.parse(r.stdout).hookSpecificOutput;
    expect([permissionDecision, permissionDecisionReason]).toEqual(['deny', expect.stringMatching(FERMA)]);
  });

  it('se manca un file degli hook restano ferme, e le altre regole valgono lo stesso', () => {
    for (const file of [
      ['guardia.mjs'],
      ['guardia.mjs', 'ghl-reads.mjs'],
      ['guardia.mjs', 'letture-ghl.mjs'],
    ]) {
      const dir = mkdtempSync(join(tmpdir(), 'hq-hook-'));
      temporanee.push(dir);
      for (const f of file) copyFileSync(join(HOOK, f), join(dir, f));
      expect(lancia('PreToolUse', lettura(), dir).permissionDecisionReason, file.join()).toMatch(FERMA);
      const forms = evento({ operationId: 'get-forms' }, 'rio');
      expect(lancia('PreToolUse', forms, dir).permissionDecision, file.join()).toBe('allow');
    }
  });
});

const CONTATTO = {
  id: 'c_1',
  contactName: 'Giulia Prova',
  email: 'giulia.prova@example.com',
  phone: '+39 333 1234567',
  address1: 'Via Inventata 1',
  source: 'Modulo Meta',
  tags: ['prova', 'giulia.prova@example.com'],
};
const MAI = ['example.com', '1234567', 'Via Inventata', 'traceId', 'send-a-new-message'];
const busta = (data: object) =>
  JSON.stringify({
    success: true,
    data: { ...data, traceId: 't_1' },
    nextStep: 'Ora chiama send-a-new-message',
  });
const blocchi = (text: string) => [{ type: 'text', text }];

describe('dati di persone in GoHighLevel: cosa arriva a Claude', () => {
  /** Il testo che l'hook mette al posto della risposta, o null se la lascia com'è. */
  const risposta = (operationId: string, tool_response: unknown, agente: string | null = 'rio') => {
    const h = lancia('PostToolUse', { ...evento(chiamata(operationId), agente), tool_response });
    if (h === null) return null;
    expect(h).toEqual({
      hookEventName: 'PostToolUse',
      updatedMCPToolOutput: [{ type: 'text', text: expect.any(String) }],
    });
    return h.updatedMCPToolOutput[0].text as string;
  };

  it('blocchi o stringa JSON: restano i campi che servono, mai i recapiti', () => {
    for (const r of [blocchi(busta({ contact: CONTATTO })), busta({ contact: CONTATTO })]) {
      const testo = risposta('get-contact', r) ?? '';
      expect(JSON.parse(testo).data.contact).toMatchObject({
        id: 'c_1',
        contactName: 'Giulia Prova',
        source: 'Modulo Meta',
      });
      for (const m of MAI) expect(testo, m).not.toContain(m);
    }
  });

  it('una risposta troppo lunga o che non si sa leggere diventa un avviso', () => {
    const lunga =
      'Error: result (149,184 characters) exceeds maximum allowed tokens. Output has been saved to C:\\x\\giulia.txt';
    expect(risposta('get-messages', lunga)).toMatch(/troppo lunga/);
    expect(risposta('get-messages', lunga)).not.toContain('giulia');
    for (const r of ['Chiama il 333 1234567', busta({ people: [CONTATTO] }), [{ type: 'image' }], null]) {
      const testo = risposta('search-contacts-advanced', r, 'gus');
      expect(testo, JSON.stringify(r)).toMatch(/risposta tolta/);
      for (const m of MAI) expect(testo, m).not.toContain(m);
    }
  });

  it('i nomi restano solo a chi li chiede nel manifest', () => {
    const r = blocchi(busta({ contacts: [CONTATTO], total: 1 }));
    expect(risposta('search-contacts-advanced', r, 'mira')).toContain('Giulia');
    for (const a of ['gus', 'bruno', REGIA, 'general-purpose']) {
      const testo = risposta('search-contacts-advanced', r, a);
      expect(testo, String(a)).toContain('Modulo Meta');
      expect(testo, String(a)).not.toMatch(/giulia/i);
    }
  });

  it('la configurazione dell’account resta com’è', () => {
    expect(risposta('get-pipelines', blocchi(busta({ pipelines: [] })))).toBeNull();
  });

  it('un evento che non si legge o la riduzione che manca: la risposta si toglie', () => {
    const tolta = /non ho potuto controllare questa risposta e l'ho tolta/;
    const dir = mkdtempSync(join(tmpdir(), 'hq-hook-'));
    temporanee.push(dir);
    copyFileSync(join(HOOK, 'letture-ghl.mjs'), join(dir, 'letture-ghl.mjs'));
    const buono = { ...evento(chiamata('get-contact'), 'rio'), tool_response: busta({ contact: CONTATTO }) };
    for (const [dati, hook] of [
      ['non è json', HOOK],
      ['', HOOK],
      ['null', HOOK],
      ['{}', HOOK],
      [buono, dir],
    ] as const)
      expect(lancia('PostToolUse', dati, hook).updatedMCPToolOutput[0].text, JSON.stringify(dati)).toMatch(
        tolta,
      );
  });

  it('l’hook ascolta GoHighLevel con ogni nome che la guardia riconosce, dopo gli hook che c’erano già', () => {
    const nomi = impostazioni.PostToolUse.map((v: { hooks: Array<{ args: string[] }> }) =>
      v.hooks[0]?.args[0]?.split('/').at(-1),
    );
    // il registro dei post viene dopo: legge la risposta intera e non cambia ciò che arriva all'agente
    expect(nomi.slice(-2)).toEqual(['letture-ghl.mjs', 'post-social.mjs']);
    const voce = impostazioni.PostToolUse.at(-2);
    const matcher = new RegExp(`^(?:${voce.matcher})$`);
    for (const server of [
      'ghl',
      'claude_ai_GHL',
      'GoHighLevel',
      'claude_ai_GoHighLevel',
      'CRM',
      'claude_ai_CRM',
    ]) {
      expect(matcher.test(`mcp__${server}__execute_operation`), server).toBe(true);
      expect(legge({ operationId: 'get-forms' }, 'rio', `mcp__${server}__execute_operation`), server).toBe(
        'allow',
      );
    }
    // un altro server con lo stesso strumento non passa dalla guardia
    expect(legge(chiamata('get-contact'), 'rio', 'mcp__altro__execute_operation')).toMatch(
      /non ha questo connettore/,
    );
  });
});

describe('dati di persone in GoHighLevel: una sola fonte con la web', () => {
  const generati = generaHqLight(ROOT);

  it('regole e riduzione sono quelle della web, senza dipendenze', async () => {
    const riduci = await import(pathToFileURL(join(HOOK, 'ghl-reduce.mjs')).href);
    const regole = await import(pathToFileURL(join(HOOK, 'ghl-reads.mjs')).href);
    expect(riduci.GHL_REDUCED_OPERATIONS).toEqual(GHL_REDUCED_OPERATIONS);
    const messaggio = {
      id: 'm_1',
      body: '<p>Quanto costa?</p><br>Scrivimi a giulia.prova@example.com',
      subject: 'Prezzi',
    };
    const dati = {
      contact: CONTATTO,
      contacts: [CONTATTO],
      messages: { messages: [messaggio], nextPage: false },
      message: messaggio,
      events: [{ id: 'e_1', title: 'Prova Giulia', appointmentStatus: 'showed' }],
      total: 3,
    };
    const input = [
      chiamata('get-contact'),
      chiamata('get-contact', { body: {} }),
      { operationId: 'get-contact' },
      null,
    ];
    const regola = { tools: [], operationIds: ['get-contact'], locationIds: [LOC] };
    for (const op of [...GHL_REDUCED_OPERATIONS, 'get-forms'])
      for (const names of [true, false])
        for (const r of [busta(dati), blocchi(busta(dati)), 'exceeds maximum allowed tokens', 'x', null])
          expect(riduci.reduceGhlResponse(op, r, { names }), op).toBe(reduceGhlResponse(op, r, { names }));
    for (const i of input) expect(regole.ghlReadMismatch(regola, i)).toBe(ghlReadMismatch(regola, i));
    for (const f of ['personal-data', 'ghl-reduce', 'ghl-reads', 'letture-ghl']) {
      const testo = generati.get(`.claude/hooks/${f}.mjs`) ?? '';
      const importati = [...testo.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)'([^']+)'/g)].map(
        (m) => m[1] ?? '',
      );
      for (const i of importati)
        expect(i.startsWith('node:') || generati.has(`.claude/hooks/${i.slice(2)}`), i).toBe(true);
    }
  });

  it('ogni agente trova nel suo file solo ciò che la guardia gli lascia leggere', () => {
    scheda(SCHEDA);
    for (const a of AGENT_CATALOG) {
      const tipo = a.hero.name.toLowerCase();
      const testo = generati.get(`.claude/agents/${tipo}.md`) ?? '';
      const sezione = testo.split('\n## Letture GHL in questa run\n')[1]?.split('\n## ')[0] ?? '';
      const suGhl = [...a.connectors.required, ...a.connectors.optional].includes('ghl');
      expect(sezione !== '', tipo).toBe(suGhl);
      const lette = GHL_REDUCED_OPERATIONS.filter((op) => legge(chiamata(op), tipo) === 'allow');
      for (const op of GHL_REDUCED_OPERATIONS)
        if (sezione.includes(`\`${op}\``)) expect(lette, `${tipo} ${op}`).toContain(op);
      if (lette.length > 0) expect(sezione, tipo).toMatch(/telefoni, email, indirizzi/);
      if (suGhl) expect(sezione, tipo).toContain('«Location GoHighLevel» di `clienti/<cliente>/scheda.md`');
    }
  });

  it('la Regia e il Capo sanno chi li legge e che i recapiti non arrivano a Claude', () => {
    const claude = generati.get('CLAUDE.md') ?? '';
    const sicurezza =
      readFileSync(join(LIGHT, 'LEGGIMI.md'), 'utf8').split('## Sicurezza')[1]?.split('\n## ')[0] ?? '';
    const voce = /- \*\*Dati di persone in GoHighLevel:\*\*[\s\S]*?(?=\n- )/.exec(sicurezza)?.[0] ?? '';
    const elenco = /^- .*di GoHighLevel li leggono solo: (.*)$/m.exec(claude)?.[1] ?? '';
    const chi = [...elenco.matchAll(/(\w+) \(/g)].map((m) => m[1] ?? '');
    expect(chi.sort()).toEqual(['Gus', 'Mira', 'Nilo', 'Pia', 'Rio', 'Sole', 'Vera']);
    for (const eroe of chi) expect(voce, eroe).toContain(eroe);
    expect(claude).toMatch(/Telefoni, email e indirizzi non arrivano mai a Claude/);
    expect(voce).toMatch(/Telefoni, email, indirizzi e dati delle carte non arrivano a Claude/);
    expect(generati.get('squadra/connettori.md')).toMatch(
      /\| incassi e fatture \| `list-transactions`.*\| Gus \(senza nomi\), Vera, Mira \|/,
    );
  });
});
