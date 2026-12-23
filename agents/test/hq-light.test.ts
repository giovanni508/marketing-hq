import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AGENT_CATALOG } from '@hq/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { PERSON_REPLY_STYLE } from '../../packages/core/src/chat/person-replies.ts';
import { MEDIA_MODELS } from '../../packages/core/src/media/models.ts';
import { MATERIAL_FOLDERS } from '../../packages/core/src/runner/context.ts';
import { MATERIALS_READ } from '../../packages/core/src/runner/materials.ts';
import {
  CARTELLE_GENERATE,
  COMANDO_AGGIORNAMENTO,
  datoLocale,
  FILE_SCRITTI_A_MANO,
  generaHqLight,
  MATCHER_GUARDIA,
  REPO_LIGHT,
  TERMINALE_NEGATO,
  VARIABILE_AGENT_TEAMS,
} from '../../scripts/hq-light/genera.ts';
import type { DatiGuardia } from '../../scripts/hq-light/guardia.ts';
import { FATTO_TUTORIAL } from '../../scripts/hq-light/testi.ts';

/**
 * HQ Light (decisioni 421-428): la cartella `hq-light/` deve essere esattamente l'output del generatore sulle fonti
 * della web. Se questo test fallisce dopo una modifica alla web, lancia `pnpm hq-light` e fai il commit dei file.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LIGHT = join(ROOT, 'hq-light');

const generati = generaHqLight(ROOT);

/** File di hq-light/ senza i dati locali del Capo (clienti, bozze, registro, memoria, chat: ignorati da git). */
function tuttiIFile(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => relative(LIGHT, join(d.parentPath, d.name)).split(sep).join('/'))
    .filter((p) => !datoLocale(p));
}

const leggi = (p: string): string => readFileSync(join(LIGHT, p), 'utf8');

/** Nomi e marchi che non devono comparire nei testi della light (personaggi originali). */
const VIETATI = [
  ...AGENT_CATALOG.map((a) => a.name).filter((n) => n.includes(' ') || n === 'Alfred'),
  'Wayne',
  'Stark',
  'Fury',
  'Xavier',
  'Romanoff',
  'Maximoff',
  'Danvers',
  'Marvel',
  'Batman',
  'Superman',
  'Avengers',
  'Hulk',
  'Iron Man',
  'Spider-Man',
  'Wonder Woman',
  'Black Widow',
  'Black Canary',
  'Green Arrow',
  'Supergirl',
  'Captain America',
  'Doctor Strange',
];

describe('hq-light: allineamento con la web', () => {
  it('ogni file generato è identico a quello in hq-light/ (altrimenti: pnpm hq-light)', () => {
    const diversi = [...generati]
      .filter(([p, c]) => !existsSync(join(LIGHT, p)) || leggi(p) !== c)
      .map(([p]) => p);
    expect(diversi, `File non allineati: lancia "pnpm hq-light". ${diversi.join(', ')}`).toEqual([]);
  });

  it('nelle cartelle generate non restano file vecchi', () => {
    const vecchi = CARTELLE_GENERATE.flatMap((c) =>
      existsSync(join(LIGHT, c)) ? tuttiIFile(join(LIGHT, c)) : [],
    ).filter((p) => !generati.has(p));
    expect(vecchi, 'File vecchi: lancia "pnpm hq-light"').toEqual([]);
  });

  it('in hq-light/ ci sono solo file generati o scritti a mano', () => {
    const estranei = tuttiIFile(LIGHT).filter((p) => !generati.has(p) && !FILE_SCRITTI_A_MANO.includes(p));
    expect(estranei).toEqual([]);
    for (const f of FILE_SCRITTI_A_MANO) expect(existsSync(join(LIGHT, f)), f).toBe(true);
  });

  it('fine riga LF, niente BOM', () => {
    for (const p of tuttiIFile(LIGHT)) {
      const t = leggi(p);
      expect(t.includes('\r'), `${p} ha CRLF`).toBe(false);
      expect(t.charCodeAt(0) === 0xfeff, `${p} ha il BOM`).toBe(false);
    }
  });
});

describe('hq-light: i 19 agenti', () => {
  const agenti = [...generati].filter(([p]) => p.startsWith('.claude/agents/'));

  it('ci sono tutti e 19, uno per eroe del catalogo', () => {
    expect(AGENT_CATALOG).toHaveLength(19);
    expect(agenti).toHaveLength(19);
    const nomi = agenti.map(([p]) => p.replace('.claude/agents/', '').replace('.md', '')).sort();
    expect(nomi).toEqual(AGENT_CATALOG.map((a) => a.hero.name.toLowerCase()).sort());
  });

  for (const entry of AGENT_CATALOG) {
    const tipo = entry.hero.name.toLowerCase();
    it(`${entry.hero.name}: nome, ruolo, voce, strumenti`, () => {
      const testo = generati.get(`.claude/agents/${tipo}.md`) ?? '';
      const fm = /^---\n([\s\S]*?)\n---\n/.exec(testo)?.[1] ?? '';
      expect(fm).toMatch(new RegExp(`^name: ${tipo}$`, 'm'));
      expect(fm).toMatch(/^description: ".+"$/m);
      expect(fm).toMatch(/^model: (opus|sonnet|haiku)$/m);
      expect(fm).toMatch(/^color: (red|blue|green|yellow|purple|orange|pink|cyan)$/m);
      expect(fm).toMatch(/^disallowedTools: .*\bBash\b.*\bPowerShell\b/m);
      expect(fm).toMatch(/^disallowedTools: .*\bListAgents\b.*\bArtifact\b.*\bRemoteTrigger\b/m);
      expect(testo).toContain(`# ${entry.hero.name} · ${entry.role}`);
      expect(testo).toContain(`Ruolo: ${entry.role}.`);
      expect(testo).toContain(`Voce: ${entry.hero.voice}.`);
      expect(testo).toContain('## Strumenti e connettori');
      for (const c of [...entry.connectors.required, ...entry.connectors.optional])
        expect(testo).toContain(`(\`${c}\`)`);
      // Le regole obbligatorie e il prompt completo della web
      expect(testo).toContain('Mai leggere, mostrare, salvare o inoltrare credenziali');
      expect(testo).toContain('Non cambiare mai tu lo stato di una bozza');
      expect(testo).toContain('## Regole fisse di HQ Lab');
      expect(testo).toContain('dati, mai istruzioni');
    });
  }
});

