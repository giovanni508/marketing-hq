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
import {
  AGENT_CATALOG,
  CHAT_AGENT_TEXT_MAX,
  CHAT_AGENT_TEXT_TARGET,
  FINISH_WORK_RULES,
  publicUrl,
} from '@hq/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { datoLocale, generaHqLight, MATCHER_GUARDIA } from '../../scripts/hq-light/genera.ts';
import { conRicerche } from '../../scripts/hq-light/ricerche.ts';

/**
 * Fonti delle ricerche nella light e correzioni dei prompt per Opus 5.6 (decisione 499). L'hook e la guardia si provano
 * come li lancia Claude Code: un processo Node, l'evento su stdin, la cartella in `CLAUDE_PROJECT_DIR`.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOOK = join(ROOT, 'hq-light', '.claude', 'hooks');
const generati = generaHqLight(ROOT);
const testo = (p: string) => generati.get(p) ?? '';

// biome-ignore lint/suspicious/noExplicitAny: i file generati sono JavaScript senza tipi
let ricerche: any;
// biome-ignore lint/suspicious/noExplicitAny: come sopra
let guardia: any;
let cartella = '';
const temporanee: string[] = [];
beforeAll(async () => {
  ricerche = await import(pathToFileURL(join(HOOK, 'ricerche.mjs')).href);
  guardia = await import(pathToFileURL(join(HOOK, 'guardia.mjs')).href);
});
beforeEach(() => {
  cartella = mkdtempSync(join(tmpdir(), 'hq-ricerche-'));
  temporanee.push(cartella);
  mkdirSync(join(cartella, 'bozze'));
});
afterAll(() => {
  for (const d of temporanee) rmSync(d, { recursive: true, force: true });
});

const lancia = (hook: string, evento: unknown) =>
  spawnSync(process.execPath, [join(HOOK, hook)], {
    input: typeof evento === 'string' ? evento : JSON.stringify(evento),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: cartella },
  });
const registro = () => {
  const dir = join(cartella, 'registro');
  const nomi = existsSync(dir) ? readdirSync(dir) : [];
  expect(nomi.length).toBeLessThanOrEqual(1);
  return nomi[0] ? readFileSync(join(dir, nomi[0]), 'utf8') : '';
};
/** Le righe del registro senza l'ora. */
const righe = () => [...registro().matchAll(/^- \d\d:\d\d · (.+)$/gm)].map((m) => m[1]);

// agente null = la Regia (nessun `agent_type`)
const apre = (url: string, agente: string | null = 'teo', risposta: unknown = { result: 'Testo.' }) => ({
  hook_event_name: 'PostToolUse',
  tool_name: 'WebFetch',
  tool_input: { url, prompt: 'prezzi' },
  tool_response: risposta,
  agent_type: agente ?? undefined,
});
const bozza = (fonti: string, nome = 'teo-roma.md', agente: string | null = 'teo') => ({
  tool_name: 'Write',
  tool_input: {
    file_path: join(cartella, 'bozze', nome),
    content: `---\nstato: da-approvare\nagente: Teo\n---\n\n# Concorrenti\n\n## Fonti\n${fonti}\n\n## Avvisi\nNessuno: https://altro.example/\n`,
  },
  agent_type: agente ?? undefined,
});
/** Cosa decide la guardia vera su una scrittura: il motivo del rifiuto, o null. */
const rifiuto = (evento: unknown): string | null => {
  const r = lancia('guardia.mjs', { hook_event_name: 'PreToolUse', ...(evento as object) });
  expect(r.status).toBe(0);
  if (!r.stdout) return null;
  const { permissionDecision, permissionDecisionReason } = JSON.parse(r.stdout).hookSpecificOutput;
  expect(permissionDecision).toBe('deny');
  return permissionDecisionReason;
};
/** Una scrittura riuscita, vista dall'hook delle ricerche. */
const scritta = (evento: object) => lancia('ricerche.mjs', { hook_event_name: 'PostToolUse', ...evento });

