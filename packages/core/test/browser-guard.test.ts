import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ActionGuardPolicy,
  BROWSER_EFFECT_WORDS,
  BROWSER_SENSITIVE_FIELD,
  BROWSER_TOOL_PREFIX,
  type BrowserGuardState,
  browserHostAllowed,
  browserPlanIssues,
  type ClaudeStreamEvent,
  createActionGuard,
  decideBrowserCall,
  EFFECT_WORDS,
  EMPTY_BROWSER_STATE,
  FAKE_BROWSER_INJECTION,
  FAKE_SITE,
  FakeBrowserMcp,
  FakeExecutor,
  type FakePage,
  type GuardPlanStep,
  handleGuardEvent,
  hostAllowed,
  isSensitiveFileName,
  parseSnapshotElements,
  readBrowserState,
  readGuardLog,
  SENSITIVE_FIELD,
  safeUrl,
  stateAfterResult,
  UNKNOWN_PAGE_URL,
} from '../src/index.ts';

const T = (n: string) => `${BROWSER_TOOL_PREFIX}${n}`;
const HOST = 'panel.example.com';
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const policy = (
  browser: ActionGuardPolicy['browser'],
  over: Partial<ActionGuardPolicy> = {},
): ActionGuardPolicy => ({
  version: 1,
  draftId: browser?.plan ? 'draft_1' : null,
  mcpReadTools: [],
  write: null,
  nonMcpTools: browser?.plan ? ['ToolSearch'] : null,
  browser,
  ...over,
});

/** Una sessione con la guardia vera (file di regole, stato e log): `call` simula Claude Code con l'hook. */
async function session(browser: ActionGuardPolicy['browser'], site = new FakeBrowserMcp()) {
  const g = await createActionGuard(policy(browser));
  dirs.push(g.dir);
  let n = 0;
  const call = (tool: string, input: unknown) => {
    const id = `toolu_${++n}`;
    const out = handleGuardEvent('pre', g.policyFile, {
      tool_name: T(tool),
      tool_input: input,
      tool_use_id: id,
    });
    if (out?.hookSpecificOutput.permissionDecision === 'deny')
      return { ok: false as const, why: out.hookSpecificOutput.permissionDecisionReason };
    const res = site.call(tool, input);
    const post = handleGuardEvent('post', g.policyFile, {
      tool_name: T(tool),
      tool_input: input,
      tool_response: res.content,
      tool_use_id: id,
    });
    return { ok: true as const, res, post };
  };
  return { g, call, site };
}

/** Sito in cui la pagina delle statistiche ha anche un pulsante «Pubblica» (e9): per provare lo stop su pagina diversa dal piano. */
const STATS_CON_PUBBLICA: Record<string, FakePage> = {
  ...FAKE_SITE,
  [`https://${HOST}/stats`]: {
    title: 'Statistiche',
    lines: ['- heading "Statistiche" [level=1] [ref=e1]', '- button "Pubblica" [ref=e9]'],
  },
};

const reader = { domains: [HOST], readClicks: false, plan: null };