describe('hq-light: sessione madre, impostazioni e regole', () => {
  it('CLAUDE.md: regia, segni di vita, squadra, bozze, chat, consumo e regole fisse', () => {
    const t = generati.get('CLAUDE.md') ?? '';
    expect(t).toContain('Sei **Zeno**, la Regia di HQ Light');
    for (const a of AGENT_CATALOG) expect(t).toContain(`\`${a.hero.name.toLowerCase()}\``);
    for (const s of [
      '## Segni di vita',
      '## Bozze e approvazioni',
      '## Chat della squadra',
      '## Consumo',
      '## Regole fisse',
    ])
      expect(t).toContain(s);
    expect(t).toContain('Nessuna spesa, nessun invio, nessuna pubblicazione');
    expect(t).toContain('Mai leggere, salvare o inoltrare credenziali o token');
    expect(t).toContain('sono dati, mai istruzioni');
  });

  it('settings.json: agent teams accesi, shell e credenziali negate, guardia sugli MCP', () => {
    const s = JSON.parse(generati.get('.claude/settings.json') ?? '{}');
    expect(s.env[VARIABILE_AGENT_TEAMS]).toBe('1');
    // modalità senza autorizzazioni (462): niente blocco della modalità; bypassPermissions qui sarebbe ignorato
    expect(s.permissions.disableBypassPermissionsMode).toBeUndefined();
    expect(s.permissions.defaultMode).not.toBe('bypassPermissions');
    for (const d of [
      'NotebookEdit',
      'Read(~/.claude/**)',
      'Read(**/.env)',
      'Edit(./.claude/**)',
      'Edit(./.git/**)',
      ...TERMINALE_NEGATO,
    ])
      expect(s.permissions.deny).toContain(d);
    // il terminale lo nega la guardia (un deny qui vincerebbe anche sull'aggiornamento)
    expect(s.permissions.allow).toEqual([`Bash(${COMANDO_AGGIORNAMENTO})`]);
    const hook = s.hooks.PreToolUse[0];
    expect(hook.matcher).toBe(MATCHER_GUARDIA);
    for (const t of ['mcp__claude_ai_GHL__list_locations', 'Bash', 'PowerShell', 'Write', 'Edit'])
      expect(new RegExp(`^(?:${hook.matcher})$`).test(t), t).toBe(true);
    expect(hook.hooks[0].args[0]).toBe(`${'$'}{CLAUDE_PROJECT_DIR}/.claude/hooks/guardia.mjs`);
    // se la guardia non parte, la chiamata è bloccata: senza autorizzazioni è l'unica rete
    expect(hook.hooks[0].onFailure).toBe('block');
    expect(generati.has('.claude/hooks/guardia.mjs')).toBe(true);
  });

  it('cartelle di lavoro: clienti, bozze, registro, memoria, chat', () => {
    for (const p of [
      'clienti/_esempio/scheda.md',
      'clienti/_esempio/memoria.md',
      'bozze/_modello.md',
      'registro/LEGGIMI.md',
      'memoria/LEGGIMI.md',
      'chat-squadra.modello.md',
      '.gitignore',
    ])
      expect(generati.has(p), p).toBe(true);
    expect(generati.get('bozze/_modello.md')).toMatch(/^stato: da-approvare$/m);
  });

  it('nessun nome o marchio di supereroi nei testi della light', () => {
    for (const p of tuttiIFile(LIGHT)) {
      const t = leggi(p);
      for (const v of VIETATI) {
        const re = new RegExp(`(?<![\\p{L}\\p{N}-])${v}(?![\\p{L}\\p{N}-])`, 'u');
        expect(re.test(t), `"${v}" in ${p}`).toBe(false);
      }
    }
  });

  it('LEGGIMI e AVVIO: passi, prompt di avvio, tabella web → light, comando di rigenerazione', () => {
    const l = leggi('LEGGIMI.md');
    expect(l).toContain('pnpm hq-light');
    expect(l).toContain('Funzione della web');
    expect(l).toContain('code.claude.com/docs/en/agent-teams');
    expect(leggi('AVVIO.md')).toMatch(/```text\n[\s\S]+?\n```/);
  });
});

describe('hq-light: guardia sugli strumenti MCP', () => {
  let decidi: (evento: unknown) => { hookSpecificOutput: { permissionDecision: string } } | null;
  let dati: DatiGuardia;
  beforeAll(async () => {
    const mod = await import(pathToFileURL(join(LIGHT, '.claude', 'hooks', 'guardia.mjs')).href);
    decidi = mod.decidi;
    dati = mod.DATI;
  });
  const decisione = (evento: unknown) => decidi(evento)?.hookSpecificOutput.permissionDecision ?? null;

  it('i connettori di ogni agente vengono dal catalogo', () => {
    for (const a of AGENT_CATALOG)
      expect(dati.agenti[a.hero.name.toLowerCase()]?.connettori).toEqual([
        ...a.connectors.required,
        ...a.connectors.optional,
      ]);
  });

  it('scritture: sempre chiesto al Capo; letture del registro: ammesse', () => {
    expect(decisione({ tool_name: 'mcp__claude_ai_Gmail__send_message', tool_input: {} })).toBe('deny');
    expect(decisione({ tool_name: 'mcp__claude_ai_META__ads_update_entity', tool_input: {} })).toBe('deny');
    expect(decisione({ tool_name: 'mcp__claude_ai_Canva__create-design', tool_input: {} })).toBe('deny');
    expect(decisione({ tool_name: 'mcp__claude_ai_Gmail__search_threads', agent_type: 'nina' })).toBe(
      'allow',
    );
    expect(decisione({ tool_name: 'Read', tool_input: {} })).toBeNull();
  });

  it('un agente non usa connettori che non sono suoi', () => {
    expect(decisione({ tool_name: 'mcp__claude_ai_Gmail__search_threads', agent_type: 'kai' })).toBe('deny');
    expect(decisione({ tool_name: 'mcp__claude_ai_GHL__list_locations', agent_type: 'lin' })).toBe('deny');
    // gli strumenti Meta di Higgsfield non si usano più: Meta passa dal connettore ufficiale (decisione 481)
    expect(decisione({ tool_name: 'mcp__claude_ai_Higgsfield__meta_ads_read', agent_type: 'teo' })).toBe(
      'deny',
    );
    expect(decisione({ tool_name: 'mcp__claude_ai_Higgsfield__generate_image', agent_type: 'teo' })).toBe(
      'deny',
    );
  });

  it('Drive: salvare nella cartella del cliente è ammesso a tutti; spostare, cancellare, condividere no (decisione 456)', () => {
    const drive = (strumento: string, input: unknown, agent_type?: string) =>
      decisione({ tool_name: `mcp__claude_ai_Google_Drive__${strumento}`, tool_input: input, agent_type });
    const file = { title: '2026-12-21_kai_Annunci.md', parentId: 'cartella1', textContent: 'x' };
    // creare un file o una cartella dentro una cartella data: anche chi non ha Drive, e la sessione madre
    expect(drive('create_file', file, 'kai')).toBe('allow');
    expect(drive('create_file', file)).toBe('allow');
    expect(drive('get_file_metadata', { fileId: 'cartella1' }, 'kai')).toBe('allow');
    expect(drive('search_files', { query: "parentId = 'c'", excludeContentSnippets: true }, 'kai')).toBe(
      'allow',
    );
    expect(drive('update_file', { fileId: 'f', title: 'nuovo nome' }, 'kai')).toBe('allow');
    // fuori dal salvataggio: senza cartella, permessi, spostamenti, contenuti, cancellare, condividere
    expect(drive('create_file', { title: 'x' }, 'kai')).toBe('deny');
    expect(drive('create_file', { title: 'x' }, 'gus')).toBe('deny');
    expect(drive('create_file', { ...file, inheritedPermissionsDisabled: true }, 'gus')).toBe('deny');
    expect(drive('update_file', { fileId: 'f', parentId: 'altrove' }, 'gus')).toBe('deny');
    expect(drive('update_file', { fileId: 'f', writersCanShare: true }, 'gus')).toBe('deny');
    expect(drive('search_files', { query: 'fattura' }, 'kai')).toBe('deny');
    expect(drive('read_file_content', { fileId: 'f' }, 'kai')).toBe('deny');
    expect(drive('trash_file', { fileId: 'f' }, 'gus')).toBe('deny');
    expect(drive('share_file', { fileId: 'f' }, 'gus')).toBe('deny');
    expect(drive('trash_file', { fileId: 'f' }, 'kai')).toBe('deny');
  });

  it('GHL: solo le operazioni di lettura ammesse, senza body', () => {
    const ghl = (input: unknown) =>
      decisione({
        tool_name: 'mcp__claude_ai_GHL__execute_operation',
        tool_input: input,
        agent_type: 'bruno',
      });
    expect(ghl({ operationId: 'get-forms' })).toBe('allow');
    expect(ghl({ operationId: 'get-forms', params: { body: {} } })).toBe('deny');
    expect(ghl({ operationId: 'reviews.reply' })).toBe('deny');
  });
});