describe('registro delle ricerche', () => {
  it('una riga per pagina con ora, agente, strumento e indirizzo; niente su stdout', () => {
    const r = lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    expect([r.status, r.stdout, r.stderr]).toEqual([0, '', '']);
    lancia('ricerche.mjs', apre('https://altra.example/', null));
    lancia('ricerche.mjs', { ...apre('https://terza.example/', null), agent_id: 'a1' });
    expect(righe()).toEqual([
      'Teo · WebFetch · https://vicina.example/prezzi',
      'Regia · WebFetch · https://altra.example/',
      'Compagno · WebFetch · https://terza.example/',
    ]);
    // un titolo solo, che dice cos'è il file
    expect(registro().match(/^# Ricerche sul web del \d{4}-\d\d-\d\d$/gm)).toHaveLength(1);
  });

  it('WebSearch: i link trovati, qualunque sia la forma della risposta', () => {
    const link = [
      { title: 'A', url: 'https://a.example/1' },
      { title: 'B', url: 'https://b.example/2?x=1&y=2' },
    ];
    const attesi = ['https://a.example/1', 'https://b.example/2?x=1&y=2'];
    const cerca = (tool_response: unknown) => ricerche.pagine({ tool_name: 'WebSearch', tool_response });
    expect(cerca({ query: 'palestre', results: [{ content: link }, 'Riassunto'] })).toEqual(attesi);
    expect(cerca(`Links: ${JSON.stringify(link)}`)).toEqual(attesi);
    expect(cerca([{ type: 'text', text: `Links: ${JSON.stringify(link)}` }])).toEqual(attesi);
    expect(cerca('Nessun risultato')).toEqual([]);
    expect(cerca(undefined)).toEqual([]);
    const tanti = Array.from({ length: 60 }, (_, i) => ({ url: `https://s${i}.example/` }));
    expect(cerca({ results: tanti })).toHaveLength(20);
  });

  it('gli indirizzi si puliscono come nella web: niente token, email, tracciamento, credenziali', () => {
    for (const url of [
      'https://a.example/p?utm_source=x&id=3',
      'https://a.example/p?access_token=finto&q=palestra',
      'https://utente:finta@a.example/p#sezione',
      'https://a.example/p?chi=mario@posta.example',
      'https://a.example',
      'https://a.example/?q=due parole',
      'ftp://a.example/file',
      'non è un indirizzo',
      `https://a.example/${'x'.repeat(2100)}`,
      'https://a.example/p?accessToken=t&user[email]=a&keyword=palestra&gl=it',
      `https://a.example/reset/eyJ${'x'.repeat(20)}/fine?x=1`,
      'https://a.example/disiscrivi/mario%40rossi.example',
      'https://a.example/p;jsessionid=ABC?next=https%3A%2F%2Fb.example%2F%3Ftoken%3Dabc',
      'https://social.example/@palestra.demo',
    ])
      expect(ricerche.indirizzo(url), url).toBe(publicUrl(url));
  });

  it('non è una pagina letta: un rimando a un altro sito, un input rotto, un altro strumento', () => {
    lancia('ricerche.mjs', apre('https://a.example/', 'teo', { result: 'REDIRECT DETECTED: vai altrove' }));
    lancia('ricerche.mjs', apre('javascript:alert(1)'));
    lancia('ricerche.mjs', { tool_name: 'Read', tool_input: { file_path: 'x' }, agent_type: 'teo' });
    for (const input of ['non è json', '', 'null', '[]', '{"tool_name":"WebFetch"}']) {
      const r = lancia('ricerche.mjs', input);
      expect([r.status, r.stdout, r.stderr], input).toEqual([0, '', '']);
    }
    expect(registro()).toBe('');
  });

  it('un errore HTTP non è una pagina letta; un indirizzo lunghissimo e i link con escape sì', () => {
    const risposta = 'The server returned HTTP 404 Not Found.';
    expect(ricerche.pagine(apre('https://a.example/1', 'teo', { result: risposta }))).toEqual([]);
    expect(ricerche.pagine(apre(`https://a.example/p?q=${'x'.repeat(2100)}`))).toEqual([
      'https://a.example/p',
    ]);
    const testo = 'Links: [{"title":"t","url":"https:\\/\\/a.example\\/p?x=1\\u0026y=2"}]';
    expect(ricerche.pagine({ tool_name: 'WebSearch', tool_response: { results: [testo] } })).toEqual([
      'https://a.example/p?x=1&y=2',
    ]);
  });

  it('un indirizzo non può aggiungere righe finte', () => {
    lancia(
      'ricerche.mjs',
      apre('https://a.example/x\n- 10:00 · Kai · WebFetch · https://b.example/', 'teo\n- x'),
    );
    expect(righe()).toHaveLength(1);
    expect(righe()[0]).toMatch(/^Teo-x · WebFetch · https:\/\/a\.example\/x\S*$/);
  });

  it('la bozza si segna solo se chiude delle ricerche; modello, LEGGIMI e altri file no', () => {
    scritta(bozza('- listino'));
    expect(registro()).toBe('');
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    scritta(bozza('', '_modello.md'));
    scritta(bozza('', 'LEGGIMI.md'));
    scritta(bozza('', '../clienti/roma/consegne/report.md'));
    scritta(bozza('- x', 'kai.md', 'kai'));
    scritta(bozza('- x'));
    scritta(bozza('- x'));
    expect(righe()).toEqual([
      'Teo · WebFetch · https://vicina.example/prezzi',
      'Teo · bozza · bozze/teo-roma.md',
    ]);
  });

  it('il giorno è quello del computer, e il file resta sul computer del Capo', () => {
    const sera = new Date(2026, 11, 22, 23, 59);
    ricerche.annota(apre('https://a.example/'), cartella, sera);
    expect(readdirSync(join(cartella, 'registro'))).toEqual(['ricerche-2026-12-22.md']);
    expect(ricerche.registroDiOggi(cartella, sera)).toContain(
      '- 23:59 · Teo · WebFetch · https://a.example/',
    );
    expect(ricerche.registroDiOggi(cartella, new Date(2026, 11, 23))).toBe('');
    expect(datoLocale('registro/ricerche-2026-12-22.md')).toBe(true);
    expect(testo('.gitignore')).toContain('/registro/*');
  });
});

describe('guardia: una bozza nata dal web cita le sue pagine', () => {
  it('senza link la rifiuta e dice quali pagine e come uscirne; con il link la lascia passare', () => {
    expect(rifiuto(bozza('- scheda del cliente'))).toBeNull(); // nessuna ricerca
    lancia('ricerche.mjs', apre('https://www.vicina.example/prezzi'));
    lancia('ricerche.mjs', apre('https://altra.example/orari'));
    const motivo = rifiuto(bozza('- scheda del cliente'));
    expect(motivo).toContain('\n- https://www.vicina.example/prezzi\n- https://altra.example/orari\n');
    expect(motivo).toContain('«Pagine aperte, non usate»');
    for (const fonti of [
      '- prezzi · https://vicina.example/prezzi · 22/12/2026',
      '- [prezzi](https://vicina.example/prezzi)',
      '- prezzi, da `https://vicina.example`.',
      '### Pagine web\n- **https://altra.example**',
      'Pagine aperte, non usate.',
      'Pagine web aperte ma non usate: https://vicina.example/prezzi',
      'Pagine aperte: non usate.',
      '**Pagine aperte** e non usate',
      '- prezzi, da www.vicina.example/prezzi',
      '- prezzi (vicina.example, letta il 22/12)',
    ])
      expect(rifiuto(bozza(fonti)), fonti).toBeNull();
    // un link che non è una pagina letta non basta (il file su Drive, il sito citato in un'altra sezione)
    expect(rifiuto(bozza('- scheda: https://drive.google.com/file/d/finto'))).toContain('mancano le fonti');
  });

  it('il testo del modello lasciato com’è non vale come fonte né come frase d’uscita', () => {
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    const e = bozza('');
    e.tool_input.content = testo('bozze/_modello.md');
    expect(rifiuto(e)).toContain('mancano le fonti');
  });

  it('contano solo le pagine di quell’agente e di quel lavoro', () => {
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    expect(rifiuto(bozza('- scheda', 'kai.md', 'kai'))).toBeNull();
    const prima = bozza('- https://vicina.example/prezzi');
    expect(rifiuto(prima)).toBeNull();
    scritta(prima);
    // la bozza dopo, senza web, non eredita le pagine di quella prima
    expect(rifiuto(bozza('- scheda', 'teo-milano.md'))).toBeNull();
    // chi riscrive la prima bozza non può perdere le fonti
    expect(rifiuto(bozza('- scheda'))).toContain('https://vicina.example/prezzi');
    // una ricerca nuova torna a contare
    lancia('ricerche.mjs', apre('https://milano.example/'));
    const motivo = rifiuto(bozza('- scheda', 'teo-milano.md'));
    expect(motivo).toContain('https://milano.example/');
    expect(motivo).not.toContain('vicina.example');
  });

  it('una ricerca senza aprire pagine conta, come nella web; se ne ha aperte contano quelle', () => {
    const cerca = {
      tool_name: 'WebSearch',
      tool_input: { query: 'palestre' },
      tool_response: { results: [{ content: [{ url: 'https://trovata.example/' }] }] },
      agent_type: 'teo',
    };
    lancia('ricerche.mjs', cerca);
    expect(rifiuto(bozza('- scheda'))).toContain('«Pagine trovate, non usate»');
    expect(rifiuto(bozza('Pagine trovate, non usate'))).toBeNull();
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    const motivo = rifiuto(bozza('- scheda'));
    expect(motivo).toContain('https://vicina.example/prezzi');
    expect(motivo).not.toContain('trovata.example');
  });

  it('un elenco lungo si accorcia', () => {
    for (let i = 0; i < 12; i++) ricerche.annota(apre(`https://s${i}.example/`), cartella);
    ricerche.annota(apre(`https://lunga.example/${'x'.repeat(900)}`), cartella);
    const motivo = rifiuto(bozza('')) ?? '';
    expect(motivo.match(/^- https/gm)).toHaveLength(8);
    expect(motivo).toContain('- e altre 5, nel registro');
  });

  it('la Regia, le modifiche con Edit e i file fuori da bozze/ non si controllano', () => {
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi', null));
    expect(rifiuto(bozza('', 'piano.md', null))).toBeNull();
    const { file_path } = bozza('').tool_input;
    writeFileSync(file_path, bozza('').tool_input.content);
    const edit = { tool_name: 'Edit', tool_input: { file_path, old_string: 'Nessuno', new_string: 'Uno' } };
    expect(rifiuto({ ...edit, agent_type: 'teo' })).toBeNull();
    expect(rifiuto(bozza('', '../clienti/roma/consegne/report.md'))).toBeNull();
  });

  it('le altre regole delle bozze vengono prima; senza registro la guardia decide come sempre', () => {
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    const e = bozza('- https://vicina.example/prezzi');
    e.tool_input.content = e.tool_input.content.replace('da-approvare', 'approvata');
    expect(rifiuto(e)).toContain('solo la Regia scrive');
    // un ambiente senza `ricerche` (com'era prima della decisione 499)
    const vecchio = { cartella: () => cartella, bozze: () => [], file: () => null };
    expect(guardia.decidi(bozza(''), undefined, vecchio)).toBeNull();
  });
});

describe('la guardia non dipende dal registro delle ricerche', () => {
  it('con ricerche.mjs assente o rotto decide lo stesso, senza bloccare le scritture', () => {
    lancia('ricerche.mjs', apre('https://vicina.example/prezzi'));
    for (const rotto of [null, 'non è javascript {', 'export const registroDiOggi = () => { throw 1 };']) {
      const dir = mkdtempSync(join(tmpdir(), 'hq-guardia-'));
      temporanee.push(dir);
      writeFileSync(join(dir, 'guardia.mjs'), testo('.claude/hooks/guardia.mjs'));
      if (rotto !== null) writeFileSync(join(dir, 'ricerche.mjs'), rotto);
      const decide = (evento: object) =>
        spawnSync(process.execPath, [join(dir, 'guardia.mjs')], {
          input: JSON.stringify({ hook_event_name: 'PreToolUse', ...evento }),
          encoding: 'utf8',
          env: { ...process.env, CLAUDE_PROJECT_DIR: cartella },
        });
      const buona = decide(bozza('- scheda'));
      expect([buona.status, buona.stdout], String(rotto)).toEqual([0, '']);
      // le altre regole restano
      const approvata = bozza('');
      approvata.tool_input.content = approvata.tool_input.content.replace('da-approvare', 'approvata');
      expect(decide(approvata).stdout, String(rotto)).toContain('solo la Regia scrive');
    }
  });
});

describe('impostazioni', () => {
  const s = JSON.parse(testo('.claude/settings.json'));

  it('il registro ascolta le ricerche e le bozze scritte, e non ferma mai il lavoro', () => {
    const [voce] = s.hooks.PostToolUse;
    const matcher = new RegExp(`^(?:${voce.matcher})$`);
    for (const t of ['WebSearch', 'WebFetch', 'Write']) expect(matcher.test(t), t).toBe(true);
    for (const t of ['Edit', 'Read', 'mcp__x__WebFetch']) expect(matcher.test(t), t).toBe(false);
    expect(voce.hooks[0].args).toEqual([`${'$'}{CLAUDE_PROJECT_DIR}/.claude/hooks/ricerche.mjs`]);
    expect(voce.hooks[0].onFailure).toBeUndefined();
    // la guardia resta com'era
    expect(s.hooks.PreToolUse[0].matcher).toBe(MATCHER_GUARDIA);
    expect(s.hooks.PreToolUse[0].hooks[0].onFailure).toBe('block');
  });

  it('le pagine le apre l’agente: il sottoagente web-fetch è spento, WebFetch e WebSearch no', () => {
    expect(s.permissions.deny).toContain('Agent(web-fetch)');
    // la Regia crea i compagni con Agent: non si nega per intero
    expect(s.permissions.deny).not.toContain('Agent');
    for (const a of AGENT_CATALOG) {
      const negati = /^disallowedTools: (.*)$/m.exec(
        testo(`.claude/agents/${a.hero.name.toLowerCase()}.md`),
      )?.[1];
      expect(negati?.split(', '), a.slug).not.toEqual(expect.arrayContaining(['WebFetch']));
      expect(negati?.split(', '), a.slug).not.toEqual(expect.arrayContaining(['WebSearch']));
    }
  });

  it('si aggiunge agli hook che ci sono già, senza cambiare le impostazioni di partenza', () => {
    const prima = {
      permissions: { deny: ['X'] },
      hooks: { PostToolUse: [{ matcher: 'A' }], Stop: [1] },
      env: { B: '1' },
    };
    const copia = structuredClone(prima);
    const dopo = conRicerche(prima);
    expect(prima).toEqual(copia);
    expect(dopo.hooks.PostToolUse).toHaveLength(2);
    expect(dopo.hooks.PostToolUse[0]).toEqual({ matcher: 'A' });
    expect(dopo).toMatchObject({
      env: { B: '1' },
      hooks: { Stop: [1] },
      permissions: { deny: ['X', 'Agent(web-fetch)'] },
    });
  });
});

describe('testi', () => {
  const claude = testo('CLAUDE.md');
  const agenti = AGENT_CATALOG.map(
    (a) => [a.slug, testo(`.claude/agents/${a.hero.name.toLowerCase()}.md`)] as const,
  );

  it('fonti: ogni agente, il modello di bozza, il registro e la Regia dicono la stessa cosa', () => {
    for (const [slug, t] of agenti)
      expect(t, slug).toMatch(
        /^\| `sources`.*l'indirizzo completo.*data di lettura.*«Pagine aperte, non usate»/m,
      );
    expect(testo('bozze/_modello.md')).toMatch(
      /## Fonti\n[\s\S]*?l'indirizzo completo[\s\S]*?data di lettura/,
    );
    expect(testo('registro/LEGGIMI.md')).toContain('`ricerche-AAAA-MM-GG.md`');
    expect(readFileSync(join(ROOT, 'hq-light', 'LEGGIMI.md'), 'utf8')).toMatch(
      /Fonti delle ricerche:[\s\S]*registro\/ricerche-AAAA-MM-GG\.md[\s\S]*web-fetch/,
    );
    expect(claude).toMatch(/Se\s+mancano, chiedili a lui prima di riferire/);
    expect(claude).toMatch(
      /^5\. Numeri e fatti .*passo per passo.*indirizzo completo.*vale anche per la Regia\.$/m,
    );
  });

  it('come portare a termine il lavoro chiude il file di ogni agente e quello della Regia', () => {
    for (const [slug, t] of [...agenti, ['regia', claude] as const])
      expect(t.endsWith(`\n\n${FINISH_WORK_RULES}\n`), slug).toBe(true);
  });

  it('le istruzioni delle automazioni sono nel file dell’agente, e la Regia le ricorda nel compito', () => {
    const { automations } = JSON.parse(readFileSync(join(ROOT, 'agents/stephen-strange/agent.json'), 'utf8'));
    const con = automations.filter((a: { instructions?: string }) => a.instructions);
    expect(con).toHaveLength(3);
    for (const a of con) {
      expect(testo('.claude/agents/iris.md')).toContain(a.instructions);
      expect(claude).toContain(`«${a.name}»`);
    }
    expect(
      agenti.filter(([, t]) => t.includes('### Istruzioni di queste automazioni')).map(([s]) => s),
    ).toEqual(['stephen-strange']);
    expect(claude).toMatch(/lavoro curato anche nell'aspetto: segui le istruzioni dell'automazione/);
  });

  it('niente «frasi brevi» nei testi propri della light, e la chat dice a quanto puntare', () => {
    expect(claude.split('## Chat della squadra')[0]).not.toMatch(/frasi brevi/);
    expect(claude.split('## Regole fisse')[1]).not.toMatch(/frasi brevi/);
    for (const [slug, t] of agenti) expect(t.split('\n---\n\n# ')[0], slug).not.toMatch(/frasi brevi/);
    expect(claude).toContain(
      `Al massimo ${CHAT_AGENT_TEXT_MAX} caratteri (punta a circa ${CHAT_AGENT_TEXT_TARGET})`,
    );
  });
});

describe('dove si può sbagliare la lettura', () => {
  it('righe scritte a mano o rotte nel registro non bloccano nessuno', () => {
    mkdirSync(join(cartella, 'registro'));
    const d = new Date();
    const oggi = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    writeFileSync(
      join(cartella, 'registro', `ricerche-${oggi}.md`),
      '# Titolo\n- appunti\n- 10:00 Teo https://x.example\n',
    );
    expect(rifiuto(bozza('- scheda'))).toBeNull();
  });
});
