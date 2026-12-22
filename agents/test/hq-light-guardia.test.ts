import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generaHqLight, MATCHER_GUARDIA } from '../../scripts/hq-light/genera.ts';

/**
 * La guardia della light sui file (decisione 545): dove si scrive, chi approva una bozza e cosa resta fermo dopo l'ok.
 * Gira sul disco vero, in una cartella temporanea: percorsi strani e collegamenti si provano come li vede Claude Code.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WINDOWS = process.platform === 'win32';

type Esito = {
  hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
} | null;
let decidi: (evento: unknown) => Esito;
let cartella = '';
const temporanee: string[] = [];
const progetto = process.env.CLAUDE_PROJECT_DIR;
beforeAll(async () => {
  delete process.env.CLAUDE_PROJECT_DIR;
  const file = join(ROOT, 'hq-light', '.claude', 'hooks', 'guardia.mjs');
  decidi = (await import(pathToFileURL(file).href)).decidi;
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
    for (const t of ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Bash', 'mcp__x__y'])
      expect(vede.test(t)).toBe(true);
    const { deny } = JSON.parse(generaHqLight(ROOT).get('.claude/settings.json') ?? '{}').permissions;
    for (const f of ['.claude/**', 'CLAUDE.md', 'AVVIO.md', 'avvia-squadra.mjs', 'avvia.cmd', 'squadra/**'])
      expect(deny).toContain(`Edit(./${f})`);
  });
});