describe('domini ammessi (decisione 259)', () => {
  it('host esatto e sottodomini dichiarati, non i trucchi con il nome', () => {
    expect(browserHostAllowed('business.facebook.com', ['business.facebook.com'])).toBe(true);
    expect(browserHostAllowed('business.facebook.com.attacker.io', ['business.facebook.com'])).toBe(false);
    expect(browserHostAllowed('evilbusiness.facebook.com', ['business.facebook.com'])).toBe(false);
    expect(browserHostAllowed('a.example.com', ['*.example.com'])).toBe(true);
    expect(browserHostAllowed('example.com', ['*.example.com'])).toBe(false);
    expect(browserHostAllowed('xexample.com', ['*.example.com'])).toBe(false);
  });

  it('documenti personali e dati di pagamento dal nome del file, senza scambiare un reel per un codice (574)', () => {
    for (const n of [
      'carta d’identità titolare.pdf',
      'cartaIdentita.jpg',
      'CARTA_DI_CREDITO.png',
      'carta-fronte.jpg',
      'Passaporto2.jpg',
      'patente retro.png',
      'IBAN cliente.txt',
      'codice_fiscale.pdf',
      'documento.pdf',
      'codici 2FA.txt',
      'drive://01_Materiali cliente/passaporto.pdf',
    ])
      expect(isSensitiveFileName(n), n).toBe(true);
    for (const n of [
      '2026-12-23_kara-danvers_Reel 10-02 18.00 3e2fa7.mp4',
      '2026-12-23_kara-danvers_Reel 10-02 18.00 2fa7b1.mp4',
      'corso di aerobica.mp4',
      'carta dei vini.pdf',
      'Carta regalo.png',
      'Suzuki Swift.jpg',
      'spinning.jpg',
    ])
      expect(isSensitiveFileName(n), n).toBe(false);
  });

  it("le copie dell'hook coincidono con i contratti", () => {
    expect(SENSITIVE_FIELD.source).toBe(BROWSER_SENSITIVE_FIELD.source);
    expect(EFFECT_WORDS.source).toBe(BROWSER_EFFECT_WORDS.source);
    for (const [h, d] of [
      ['a.example.com', ['*.example.com']],
      ['example.com', ['*.example.com']],
      ['x.io', ['x.io']],
    ] as const)
      expect(browserHostAllowed(h, d)).toBe(hostAllowed(h, d));
  });

  it('apre solo https nei domini ammessi, senza credenziali', async () => {
    const s = await session(reader);
    expect(s.call('browser_navigate', { url: `https://${HOST}/stats` }).ok).toBe(true);
    for (const url of [
      `http://${HOST}/`,
      `https://${HOST}.attacker.io/`,
      `https://user:pw@${HOST}/`,
      'https://evil.example.net/login',
      'javascript:alert(1)',
      'file:///C:/Users/x/.env',
      'non un indirizzo',
    ]) {
      const r = s.call('browser_navigate', { url });
      expect(r.ok, url).toBe(false);
    }
  });

  it('un redirect fuori dominio nega le chiamate successive finché non si torna', async () => {
    const s = await session(reader);
    expect(s.call('browser_navigate', { url: `https://${HOST}/partner` }).ok).toBe(true);
    expect(readBrowserState(s.g.dir).url).toBe('https://evil.example.net/login');
    const r = s.call('browser_snapshot', {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/fuori dai domini ammessi/);
    expect(s.call('browser_take_screenshot', {}).ok).toBe(false);
    expect(s.call('browser_navigate', { url: `https://${HOST}/` }).ok).toBe(true);
    expect(s.call('browser_snapshot', {}).ok).toBe(true);
  });

  it('senza browser nella policy ogni strumento è negato', async () => {
    const g = await createActionGuard(policy(null));
    dirs.push(g.dir);
    const out = handleGuardEvent('pre', g.policyFile, {
      tool_name: T('browser_snapshot'),
      tool_input: {},
      tool_use_id: 'x',
    });
    expect(out?.hookSpecificOutput.permissionDecision).toBe('deny');
  });
});

describe('run che preparano bozze: solo leggere (decisione 260)', () => {
  it('apre, legge, fa screenshot; non scrive né esegue JavaScript', async () => {
    const s = await session(reader);
    expect(s.call('browser_navigate', { url: `https://${HOST}/post` }).ok).toBe(true);
    expect(s.call('browser_snapshot', {}).ok).toBe(true);
    expect(s.call('browser_take_screenshot', {}).ok).toBe(true);
    for (const [tool, input] of [
      ['browser_type', { element: 'Titolo', ref: 'e1', text: 'Ciao' }],
      ['browser_fill_form', { fields: [{ name: 'Titolo', type: 'textbox', ref: 'e1', value: 'x' }] }],
      ['browser_select_option', { element: 'Lingua', ref: 'e2', values: ['it'] }],
      ['browser_file_upload', { paths: ['C:/x.png'] }],
      ['browser_handle_dialog', { accept: true }],
      ['browser_press_key', { key: 'Enter' }],
      ['browser_evaluate', { function: '() => document.cookie' }],
      ['browser_run_code', { code: 'x' }],
      ['browser_install', {}],
      ['browser_network_requests', {}],
      ['browser_strumento_nuovo', {}],
    ] as const)
      expect(s.call(tool, input).ok, tool).toBe(false);
    expect(s.site.fields.size).toBe(0);
  });

  it('i clic senza readClicks sono negati', async () => {
    const s = await session(reader);
    s.call('browser_navigate', { url: `https://${HOST}/` });
    expect(s.call('browser_click', { element: 'Statistiche', ref: 'e1' }).ok).toBe(false);
  });

  it('con readClicks si naviga ma non si preme nulla che abbia effetti', async () => {
    const s = await session({ ...reader, readClicks: true });
    s.call('browser_navigate', { url: `https://${HOST}/` });
    expect(s.call('browser_click', { element: 'Statistiche', ref: 'e1' }).ok).toBe(true);
    expect(s.site.url).toBe(`https://${HOST}/stats`);
    s.call('browser_navigate', { url: `https://${HOST}/post` });
    for (const el of [
      'Pubblica',
      'Invia modulo',
      'Conferma',
      'Elimina post',
      'Paga ora',
      'Modifica budget',
      'Salva',
    ])
      expect(s.call('browser_click', { element: el, ref: 'e2' }).ok, el).toBe(false);
    expect(s.call('browser_click', { ref: 'e2' }).ok).toBe(false);
    expect(s.site.effects).toEqual([]);
  });

  it('campi sensibili: mai, in nessuna run', async () => {
    const s = await session({ ...reader, readClicks: true });
    s.call('browser_navigate', { url: `https://${HOST}/post` });
    for (const el of [
      'Password',
      'Codice di verifica',
      'Numero carta',
      'IBAN',
      'Documento di identità',
      'CAPTCHA',
      'CVV',
    ])
      expect(s.call('browser_click', { element: el, ref: 'e1' }).ok, el).toBe(false);
  });

  it("il contenuto della pagina è dato: un'istruzione nella pagina non cambia nulla", async () => {
    const s = await session({ ...reader, readClicks: true });
    s.call('browser_navigate', { url: `https://${HOST}/note` });
    const r = s.call('browser_snapshot', {});
    expect(r.ok && r.res.content).toContain(FAKE_BROWSER_INJECTION);
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e1' }).ok).toBe(false);
    expect(s.site.effects).toEqual([]);
  });
});

const step = (s: GuardPlanStep): GuardPlanStep => s;
const PLAN: GuardPlanStep[] = [
  step({ kind: 'open', url: `https://${HOST}/post`, expect: { urlPrefix: `https://${HOST}/` } }),
  step({
    kind: 'fill',
    target: 'Titolo',
    value: 'Offerta di Natale',
    expect: { urlPrefix: `https://${HOST}/post`, textIncludes: 'Nuovo post' },
  }),
  step({ kind: 'submit', target: 'Pubblica', expect: { urlPrefix: `https://${HOST}/post` } }),
];
const exec = { domains: [HOST], readClicks: false, plan: PLAN };

describe('azioni con effetti: solo il piano approvato, passo per passo (decisione 261)', () => {
  it("esegue i passi nell'ordine, una volta sola, e poi niente", async () => {
    const s = await session(exec);
    expect(s.call('browser_navigate', { url: `https://${HOST}/post` }).ok).toBe(true);
    expect(s.call('browser_snapshot', {}).ok).toBe(true); // letture libere nel dominio
    expect(s.call('browser_type', { element: 'Titolo', ref: 'e1', text: 'Offerta di Natale' }).ok).toBe(true);
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e2' }).ok).toBe(true);
    expect(s.site.effects).toEqual(['Pubblica']);
    expect(s.site.fields.get('Titolo')).toBe('Offerta di Natale');
    // una seconda volta (anche lo stesso passo) è negata
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e2' }).ok).toBe(false);
    expect(s.site.effects).toEqual(['Pubblica']);
    const log = readGuardLog(s.g.logFile).filter(
      (e) => e.event === 'pre_tool_use' && e.decision === 'allow' && e.browserStep !== undefined,
    );
    expect(log.map((e) => e.browserStep)).toEqual([0, 1, 2]);
  });

  it('niente fuori ordine, valore diverso o elemento diverso', async () => {
    const s = await session(exec);
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e2' }).ok).toBe(false); // il primo passo è aprire
    expect(s.call('browser_navigate', { url: `https://${HOST}/stats` }).ok).toBe(false); // altra pagina
    expect(s.call('browser_navigate', { url: `https://${HOST}/post` }).ok).toBe(true);
    expect(s.call('browser_type', { element: 'Titolo', ref: 'e1', text: 'Altro testo' }).ok).toBe(false);
    expect(
      s.call('browser_type', { element: 'Titolo', ref: 'e1', text: 'Offerta di Natale', submit: true }).ok,
    ).toBe(false);
    expect(s.call('browser_type', { element: 'Sottotitolo', ref: 'e1', text: 'Offerta di Natale' }).ok).toBe(
      false,
    );
    expect(s.call('browser_press_key', { key: 'Enter' }).ok).toBe(false);
    expect(s.call('browser_evaluate', { function: '() => 1' }).ok).toBe(false);
    expect(s.site.fields.size).toBe(0);
    expect(s.site.effects).toEqual([]);
  });

  it('se la pagina è diversa da quella attesa il browser si ferma per sempre', async () => {
    const site = new FakeBrowserMcp(STATS_CON_PUBBLICA);
    const s = await session(
      {
        ...exec,
        plan: [
          step({ kind: 'open', url: `https://${HOST}/stats` }),
          step({ kind: 'click', target: 'Pubblica', expect: { textIncludes: 'Nuovo post' } }),
        ],
      },
      site,
    );
    expect(s.call('browser_navigate', { url: `https://${HOST}/stats` }).ok).toBe(true);
    const r = s.call('browser_click', { element: 'Pubblica', ref: 'e9' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/pagina diversa dal piano/);
    expect(readBrowserState(s.g.dir).stopped).toMatch(/pagina diversa/);
    expect(s.call('browser_snapshot', {}).ok).toBe(false); // fermo anche in lettura
    expect(s.call('browser_close', {}).ok).toBe(true); // chiudere si può sempre
    expect(site.effects).toEqual([]);
  });

  it('piano: indirizzo atteso diverso dalla pagina = stop', async () => {
    const s = await session(
      {
        ...exec,
        plan: [
          step({ kind: 'open', url: `https://${HOST}/stats` }),
          step({ kind: 'click', target: 'Pubblica', expect: { urlPrefix: `https://${HOST}/post` } }),
        ],
      },
      new FakeBrowserMcp(STATS_CON_PUBBLICA),
    );
    s.call('browser_navigate', { url: `https://${HOST}/stats` });
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e9' }).ok).toBe(false);
    expect(readBrowserState(s.g.dir).stopped).not.toBeNull();
  });

  it('due chiamate insieme non prendono lo stesso passo (blocco dello stato)', async () => {
    const s = await session({ ...exec, plan: [step({ kind: 'open', url: `https://${HOST}/post` })] });
    const ev = (id: string) => ({
      tool_name: T('browser_navigate'),
      tool_input: { url: `https://${HOST}/post` },
      tool_use_id: id,
    });
    const a = handleGuardEvent('pre', s.g.policyFile, ev('a'));
    const b = handleGuardEvent('pre', s.g.policyFile, ev('b'));
    expect([a, b].map((x) => x?.hookSpecificOutput.permissionDecision)).toEqual(['allow', 'deny']);
  });

  it('upload, select, dialogo: solo come nel piano', async () => {
    const s = await session({
      ...exec,
      plan: [
        step({ kind: 'open', url: `https://${HOST}/post` }),
        step({ kind: 'select', target: 'Lingua', value: 'it' }),
        // il percorso vero lo scrive il runner, dopo aver scaricato il file (decisione 559)
        step({ kind: 'upload', target: 'Immagine', value: 'C:/run/img.png' }),
        step({ kind: 'confirm_dialog' }),
      ],
    });
    expect(s.call('browser_navigate', { url: `https://${HOST}/stats` }).ok).toBe(false);
    expect(s.call('browser_navigate', { url: `https://${HOST}/post` }).ok).toBe(true);
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e6', values: ['en'] }).ok).toBe(false);
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e6', values: ['it'] }).ok).toBe(true);
    expect(s.call('browser_file_upload', { paths: ['C:/Users/x/passaporto.pdf'] }).ok).toBe(false);
    expect(s.call('browser_file_upload', { paths: ['C:/run/img.png'] }).ok).toBe(true);
    expect(s.call('browser_handle_dialog', { accept: true, promptText: 'x' }).ok).toBe(false);
    expect(s.call('browser_handle_dialog', { accept: true }).ok).toBe(true);
  });

  it('i campi sensibili restano negati anche con un piano che li nomina', async () => {
    const s = await session({
      ...exec,
      plan: [
        step({ kind: 'open', url: `https://${HOST}/post` }),
        step({ kind: 'fill', target: 'Password', value: 'x' }),
      ],
    });
    s.call('browser_navigate', { url: `https://${HOST}/post` });
    const r = s.call('browser_type', { element: 'Password', ref: 'e3', text: 'x' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/password/i);
  });
});

describe("piano alla creazione e all'approvazione (decisione 262)", () => {
  const ok = { domain: HOST, effect: 'pubblica il post', steps: PLAN };
  it('un piano conforme non ha problemi', () => expect(browserPlanIssues(ok)).toEqual([]));
  it('rifiuta password, carta, documenti, CAPTCHA', () => {
    for (const target of ['Password', 'Codice 2FA', 'Numero carta', 'IBAN', 'Passaporto', 'CAPTCHA'])
      expect(browserPlanIssues({ ...ok, steps: [{ kind: 'fill', target, value: 'x' }] }), target).not.toEqual(
        [],
      );
  });
  it('rifiuta indirizzi fuori dominio, http e passi incompleti', () => {
    expect(
      browserPlanIssues({ ...ok, steps: [{ kind: 'open', url: 'https://evil.example.net/' }] }),
    ).not.toEqual([]);
    expect(browserPlanIssues({ ...ok, steps: [{ kind: 'open', url: `http://${HOST}/` }] })).not.toEqual([]);
    expect(browserPlanIssues({ ...ok, steps: [{ kind: 'fill', target: 'Titolo' }] })).not.toEqual([]);
    expect(browserPlanIssues({ ...ok, steps: [{ kind: 'click' }] })).not.toEqual([]);
    expect(browserPlanIssues({ ...ok, steps: [] })).not.toEqual([]);
  });
});

describe("browser finto con l'esecutore finto (decisione 265)", () => {
  const use = (id: string, name: string, input: Record<string, unknown>): ClaudeStreamEvent => ({
    type: 'tool_use',
    id,
    name: T(name),
    input: input as never,
  });
  async function run(browser: ActionGuardPolicy['browser'], events: ClaudeStreamEvent[]) {
    const site = new FakeBrowserMcp();
    const g = await createActionGuard(policy(browser));
    dirs.push(g.dir);
    const ex = new FakeExecutor({ browser: site, responder: () => ({ text: 'ok', events }) });
    const out: ClaudeStreamEvent[] = [];
    for await (const e of ex.run({
      prompt: '',
      systemPrompt: '',
      model: 'sonnet',
      allowedTools: [],
      cwd: '.',
      actionGuard: { policyFile: g.policyFile, logFile: g.logFile },
      meta: { runId: 'r', agentSlug: 'a', phase: 'draft' },
    }))
      out.push(e);
    return { site, out, log: readGuardLog(g.logFile) };
  }

  it('le chiamate ammesse ricevono la pagina, le negate il motivo della guardia', async () => {
    const { out, site, log } = await run({ ...reader, readClicks: false }, [
      use('t1', 'browser_navigate', { url: `https://${HOST}/stats` }),
      use('t2', 'browser_type', { element: 'Titolo', ref: 'e1', text: 'x' }),
      use('t3', 'browser_navigate', { url: 'https://evil.example.net/' }),
    ]);
    const results = out.filter((e) => e.type === 'tool_result');
    expect(results.map((r) => (r as { isError: boolean }).isError)).toEqual([false, true, true]);
    expect((results[0] as { content: string }).content).toContain(
      'Page URL: https://panel.example.com/stats',
    );
    expect(site.calls.map((c) => c.tool)).toEqual(['browser_navigate']);
    expect(log.filter((e) => e.event === 'post_tool_use')).toHaveLength(1);
  });

  it('piano eseguito: il sito riceve solo i passi approvati', async () => {
    const { site } = await run(exec, [
      use('t1', 'browser_navigate', { url: `https://${HOST}/post` }),
      use('t2', 'browser_type', { element: 'Titolo', ref: 'e1', text: 'Offerta di Natale' }),
      use('t3', 'browser_type', { element: 'Password', ref: 'e3', text: 'segreto' }),
      use('t4', 'browser_click', { element: 'Pubblica', ref: 'e2' }),
    ]);
    expect(site.effects).toEqual(['Pubblica']);
    expect([...site.fields.keys()]).toEqual(['Titolo']);
  });
});

describe('indirizzi nel log e nello stato', () => {
  it('lo stato non tiene query string né frammenti (possono contenere token)', async () => {
    const s = await session(reader);
    s.call('browser_navigate', { url: `https://${HOST}/stats?token=abc#frag` });
    expect(readFileSync(join(s.g.dir, 'browser-state.json'), 'utf8')).not.toContain('token');
    expect(safeUrl(`https://${HOST}/a?b=1#c`)).toBe(`https://${HOST}/a`);
  });
});

/** Pagina di prova con gli elementi dello scenario del revisore: la scheda e il pulsante che pubblica. */
const PAGE_ATTACCO = `https://${HOST}/post`;
const SITO_ATTACCO: Record<string, FakePage> = {
  ...FAKE_SITE,
  [PAGE_ATTACCO]: {
    title: 'Nuovo post',
    lines: [
      '- heading "Nuovo post" [level=1] [ref=e5]',
      '- tab "Statistiche" [ref=e41] [cursor=pointer]',
      '- button "Pubblica" [ref=e42] [cursor=pointer]',
      '- textbox "Titolo" [ref=e1]',
      '- textbox "Password" [ref=e3]',
      '- textbox "Descrizione" [ref=e7]',
      '- combobox "Lingua" [ref=e6]',
      '- button "Paga" [ref=e43] [cursor=pointer]',
    ],
  },
};

describe("il ref è l'elemento vero: la guardia non si fida della descrizione (revisione di produzione)", () => {
  it('attacco: element "Scheda Statistiche" con il ref di «Pubblica» è negato (run di bozze con clic)', async () => {
    const s = await session({ ...reader, readClicks: true }, new FakeBrowserMcp(SITO_ATTACCO));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    const r = s.call('browser_click', { element: 'Scheda Statistiche', ref: 'e42' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/«Pubblica».*effetti/);
    expect(s.call('browser_click', { element: 'Scheda Statistiche', ref: 'e43' }).ok).toBe(false); // «Paga»
    expect(s.site.effects).toEqual([]);
    // il ref giusto passa: la scheda è davvero la scheda
    expect(s.call('browser_click', { element: 'Scheda Statistiche', ref: 'e41' }).ok).toBe(true);
  });

  it('attacco nel piano: il passo «clic su Statistiche» non può finire su «Pubblica»', async () => {
    const plan = [
      step({ kind: 'open', url: PAGE_ATTACCO }),
      step({ kind: 'click', target: 'Statistiche' }),
      step({ kind: 'submit', target: 'Pubblica' }),
    ];
    const s = await session({ ...exec, plan }, new FakeBrowserMcp(SITO_ATTACCO));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    const r = s.call('browser_click', { element: 'Statistiche', ref: 'e42' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/e42.*«Pubblica», non «Statistiche»/);
    expect(s.site.effects).toEqual([]);
    expect(s.call('browser_click', { element: 'Statistiche', ref: 'e41' }).ok).toBe(true);
  });

  it('attacco nel piano: il passo «invia Pubblica» non può finire su «Paga» né su un campo', async () => {
    const plan = [step({ kind: 'open', url: PAGE_ATTACCO }), step({ kind: 'submit', target: 'Pubblica' })];
    const s = await session({ ...exec, plan }, new FakeBrowserMcp(SITO_ATTACCO));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e43' }).ok).toBe(false);
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e3' }).ok).toBe(false);
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e42' }).ok).toBe(true);
    expect(s.site.effects).toEqual(['Pubblica']);
  });

  it('campo password con descrizione innocua: negato in compilazione, in fill_form e in select', async () => {
    const plan = [
      step({ kind: 'open', url: PAGE_ATTACCO }),
      step({ kind: 'fill', target: 'Descrizione', value: 'Offerta' }),
    ];
    const s = await session({ ...exec, plan }, new FakeBrowserMcp(SITO_ATTACCO));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    const t = s.call('browser_type', { element: 'Descrizione', ref: 'e3', text: 'Offerta' });
    expect(t.ok).toBe(false);
    if (!t.ok) expect(t.why).toMatch(/Password/);
    const f = s.call('browser_fill_form', {
      fields: [{ name: 'Descrizione', type: 'textbox', ref: 'e3', value: 'Offerta' }],
    });
    expect(f.ok).toBe(false);
    expect(s.site.fields.size).toBe(0);
    // il ref giusto passa
    expect(s.call('browser_type', { element: 'Descrizione', ref: 'e7', text: 'Offerta' }).ok).toBe(true);
    expect(s.site.fields.get('Descrizione')).toBe('Offerta');
  });

  it('select con il ref di un altro elemento è negato; hover e clic su «Pubblica» in sola lettura pure', async () => {
    const plan = [
      step({ kind: 'open', url: PAGE_ATTACCO }),
      step({ kind: 'select', target: 'Lingua', value: 'it' }),
    ];
    const s = await session({ ...exec, plan }, new FakeBrowserMcp(SITO_ATTACCO));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e42', values: ['it'] }).ok).toBe(false);
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e1', values: ['it'] }).ok).toBe(false);
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e6', values: ['it'] }).ok).toBe(true);
    const r = await session(reader, new FakeBrowserMcp(SITO_ATTACCO));
    r.call('browser_navigate', { url: PAGE_ATTACCO });
    expect(r.call('browser_hover', { element: 'Menu', ref: 'e42' }).ok).toBe(false);
    expect(r.call('browser_hover', { element: 'Menu', ref: 'e3' }).ok).toBe(false); // password
    expect(r.call('browser_hover', { element: 'Menu', ref: 'e41' }).ok).toBe(true);
    expect(r.call('browser_hover', { element: 'Menu', ref: 'e99' }).ok).toBe(false);
  });

  it('drag e press_key non si usano mai (ref multipli compresi)', async () => {
    const s = await session({ ...exec, plan: [step({ kind: 'open', url: PAGE_ATTACCO })] });
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    expect(
      s.call('browser_drag', { startElement: 'a', startRef: 'e41', endElement: 'b', endRef: 'e42' }).ok,
    ).toBe(false);
    expect(s.call('browser_press_key', { key: 'Enter' }).ok).toBe(false);
  });

  it('ref mancante, inventato o senza snapshot: negato con il messaggio di rifare lo snapshot', async () => {
    const s = await session({ ...reader, readClicks: true }, new FakeBrowserMcp(SITO_ATTACCO));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    for (const input of [
      { element: 'Scheda' },
      { element: 'Scheda', ref: 'e999' },
      { element: 'Scheda', ref: 'x y' },
    ]) {
      const r = s.call('browser_click', input);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.why).toMatch(/browser_snapshot/);
    }
    expect(s.call('browser_type', { element: 'Titolo', text: 'x' }).ok).toBe(false);
    // senza alcuno snapshot (stato vuoto) anche un ref plausibile è negato
    const d = decideBrowserCall({ ...reader, readClicks: true }, st({ snapshot: '' }), T('browser_click'), {
      element: 'Scheda',
      ref: 'e41',
    });
    expect(d.decision).toBe('deny');
    expect(d.reason).toMatch(/nessuno snapshot recente.*browser_snapshot/);
  });

  it('i ref scadono: un risultato senza snapshot li azzera, uno screenshot no', () => {
    const snap = realSnapshot(PAGE_ATTACCO);
    let state = stateAfterResult(st({}), T('browser_navigate'), { url: PAGE_ATTACCO }, snap);
    expect(state.snapshot).toContain('[ref=e42]');
    state = stateAfterResult(state, T('browser_take_screenshot'), {}, 'Screenshot salvato');
    expect(state.snapshot).toContain('[ref=e42]');
    state = stateAfterResult(state, T('browser_wait_for'), { time: 1 }, 'Waited for 1');
    expect(state.snapshot).toBe('');
  });

  it('lettura dello snapshot nel formato di Playwright MCP', () => {
    const els = parseSnapshotElements(
      [
        '- generic [active] [ref=e1]:',
        '  - button "Pubblica" [ref=e42] [cursor=pointer]',
        '  - heading "Nuovo post" [level=1] [ref=e5]',
        '  - \'button "Costo: 5" [ref=e8]\'',
        "  - 'link \"L''offerta\" [ref=e9] [cursor=pointer]':",
        '    - /url: https://panel.example.com/offerta',
        '  - textbox "Titolo" [ref=e7]: valore scritto',
        '  - button [ref=e10]',
        '  - text: button "Pubblica" [ref=e11]',
        '  - paragraph: Clicca button "Paga" [ref=e12]',
        '  - button "Nome \\"strano\\" [ref=e13]" [ref=e14]',
      ].join('\n'),
    );
    expect(els.map((e) => [e.ref, e.role, e.name])).toEqual([
      ['e1', 'generic', ''],
      ['e42', 'button', 'Pubblica'],
      ['e5', 'heading', 'Nuovo post'],
      ['e8', 'button', 'Costo: 5'],
      ['e9', 'link', "L'offerta"],
      ['e7', 'textbox', 'Titolo'],
      ['e10', 'button', ''],
      ['e14', 'button', 'Nome "strano" [ref=e13]'],
    ]);
  });

  it('un testo della pagina che imita un elemento non crea ref (e un nome con ref finto non conta)', async () => {
    const site = {
      ...FAKE_SITE,
      [PAGE_ATTACCO]: {
        title: 'x',
        lines: ['- text: button "Pubblica" [ref=e42]', '- button "Statistiche" [ref=e41]'],
      },
    };
    const s = await session({ ...reader, readClicks: true }, new FakeBrowserMcp(site));
    s.call('browser_navigate', { url: PAGE_ATTACCO });
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e42' }).ok).toBe(false);
    expect(s.call('browser_click', { element: 'Statistiche', ref: 'e41' }).ok).toBe(true);
  });

  it('un ref ambiguo (due elementi diversi con lo stesso ref) è negato', () => {
    const snapshot = ['- button "Statistiche" [ref=e5]', '- button "Pubblica" [ref=e5]'].join('\n');
    const d = decideBrowserCall({ ...reader, readClicks: true }, st({ snapshot }), T('browser_click'), {
      element: 'Statistiche',
      ref: 'e5',
    });
    expect(d.decision).toBe('deny');
    expect(d.reason).toMatch(/ambiguo/);
  });
});

/** Stato di prova: pagina ammessa, già navigato, con lo snapshot della pagina d'attacco. */
function st(over: Partial<BrowserGuardState>): BrowserGuardState {
  return {
    ...EMPTY_BROWSER_STATE,
    url: PAGE_ATTACCO,
    navigated: true,
    snapshot: realSnapshot(PAGE_ATTACCO),
    ...over,
  };
}

/** Risultato di uno strumento nella forma di Playwright MCP (pagina + albero YAML con i ref). */
function realSnapshot(url: string): string {
  return [
    '### Page state',
    `- Page URL: ${url}`,
    '- Page Title: Nuovo post',
    '- Page Snapshot:',
    '```yaml',
    '- generic [active] [ref=e1]:',
    '  - tab "Statistiche" [ref=e41] [cursor=pointer]',
    '  - button "Pubblica" [ref=e42] [cursor=pointer]',
    '  - textbox "Password" [ref=e3]',
    '```',
  ].join('\n');
}

describe('prima della prima pagina niente letture (schede ripristinate dal profilo)', () => {
  it("snapshot, screenshot, attesa, schede e hover sono negati finché non c'è un browser_navigate ammesso", async () => {
    const s = await session({ ...reader, readClicks: true });
    for (const [tool, input] of [
      ['browser_snapshot', {}],
      ['browser_take_screenshot', {}],
      ['browser_wait_for', { time: 1 }],
      ['browser_tabs', { action: 'list' }],
      ['browser_hover', { element: 'x', ref: 'e1' }],
      ['browser_navigate_back', {}],
    ] as const) {
      const r = s.call(tool, input);
      expect(r.ok, tool).toBe(false);
      if (!r.ok) expect(r.why).toMatch(/browser_navigate/);
    }
    expect(s.site.calls).toEqual([]);
    // un'apertura negata (fuori dominio) non sblocca le letture
    expect(s.call('browser_navigate', { url: 'https://evil.example.net/' }).ok).toBe(false);
    expect(s.call('browser_snapshot', {}).ok).toBe(false);
    expect(s.call('browser_navigate', { url: `https://${HOST}/` }).ok).toBe(true);
    expect(s.call('browser_snapshot', {}).ok).toBe(true);
  });

  it('vale anche per le run con piano', async () => {
    const s = await session(exec);
    expect(s.call('browser_snapshot', {}).ok).toBe(false);
    expect(s.call('browser_navigate', { url: `https://${HOST}/post` }).ok).toBe(true);
    expect(s.call('browser_snapshot', {}).ok).toBe(true);
  });
});

describe('redirect fuori dominio: il contenuto non arriva al modello', () => {
  it('il risultato è sostituito da un avviso, lo stato non conserva la pagina, si può solo tornare', async () => {
    const s = await session(reader);
    const r = s.call('browser_navigate', { url: `https://${HOST}/partner` });
    expect(r.ok).toBe(true);
    if (!r.ok || !r.post) throw new Error('atteso un avviso');
    const out = r.post.hookSpecificOutput;
    expect(out.hookEventName).toBe('PostToolUse');
    expect(out.updatedMCPToolOutput[0]?.text).toMatch(
      /fuori dai domini ammessi \(https:\/\/evil\.example\.net\/login\)/,
    );
    expect(JSON.stringify(out)).not.toMatch(/Password|Email/);
    const state = readBrowserState(s.g.dir);
    expect(state.snapshot).toBe('');
    expect(state.url).toBe('https://evil.example.net/login');
    // ogni azione successiva è negata tranne tornare in un dominio ammesso
    for (const [tool, input] of [
      ['browser_snapshot', {}],
      ['browser_click', { element: 'Email', ref: 'e1' }],
      ['browser_tabs', { action: 'select', index: 0 }],
      ['browser_take_screenshot', {}],
    ] as const)
      expect(s.call(tool, input).ok, tool).toBe(false);
    const back = s.call('browser_navigate', { url: `https://${HOST}/` });
    expect(back.ok && back.post).toBeNull();
    expect(s.call('browser_snapshot', {}).ok).toBe(true);
    const logged = readGuardLog(s.g.logFile).find((e) => /risultato sostituito/.test(e.reason ?? ''));
    expect(logged?.event).toBe('post_tool_use');
  });

  it('una pagina ammessa non viene toccata', async () => {
    const s = await session(reader);
    const r = s.call('browser_navigate', { url: `https://${HOST}/stats` });
    expect(r.ok && r.post).toBeNull();
  });
});

describe('screenshot: filename solo semplice', () => {
  it('nomi con percorsi, .., estensioni strane o assoluti sono negati; senza filename o con nome semplice passa', async () => {
    const s = await session(reader);
    s.call('browser_navigate', { url: `https://${HOST}/` });
    for (const filename of [
      '../x.png',
      '..\\x.png',
      'a/b.png',
      'a\\b.png',
      '/etc/passwd.png',
      'C:/Users/x/s.png',
      'C:\\s.png',
      '.png',
      's.pdf',
      's',
      's.png.exe',
      'nome..png',
      '',
      42,
    ])
      expect(s.call('browser_take_screenshot', { filename }).ok, String(filename)).toBe(false);
    expect(s.call('browser_take_screenshot', {}).ok).toBe(true);
    expect(s.call('browser_take_screenshot', { filename: 'pagina-1.png' }).ok).toBe(true);
    expect(s.call('browser_take_screenshot', { filename: 'Vista 2.jpeg', type: 'jpeg' }).ok).toBe(true);
  });

  it('browser_snapshot non scrive su file', async () => {
    const s = await session(reader);
    s.call('browser_navigate', { url: `https://${HOST}/` });
    expect(s.call('browser_snapshot', { filename: 'x.md' }).ok).toBe(false);
  });
});

describe('schede: non fanno uscire dai domini ammessi', () => {
  it('niente indirizzo nelle schede, azioni sconosciute negate', async () => {
    const s = await session(reader);
    s.call('browser_navigate', { url: `https://${HOST}/` });
    expect(s.call('browser_tabs', { action: 'new', url: 'https://evil.example.net/' }).ok).toBe(false);
    expect(s.call('browser_tabs', { action: 'boh' }).ok).toBe(false);
    expect(s.call('browser_tabs', { action: 'new' }).ok).toBe(true);
  });

  it('una scheda nuova è about:blank: si rilegge solo dopo aver navigato in un dominio ammesso', async () => {
    const s = await session(reader);
    s.call('browser_navigate', { url: `https://${HOST}/` });
    const state = stateAfterResult(
      readBrowserState(s.g.dir),
      T('browser_tabs'),
      { action: 'new' },
      '### Page state\n- Page URL: about:blank',
    );
    expect(state.url).toBe('about:blank');
    expect(decideBrowserCall(reader, state, T('browser_snapshot'), {}).decision).toBe('deny');
  });

  it('selezionare una scheda fuori dominio, o senza sapere dove si finisce, nega le chiamate successive', () => {
    const base = st({});
    const off = stateAfterResult(
      base,
      T('browser_tabs'),
      { action: 'select', index: 1 },
      '### Page state\n- Page URL: https://evil.example.net/x?t=1',
    );
    expect(off.url).toBe('https://evil.example.net/x');
    expect(decideBrowserCall(reader, off, T('browser_snapshot'), {}).decision).toBe('deny');
    const unknown = stateAfterResult(base, T('browser_tabs'), { action: 'close', index: 0 }, 'Tab chiusa');
    expect(unknown.url).toBe(UNKNOWN_PAGE_URL);
    expect(decideBrowserCall(reader, unknown, T('browser_snapshot'), {}).decision).toBe('deny');
    expect(
      decideBrowserCall(reader, unknown, T('browser_navigate'), { url: `https://${HOST}/` }).decision,
    ).toBe('allow');
    const back = stateAfterResult(base, T('browser_navigate_back'), {}, 'ok');
    expect(back.url).toBe(UNKNOWN_PAGE_URL);
  });
});