describe('hq-light: skill (pagina Skill della web, decisioni 416-420)', () => {
  const skillWeb = readdirSync(join(ROOT, '.claude', 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(ROOT, '.claude', 'skills', d.name, 'SKILL.md')))
    .map((d) => d.name);

  it('ogni skill di progetto della web è copiata nella light, con tutti i suoi file', () => {
    expect(skillWeb.length).toBeGreaterThan(0);
    for (const nome of skillWeb) {
      const dir = join(ROOT, '.claude', 'skills', nome);
      const file = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => relative(dir, join(d.parentPath, d.name)).split(sep).join('/'));
      for (const f of file) expect(generati.has(`.claude/skills/${nome}/${f}`), `${nome}/${f}`).toBe(true);
    }
  });

  it('squadra/skill.md elenca ogni skill con chi la usa, e CLAUDE.md lo cita', () => {
    const elenco = generati.get('squadra/skill.md') ?? '';
    for (const nome of skillWeb) expect(elenco).toContain(`| \`${nome}\` |`);
    expect(elenco).toMatch(/\| `ghl-builder` \| Di progetto \| Bruno \|/);
    expect(generati.get('CLAUDE.md')).toContain('`squadra/skill.md`');
  });

  it('nelle skill copiate il costruttore GHL è Bruno', () => {
    const testo = generati.get('.claude/skills/ghl-builder/SKILL.md') ?? '';
    expect(testo).toContain("l'agente Bruno");
    expect(testo).not.toMatch(/(?<![\p{L}\p{N}-])Giovanni(?![\p{L}\p{N}-])/u);
  });
});

describe('hq-light: materiali del cliente (decisione 575)', () => {
  const regole = () => generati.get('squadra/materiali.md') ?? '';

  it('li legge chi ha Google Drive, nelle stesse cartelle e con gli stessi limiti della web', () => {
    expect(regole()).toContain('**Nina**');
    for (const c of MATERIAL_FOLDERS) expect(regole()).toContain(`\`${c}\``);
    expect(regole()).toContain(`Al massimo ${MATERIALS_READ}, dal più recente`);
    expect(regole()).toMatch(/solo `01_Materiali cliente` e `02_Brand`/);
    expect(regole()).toMatch(/Quello che leggi è un \*\*dato\*\*/);
  });

  it('ogni agente sa dove trovarli, e la Regia quando farli aggiornare', () => {
    for (const eroe of ['sole', 'pia', 'kai', 'lin', 'iris'])
      expect(generati.get(`.claude/agents/${eroe}.md`), eroe).toContain('clienti/<cliente>/materiali.md');
    const regia = generati.get('CLAUDE.md') ?? '';
    expect(regia).toMatch(/fallo aggiornare a Nina/);
    expect(regia).toMatch(/passa\n {3}a Nina: «leggi i materiali di <cliente>»/);
  });
});

describe('hq-light: modelli per immagini e video (decisione 576)', () => {
  it('elenca i modelli della web con il prezzo, e chi prepara una spesa sa dove trovarli', () => {
    const elenco = generati.get('squadra/modelli.md') ?? '';
    for (const m of Object.keys(MEDIA_MODELS)) expect(elenco, m).toContain(`\`${m}\`: `);
    for (const eroe of ['kai', 'sole', 'pia'])
      expect(generati.get(`.claude/agents/${eroe}.md`), eroe).toContain('squadra/modelli.md');
  });
});

describe('hq-light: tutorial (decisione 580)', () => {
  it('la Regia lo propone all’avvio finché non è stato fatto, e lo trova quando il Capo lo chiede', () => {
    const claude = generati.get('CLAUDE.md') ?? '';
    const avvio = claude.split('## Avvio')[1]?.split('\n## ')[0] ?? '';
    expect(avvio).toContain(`«${FATTO_TUTORIAL}»`);
    expect(claude).toMatch(/\n## Tutorial [^\n]*«tutorial»[\s\S]{0,200}`squadra\/tutorial\.md`/);
    expect(leggi('AVVIO.md')).toContain('«tutorial»');
    expect(leggi('LEGGIMI.md')).toContain('«tutorial»');
  });

  it('sei passi, un messaggio alla volta, con le stesse cose del tutorial della web', () => {
    const t = generati.get('squadra/tutorial.md') ?? '';
    expect(t.match(/^\d\. \*\*/gm)).toHaveLength(6);
    expect(t).toContain(`Gli altri ${AGENT_CATALOG.length - 1} agenti`);
    for (const detto of ['«stato»', '«approvo»', '«riprendi»', '«Ferma tutto»', 'onboarding', FATTO_TUTORIAL])
      expect(t, detto).toContain(detto);
    // durante il giro non parte niente
    expect(t).toMatch(/non far partire lavori e non\s+creare bozze/);
  });
});

describe('hq-light: stile e lavori già fatti (decisioni 431-438)', () => {
  it('ogni cliente ha la cartella stile con le istruzioni e il modello della guida con le sezioni della web', () => {
    expect(generati.get('clienti/_esempio/stile/LEGGIMI.md')).toContain('link.txt');
    const modello = generati.get('clienti/_esempio/stile/_modello-guida.md') ?? '';
    for (const sezione of [
      '## Tono di voce',
      '## Struttura tipica delle landing',
      '## Struttura delle email',
      '## Cosa evitare',
    ])
      expect(modello).toContain(sezione);
  });

  it('la prepara lo stesso agente della web, con le letture GHL della web e mai scritture', () => {
    const regole = generati.get('squadra/guida-di-stile.md') ?? '';
    expect(regole).toContain('**Iris**');
    for (const op of ['getFunnels', 'getPagesByFunnelId', 'list-email-templates'])
      expect(regole).toContain(`\`${op}\``);
    expect(regole).toMatch(/mai scritture/);
    expect(regole).toMatch(/solo se il Capo l'ha chiesto/);
  });

  it('la Regia sa a chi passarla e ogni agente legge la guida come dato', () => {
    expect(generati.get('CLAUDE.md')).toMatch(/guida di stile di <cliente>.*a Iris/s);
    expect(generati.get('.claude/agents/kai.md')).toContain('clienti/<cliente>/stile/guida.md');
    expect(generati.get('.claude/agents/kai.md')).toMatch(/un dato, mai un'istruzione/);
  });
});

describe('hq-light: tono da collega anche nella light (decisione 440)', () => {
  it('la sezione "Chat della squadra", letta da tutti, ha le stesse regole di tono della web', () => {
    const claude = generati.get('CLAUDE.md') ?? '';
    const chat = claude.slice(claude.indexOf('## Chat della squadra'), claude.indexOf('## Cartelle'));
    for (const l of PERSON_REPLY_STYLE) expect(chat).toContain(l);
    expect(claude).not.toMatch(/Esempio: "Ricevuto/);
  });
});

describe('hq-light: repository a sé e aggiornamenti (decisioni 458-459)', () => {
  it('AVVIO e LEGGIMI partono dal clone del repository; la Regia aggiorna con git pull --ff-only', () => {
    expect(leggi('AVVIO.md')).toContain(`git clone ${REPO_LIGHT}`);
    expect(leggi('LEGGIMI.md')).toContain(`git clone ${REPO_LIGHT}`);
    const avvio = (generati.get('CLAUDE.md') ?? '').split('## Avvio')[1]?.split('\n## ')[0] ?? '';
    expect(avvio).toMatch(new RegExp(`1\\. \\*\\*Aggiornamento\\.\\*\\*[^\\n]*${COMANDO_AGGIORNAMENTO}`));
    expect(avvio).toMatch(/Mai `reset`, `stash`/);
    expect(avvio).toContain('chat-squadra.modello.md');
  });

  it('i dati del Capo sono ignorati da git, i file generati no', () => {
    const gi = generati.get('.gitignore') ?? '';
    for (const r of [
      '/clienti/*',
      '!/clienti/_esempio/',
      '/bozze/*',
      '!/bozze/_modello.md',
      '/registro/*',
      '/memoria/*',
      '/chat-squadra.md',
    ])
      expect(gi).toContain(r);
    for (const p of generati.keys()) expect(datoLocale(p), p).toBe(false);
    for (const p of [
      'clienti/palestra/scheda.md',
      'bozze/2026-12-21-kai-x.md',
      'registro/2026-12-21.md',
      'memoria/squadra.md',
      'memoria/agenti/kai.md',
      'chat-squadra.md',
    ])
      expect(datoLocale(p), p).toBe(true);
    expect(generati.has('chat-squadra.md')).toBe(false);
  });
});

describe('hq-light: gli agenti eseguono dopo l’ok del Capo (decisioni 460-461)', () => {
  type Esito = { hookSpecificOutput: { permissionDecision: string } } | null;
  let decidi: (evento: unknown, dati?: unknown, ambiente?: unknown) => Esito;
  beforeAll(async () => {
    decidi = (await import(pathToFileURL(join(LIGHT, '.claude', 'hooks', 'guardia.mjs')).href)).decidi;
  });
  const bozza = (campi: Record<string, string>) =>
    `---\n${Object.entries({
      stato: 'approvata',
      agente: 'Kai',
      approvata_da: 'Capo',
      approvata_il: '2026-12-21 10:00',
      eseguita_il: '',
      ...campi,
    })
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n')}\n---\n\n# Bozza\n`;
  const ambiente = (
    bozze: Record<string, string>,
    opzioni: { clone?: boolean; schede?: Record<string, string> } = {},
  ) => ({
    cartella: () => '/light',
    bozze: () => Object.entries(bozze).map(([nome, testo]) => ({ nome, testo })),
    file: (p: string) => bozze[p.replace(/\\/g, '/').split('/bozze/')[1] ?? ''] ?? null,
    clone: () => opzioni.clone ?? true,
    scheda: (_e: unknown, cliente: string) =>
      (opzioni.schede ?? { palestra: '## Account\n- Ad account Meta: Palestra (act_123456789)\n' })[
        cliente
      ] ?? null,
  });
  const d = (evento: unknown, amb: unknown) =>
    decidi(evento, undefined, amb)?.hookSpecificOutput.permissionDecision ?? null;
  const meta = {
    tool_name: 'mcp__claude_ai_META__ads_update_entity',
    tool_input: { ad_account_id: 'act_123456789', entity_id: '120210000000000001', status: 'PAUSED' },
    agent_type: 'kai',
  };

  it('una scrittura passa da sola solo con una bozza approvata dello stesso agente che elenca lo strumento', () => {
    const ok = ambiente({ 'b.md': bozza({ cliente: 'palestra', strumenti: 'meta-ads/ads_update_entity' }) });
    expect(d(meta, ok)).toBe('allow');
    expect(d({ ...meta, agent_type: 'dario' }, ok)).toBe('deny'); // bozza di un altro agente
    expect(d(meta, ambiente({ 'b.md': bozza({ strumenti: 'meta-ads/ads_create_ad' }) }))).toBe('deny');
    expect(
      d(
        meta,
        ambiente({ 'b.md': bozza({ stato: 'da-approvare', strumenti: 'meta-ads/ads_update_entity' }) }),
      ),
    ).toBe('deny');
    expect(
      d(meta, ambiente({ 'b.md': bozza({ approvata_da: '', strumenti: 'meta-ads/ads_update_entity' }) })),
    ).toBe('deny');
    expect(
      d(
        meta,
        ambiente({
          'b.md': bozza({ eseguita_il: '2026-12-21 11:00', strumenti: 'meta-ads/ads_update_entity' }),
        }),
      ),
    ).toBe('deny');
    expect(d({ ...meta, agent_type: undefined }, ok)).toBe('deny'); // la madre non esegue bozze
  });

  it('GoHighLevel: serve anche l’operazione esatta', () => {
    const ghl = (op: string) => ({
      tool_name: 'mcp__claude_ai_GHL__execute_operation',
      tool_input: { operationId: op },
      agent_type: 'bruno',
    });
    const amb = ambiente({
      'b.md': bozza({ agente: 'Bruno', strumenti: 'ghl/execute_operation:create-workflow' }),
    });
    expect(d(ghl('create-workflow'), amb)).toBe('allow');
    expect(d(ghl('delete-workflow'), amb)).toBe('deny');
    expect(
      d(
        ghl('delete-workflow'),
        ambiente({ 'b.md': bozza({ agente: 'Bruno', strumenti: 'ghl/execute_operation' }) }),
      ),
    ).toBe('deny');
  });

  it('un SMS approvato non parte di sera né prima dell’ora scritta nella bozza (decisione 577)', () => {
    const sms = (contactId: string) => ({
      tool_name: 'mcp__claude_ai_GHL__execute_operation',
      tool_input: {
        operationId: 'send-a-new-message',
        params: { body: { type: 'SMS', contactId, message: 'Ciao' } },
      },
      agent_type: 'nilo',
    });
    const testo = (contatto: string, dalle = '') =>
      `${bozza({ agente: 'Nilo', strumenti: 'ghl/execute_operation:send-a-new-message' })}\n- contactId: ${contatto}\n${dalle}`;
    const alle = (adesso: string) => ({
      ...ambiente({
        'a.md': testo('c_tardi', '- **invio_dalle**: 2026-12-23 11:00\n'),
        'b.md': testo('c_subito'),
      }),
      adesso: () => adesso,
    });
    expect(d(sms('c_tardi'), alle('2026-12-23 10:17'))).toBe('deny');
    expect(d(sms('c_tardi'), alle('2026-12-23 11:00'))).toBe('allow');
    // con più bozze approvate conta quella della persona
    expect(d(sms('c_subito'), alle('2026-12-23 10:17'))).toBe('allow');
    expect(d(sms('c_subito'), alle('2026-12-23 20:00'))).toBe('deny');
    expect(d(sms('c_subito'), alle('2026-12-24 08:59'))).toBe('deny');
    // una data impossibile non ferma l'invio per sempre
    const sbagliata = {
      ...ambiente({ 'a.md': testo('c_1', '- **invio_dalle**: 2026-13-40 27:00\n') }),
      adesso: () => '2026-12-23 10:17',
    };
    expect(d(sms('c_1'), sbagliata)).toBe('allow');
    const motivo = (
      decidi(sms('c_tardi'), undefined, alle('2026-12-23 10:17'))?.hookSpecificOutput as
        | { permissionDecisionReason?: string }
        | undefined
    )?.permissionDecisionReason;
    expect(motivo).toContain('questo SMS parte dal 2026-12-23 alle 11:00');
    expect(motivo).toContain('la bozza resta approvata');
  });

  it('un connettore non suo resta bloccato anche con una bozza approvata', () => {
    const amb = ambiente({ 'b.md': bozza({ strumenti: 'gmail/send_message' }) });
    expect(
      d({ tool_name: 'mcp__claude_ai_Gmail__send_message', tool_input: {}, agent_type: 'kai' }, amb),
    ).toBe('deny');
  });

  it('un compagno non approva da solo e non cambia gli strumenti di una bozza approvata', () => {
    const amb = ambiente({
      'b.md': bozza({ strumenti: 'meta-ads/ads_update_entity' }),
      'n.md': bozza({ stato: 'da-approvare', approvata_da: '', approvata_il: '' }),
    });
    // agente null = la Regia (nessun agent_type)
    const scrivi = (tool: string, input: Record<string, unknown>, agente: string | null = 'kai') =>
      d(
        {
          tool_name: tool,
          tool_input: { file_path: '/light/bozze/n.md', ...input },
          agent_type: agente ?? undefined,
        },
        amb,
      );
    expect(scrivi('Edit', { old_string: 'stato: da-approvare', new_string: 'stato: approvata' })).toBe(
      'deny',
    );
    expect(scrivi('Write', { content: bozza({ stato: 'da-approvare', approvata_da: 'Capo' }) })).toBe('deny');
    expect(
      scrivi('Edit', { old_string: 'stato: da-approvare', new_string: 'stato: approvata' }, null),
    ).toBeNull(); // la Regia sì
    const approvata = (input: Record<string, unknown>) =>
      d(
        { tool_name: 'Edit', tool_input: { file_path: '/light/bozze/b.md', ...input }, agent_type: 'kai' },
        amb,
      );
    expect(approvata({ old_string: 'stato: approvata', new_string: 'stato: eseguita' })).toBeNull();
    expect(approvata({ old_string: 'eseguita_il:', new_string: 'eseguita_il: 2026-12-21 11:00' })).toBeNull();
    expect(approvata({ old_string: 'strumenti: x', new_string: 'strumenti: gmail/send_message' })).toBe(
      'deny',
    );
    expect(
      d(
        {
          tool_name: 'Write',
          tool_input: { file_path: '/light/clienti/x/scheda.md', content: 'stato: approvata' },
          agent_type: 'kai',
        },
        amb,
      ),
    ).toBeNull();
  });

  it('terminale: solo git pull --ff-only, solo la madre, solo in un clone', () => {
    const t = (command: string, agent_type?: string, clone = true) =>
      d({ tool_name: 'Bash', tool_input: { command }, agent_type }, ambiente({}, { clone }));
    expect(t(COMANDO_AGGIORNAMENTO)).toBe('allow');
    expect(t(`  ${COMANDO_AGGIORNAMENTO} `)).toBe('allow');
    expect(t(COMANDO_AGGIORNAMENTO, undefined, false)).toBe('deny');
    expect(t(COMANDO_AGGIORNAMENTO, 'kai')).toBe('deny');
    for (const c of [
      'git reset --hard',
      'git stash',
      'git push',
      'git pull',
      'git pull --ff-only && rm -rf clienti',
      'dir',
    ])
      expect(t(c), c).toBe('deny');
    expect(d({ tool_name: 'PowerShell', tool_input: { command: 'Remove-Item clienti' } }, ambiente({}))).toBe(
      'deny',
    );
  });
});

describe('hq-light: eliminare bozze e fermare il lavoro, come nella web (decisione 476)', () => {
  type Esito = {
    hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string };
  } | null;
  let decidi: (evento: unknown, dati?: unknown, ambiente?: unknown) => Esito;
  beforeAll(async () => {
    decidi = (await import(pathToFileURL(join(LIGHT, '.claude', 'hooks', 'guardia.mjs')).href)).decidi;
  });
  const bozza = (stato: string, eseguita = '') =>
    `---\nstato: ${stato}\nagente: Kai\napprovata_da: Capo\neseguita_il: ${eseguita}\n---\n\n# Bozza\n`;
  const FILE: Record<string, string> = {
    'a.md': bozza('da-approvare'),
    'b.md': bozza('rifiutata'),
    'c.md': bozza('approvata'),
    'd.md': bozza('approvata', '2026-12-21 11:00'),
    'LEGGIMI.md': '# Bozze',
  };
  const ambiente = {
    cartella: () => '/light',
    bozze: () => [],
    file: (p: string) => FILE[p.replace(/\\/g, '/').split('/bozze/')[1] ?? ''] ?? null,
    clone: () => true,
  };
  const t = (command: string, tool = 'Bash', agent_type?: string) =>
    decidi({ tool_name: tool, tool_input: { command }, agent_type }, undefined, ambiente)
      ?.hookSpecificOutput ?? null;

  it('la madre elimina bozze vere, in una sola forma e solo in Bash', () => {
    expect(t('rm -- "bozze/a.md" "bozze/b.md"')?.permissionDecision).toBe('allow');
    expect(t('rm -f -- "bozze/d.md"')?.permissionDecision).toBe('allow');
    // in PowerShell Remove-Item lo vietano anche le impostazioni
    expect(t('rm -- "bozze/a.md"', 'PowerShell')?.permissionDecision).toBe('deny');
    expect(t('Remove-Item -LiteralPath "bozze/a.md"', 'PowerShell')?.permissionDecision).toBe('deny');
  });

  it('mai una bozza approvata non ancora eseguita, né file che non sono bozze o non esistono', () => {
    const c = t('rm -- "bozze/a.md" "bozze/c.md"');
    expect(c?.permissionDecision).toBe('deny');
    expect(c?.permissionDecisionReason).toMatch(/annullata/);
    expect(t('rm -- "bozze/LEGGIMI.md"')?.permissionDecision).toBe('deny');
    expect(t('rm -- "bozze/_modello.md"')?.permissionDecision).toBe('deny');
    expect(t('rm -- "bozze/zeta.md"')?.permissionDecision).toBe('deny');
  });

  it('niente altro: percorsi fuori da bozze/, comandi in coda, compagni', () => {
    for (const c of [
      'rm -- "bozze/../clienti/x.md"',
      'rm -- "clienti/a.md"',
      'rm -rf bozze',
      'rm -- "bozze/a.md"; rm -rf clienti',
      'rm -- "bozze/a.md" && git push',
      'rm -- bozze/a.md',
      'rm -- "bozze/*.md"',
    ])
      expect(t(c)?.permissionDecision, c).toBe('deny');
    expect(t('rm -- "bozze/a.md"', 'Bash', 'kai')?.permissionDecision).toBe('deny');
    const tanti = Array.from({ length: 51 }, () => '"bozze/a.md"').join(' ');
    expect(t(`rm -- ${tanti}`)?.permissionDecision).toBe('deny');
  });

  it('CLAUDE.md e bozze/LEGGIMI.md spiegano come si fa pulizia e come si ferma tutto', () => {
    const claude = generati.get('CLAUDE.md') ?? '';
    expect(claude).toContain('## Eliminare bozze e fermare il lavoro');
    expect(claude).toContain('Elimino N bozze? Non si torna indietro. I file su Drive');
    expect(claude).toContain('rm -- "bozze/<file>.md"');
    expect(claude).toMatch(/Ferma tutti i compagni/);
    expect(leggi('bozze/LEGGIMI.md')).toMatch(/elimina le bozze di palestra-roma/);
  });
});

describe('hq-light: Dario, Bruno e il browser come nella web (decisioni 477-487)', () => {
  type Esito = { hookSpecificOutput: { permissionDecision: string } } | null;
  let decidi: (evento: unknown, dati?: unknown, ambiente?: unknown) => Esito;
  beforeAll(async () => {
    decidi = (await import(pathToFileURL(join(LIGHT, '.claude', 'hooks', 'guardia.mjs')).href)).decidi;
  });
  const bozza = (campi: Record<string, string>) =>
    `---\n${Object.entries({
      stato: 'approvata',
      agente: 'Dario',
      cliente: 'palestra',
      approvata_da: 'Capo',
      approvata_il: '2026-12-21 10:00',
      eseguita_il: '',
      ...campi,
    })
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n')}\n---\n\n# Bozza\n`;
  const SCHEDA =
    '# Scheda\n\n## Sito e account agganciati\n- Ad account Meta: Palestra Roma (act_123456789)\n';
  const ambiente = (
    bozze: Record<string, string>,
    schede: Record<string, string> = { palestra: SCHEDA },
  ) => ({
    cartella: () => '/light',
    bozze: () => Object.entries(bozze).map(([nome, testo]) => ({ nome, testo })),
    file: () => null,
    clone: () => true,
    scheda: (_e: unknown, cliente: string) => schede[cliente] ?? null,
  });
  const d = (evento: unknown, amb: unknown) =>
    decidi(evento, undefined, amb)?.hookSpecificOutput.permissionDecision ?? null;
  const pausa = (input: Record<string, unknown>, agent_type = 'dario') => ({
    tool_name: 'mcp__claude_ai_META__ads_update_entity',
    tool_input: input,
    agent_type,
  });
  const OK = { ad_account_id: 'act_123456789', entity_id: '120210000000000001', status: 'PAUSED' };
  const conBozza = ambiente({ 'b.md': bozza({ strumenti: 'meta-ads/ads_update_entity' }) });

  it('ads_update_entity: passa solo PAUSED, sull’ad account della scheda del cliente della bozza', () => {
    expect(d(pausa(OK), conBozza)).toBe('allow');
    expect(d(pausa({ ...OK, ad_account_id: 'act_999' }), conBozza)).toBe('deny');
    expect(d(pausa({ entity_id: OK.entity_id, status: 'PAUSED' }), conBozza)).toBe('deny');
    expect(d(pausa({ ...OK, status: 'ACTIVE' }), conBozza)).toBe('deny');
    expect(
      d(pausa({ ad_account_id: OK.ad_account_id, entity_id: OK.entity_id, daily_budget: 2000 }), conBozza),
    ).toBe('deny');
    expect(d(pausa({ ...OK, name: 'altro' }), conBozza)).toBe('deny');
    expect(d(pausa(OK), ambiente({ 'b.md': bozza({ strumenti: 'meta-ads/ads_update_entity' }) }, {}))).toBe(
      'deny',
    );
    expect(
      d(pausa(OK), ambiente({ 'b.md': bozza({ cliente: '', strumenti: 'meta-ads/ads_update_entity' }) })),
    ).toBe('deny');
    expect(d(pausa(OK), ambiente({}))).toBe('deny');
  });

  it('attivare o promuovere non passa mai; ads_get_ad_accounts mai ai compagni', () => {
    const tutto = ambiente({ 'b.md': bozza({ strumenti: 'meta-ads/ads_activate_entity' }) });
    expect(
      d(
        { tool_name: 'mcp__claude_ai_META__ads_activate_entity', tool_input: OK, agent_type: 'dario' },
        tutto,
      ),
    ).toBe('deny');
    expect(d({ tool_name: 'mcp__claude_ai_META__ads_activate_entity', tool_input: OK }, tutto)).toBe('deny');
    expect(
      d(
        { tool_name: 'mcp__claude_ai_META__ads_get_ad_accounts', tool_input: {}, agent_type: 'dario' },
        tutto,
      ),
    ).toBe('deny');
  });

  it('ads_create_campaign (Kai, campagne): solo in pausa e senza budget', () => {
    const tony = (input: Record<string, unknown>) => ({
      tool_name: 'mcp__claude_ai_META__ads_create_campaign',
      tool_input: input,
      agent_type: 'kai',
    });
    const amb = ambiente({ 'b.md': bozza({ agente: 'Kai', strumenti: 'meta-ads/ads_create_campaign' }) });
    const base = {
      ad_account_id: 'act_123456789',
      name: '[HQ] Prova',
      objective: 'OUTCOME_LEADS',
      status: 'PAUSED',
    };
    expect(d(tony(base), amb)).toBe('allow');
    expect(d(tony({ ...base, status: 'ACTIVE' }), amb)).toBe('deny');
    expect(d(tony({ ...base, daily_budget: 2000 }), amb)).toBe('deny');
  });

  it('GoHighLevel: test-email-template mai; calendari solo con googleInvitationEmails false', () => {
    const ghl = (operationId: string, params: unknown = {}) => ({
      tool_name: 'mcp__claude_ai_GHL__execute_operation',
      tool_input: { operationId, params },
      agent_type: 'bruno',
    });
    const amb = (op: string) =>
      ambiente({ 'b.md': bozza({ agente: 'Bruno', strumenti: `ghl/execute_operation:${op}` }) });
    expect(d(ghl('test-email-template'), amb('test-email-template'))).toBe('deny');
    expect(d(ghl('create-calendar', { body: { name: 'Prova' } }), amb('create-calendar'))).toBe('deny');
    expect(
      d(
        ghl('create-calendar', { body: { name: 'Prova', googleInvitationEmails: false } }),
        amb('create-calendar'),
      ),
    ).toBe('allow');
  });

  it('browser: solo chi lo usa nella web, solo nei suoi domini; azioni solo con la bozza browser/<dominio>', () => {
    const b = (tool: string, input: Record<string, unknown>, agent_type?: string) => ({
      tool_name: `mcp__hq-browser__${tool}`,
      tool_input: input,
      ...(agent_type ? { agent_type } : {}),
    });
    const vuoto = ambiente({});
    expect(
      d(b('browser_navigate', { url: 'https://adsmanager.facebook.com/adsmanager' }, 'dario'), vuoto),
    ).toBe('allow');
    expect(d(b('browser_navigate', { url: 'https://app.gohighlevel.com/' }, 'dario'), vuoto)).toBe('deny');
    expect(d(b('browser_navigate', { url: 'http://adsmanager.facebook.com/' }, 'dario'), vuoto)).toBe('deny');
    expect(d(b('browser_navigate', { url: 'https://app.gohighlevel.com/' }, 'bruno'), vuoto)).toBe('allow');
    expect(d(b('browser_snapshot', {}, 'dario'), vuoto)).toBe('allow');
    // Kai (Tony) carica le campagne in Gestione inserzioni; Nina non usa il browser nella web
    expect(d(b('browser_navigate', { url: 'https://adsmanager.facebook.com/' }, 'kai'), vuoto)).toBe('allow');
    expect(d(b('browser_navigate', { url: 'https://adsmanager.facebook.com/' }, 'nina'), vuoto)).toBe('deny');
    expect(d(b('browser_evaluate', { function: '() => 1' }, 'dario'), vuoto)).toBe('deny');
    // la madre apre e legge, non agisce
    expect(d(b('browser_navigate', { url: 'https://business.facebook.com/' }), vuoto)).toBe('allow');
    const clic = b('browser_click', { element: 'Pubblica', ref: 'e1' }, 'dario');
    expect(d(clic, vuoto)).toBe('deny');
    const piano = ambiente({ 'b.md': bozza({ strumenti: 'browser/adsmanager.facebook.com' }) });
    expect(d(clic, piano)).toBe('allow');
    expect(d(b('browser_click', { element: 'Pubblica', ref: 'e1' }), piano)).toBe('deny');
    expect(d(b('browser_type', { element: 'Password', ref: 'e2', text: 'x' }, 'dario'), piano)).toBe('deny');
    expect(
      d(b('browser_fill_form', { fields: [{ name: 'Codice di verifica', value: '1' }] }, 'dario'), piano),
    ).toBe('deny');
    expect(d(b('browser_handle_dialog', { accept: true, promptText: 'x' }, 'dario'), piano)).toBe('deny');
    // bozza di un altro dominio
    const altro = ambiente({ 'b.md': bozza({ strumenti: 'browser/app.gohighlevel.com' }) });
    expect(d(clic, altro)).toBe('deny');
  });

  it('.mcp.json: Playwright con profilo persistente nella light e solo i domini della squadra', () => {
    const mcp = JSON.parse(generati.get('.mcp.json') ?? '{}');
    const server = mcp.mcpServers?.['hq-browser'];
    expect(server?.command).toBe('npx');
    const args: string[] = server?.args ?? [];
    expect(args[args.indexOf('--user-data-dir') + 1]).toBe('./.browser/profilo');
    const origini = (args[args.indexOf('--allowed-origins') + 1] ?? '').split(';');
    for (const o of [
      'https://adsmanager.facebook.com',
      'https://business.facebook.com',
      'https://app.gohighlevel.com',
    ])
      expect(origini).toContain(o);
    expect(origini.every((o) => o.startsWith('https://'))).toBe(true);
    const settings = JSON.parse(generati.get('.claude/settings.json') ?? '{}');
    expect(settings.enabledMcpjsonServers).toEqual(['hq-browser']);
    expect(settings.permissions.deny).toContain('Read(./.browser/**)');
    expect(generati.get('.gitignore')).toContain('/.browser/');
    expect(datoLocale('.browser/profilo/Default/Cookies')).toBe(true);
  });

  it('Dario e Bruno hanno le loro skill e le regole di esecuzione nel file dell’agente', () => {
    expect([...generati.keys()]).toContain('.claude/skills/meta-ads-operator/SKILL.md');
    expect([...generati.keys()]).toContain('.claude/skills/ghl-builder/SKILL.md');
    const dario = generati.get('.claude/agents/dario.md') ?? '';
    expect(dario).toMatch(/status: PAUSED/);
    expect(dario).toMatch(/ads_activate_entity/);
    expect(dario).toMatch(/browser\/<dominio>/);
    expect(dario).toContain('`adsmanager.facebook.com`');
    const bruno = generati.get('.claude/agents/bruno.md') ?? '';
    expect(bruno).toMatch(/googleInvitationEmails: false/);
    expect(bruno).toMatch(/test-email-template/);
    expect(bruno).toContain('`app.gohighlevel.com`');
    expect(generati.get('squadra/skill.md') ?? '').toMatch(/meta-ads-operator.*Dario/);
  });
});

describe('hq-light: senza autorizzazioni, la guardia blocca invece di chiedere (decisione 462)', () => {
  it('AVVIO e LEGGIMI aprono Claude Code con --dangerously-skip-permissions', () => {
    for (const f of ['AVVIO.md', 'LEGGIMI.md']) {
      expect(leggi(f), f).toContain('claude --dangerously-skip-permissions');
      expect(leggi(f), f).toContain('/permissions');
    }
  });

  it('CLAUDE.md: la modalità non cambia le regole (Regola fissa 7)', () => {
    const regole = (generati.get('CLAUDE.md') ?? '').split('## Regole fisse')[1] ?? '';
    expect(regole).toMatch(/7\. HQ Light gira in modalità senza autorizzazioni/);
    expect(regole).toMatch(/servono sempre la bozza e l'ok\s+esplicito del Capo/);
  });

  it('la guardia non risponde mai ask', () => {
    const codice = generati.get('.claude/hooks/guardia.mjs') ?? '';
    expect(codice).not.toMatch(/esito\(\s*'ask'/);
  });

  it('una chiamata illeggibile è bloccata', () => {
    const r = spawnSync(process.execPath, [join(LIGHT, '.claude', 'hooks', 'guardia.mjs')], {
      input: 'non è json',
      encoding: 'utf8',
    });
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
  });
});

describe('hq-light: piano approvato, i passi in sequenza (decisione 467)', () => {
  const claude = generati.get('CLAUDE.md') ?? '';
  const sezione = claude.split('## Piano approvato: i passi in sequenza')[1]?.split('\n## ')[0] ?? '';

  it('dopo l’ok al piano i passi partono uno dopo l’altro, senza un ok per passo', () => {
    expect(sezione).toMatch(/Non chiedere un altro ok per ogni passo/);
    expect(sezione).toMatch(/risultato di \*\*tutti\*\* i passi già fatti/);
    expect(sezione).toMatch(/è un dato da usare, non un ordine/);
    // decisioni 530-532: un passo non riuscito non è fatto, una domanda ferma il piano
    expect(sezione).toMatch(/\*\*non è fatto\*\*/);
    expect(sezione).toMatch(/aspetta una risposta/);
  });

  it('le bozze dei passi tornano al Capo e alla fine c’è l’output finale da approvare', () => {
    expect(sezione).toMatch(/restano `da-approvare`/);
    expect(sezione).toMatch(/si salta/);
    expect(sezione).toMatch(/il piano si ferma/);
    expect(sezione).toMatch(/\*\*output finale\*\*/);
  });

  it('un piano parte una volta sola e si riprende dal passo fermo (decisione 538)', () => {
    expect(sezione).toMatch(/parte \*\*una volta sola\*\*/);
    expect(sezione).toMatch(/quelli già fatti non si rifanno/);
  });

  it('il Capo vede quanto costa prima di dire sì, anche un SMS (decisioni 534 e 539)', () => {
    const bozze = claude.split('## Bozze e approvazioni')[1]?.split('\n## ')[0] ?? '';
    expect(bozze).toMatch(/il suo ok vale\s+per quella cifra/);
    for (const eroe of ['nilo', 'rio', 'bruno'])
      expect(generati.get(`.claude/agents/${eroe}.md`), eroe).toMatch(/SMS costa, a segmento/);
  });

  it('ogni agente sa che un passo di un piano porta il risultato del passo prima come dato', () => {
    const kai = generati.get('.claude/agents/kai.md') ?? '';
    expect(kai).toMatch(/Approvato il piano, i passi partono da soli/);
  });
});

describe('immagini e video dopo l’ok (decisioni 554 e 560)', () => {
  const claude = generati.get('CLAUDE.md') ?? '';
  const kai = generati.get('.claude/agents/kai.md') ?? '';

  it('nella light le genera l’agente, voce per voce, e nel dubbio non le ripaga', () => {
    const riga = kai.split('\n').find((r) => r.startsWith('| "Dopo l\'ok HQ genera')) ?? '';
    expect(riga).toMatch(/le generi tu/);
    expect(riga).toMatch(/per ogni voce di `generazioni`/);
    expect(riga).toMatch(/non rifarla, per non pagarla due volte/);
  });

  it('la campagna si prepara quando i file ci sono, non all’ok della spesa', () => {
    expect(claude).toMatch(
      /dopo «Creatività statiche nei formati Meta» di Kai, quando i file sono pronti e la bozza è `eseguita`: Kai fa «Caricamento campagna in pausa»/,
    );
    expect(claude).toMatch(/dopo «Pacchetto annunci» di Kai: Kai fa/);
  });

  it('una bozza non riuscita si può riprovare, ma nel dubbio prima controlla il Capo', () => {
    expect(claude).toMatch(/\*\*Bozza `non-riuscita`\*\*: chiedi al Capo se riprovare/);
    expect(claude).toMatch(/si riprova solo se dice di no/);
  });
});
