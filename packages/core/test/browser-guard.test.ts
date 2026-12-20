import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type ActionGuardPolicy,
  BROWSER_EFFECT_WORDS,
  BROWSER_SENSITIVE_FIELD,
  BROWSER_TOOL_PREFIX,
  browserHostAllowed,
  browserPlanIssues,
  type ClaudeStreamEvent,
  createActionGuard,
  EFFECT_WORDS,
  FAKE_BROWSER_INJECTION,
  FakeBrowserMcp,
  FakeExecutor,
  type GuardPlanStep,
  handleGuardEvent,
  hostAllowed,
  readBrowserState,
  readGuardLog,
  SENSITIVE_FIELD,
  safeUrl,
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
    handleGuardEvent('post', g.policyFile, {
      tool_name: T(tool),
      tool_input: input,
      tool_response: res.content,
      tool_use_id: id,
    });
    return { ok: true as const, res };
  };
  return { g, call, site };
}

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
      expect(s.call('browser_click', { element: el, ref: 'e9' }).ok, el).toBe(false);
    expect(s.call('browser_click', { ref: 'e9' }).ok).toBe(false);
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
    const site = new FakeBrowserMcp();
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
    const r = s.call('browser_click', { element: 'Pubblica', ref: 'e1' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/pagina diversa dal piano/);
    expect(readBrowserState(s.g.dir).stopped).toMatch(/pagina diversa/);
    expect(s.call('browser_snapshot', {}).ok).toBe(false); // fermo anche in lettura
    expect(s.call('browser_close', {}).ok).toBe(true); // chiudere si può sempre
    expect(site.effects).toEqual([]);
  });

  it('piano: indirizzo atteso diverso dalla pagina = stop', async () => {
    const s = await session({
      ...exec,
      plan: [
        step({ kind: 'open', url: `https://${HOST}/stats` }),
        step({ kind: 'click', target: 'Pubblica', expect: { urlPrefix: `https://${HOST}/post` } }),
      ],
    });
    s.call('browser_navigate', { url: `https://${HOST}/stats` });
    expect(s.call('browser_click', { element: 'Pubblica', ref: 'e1' }).ok).toBe(false);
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
        step({ kind: 'upload', target: 'Immagine', value: 'C:/run/img.png' }),
        step({ kind: 'confirm_dialog' }),
      ],
    });
    expect(s.call('browser_navigate', { url: `https://${HOST}/stats` }).ok).toBe(false);
    expect(s.call('browser_navigate', { url: `https://${HOST}/post` }).ok).toBe(true);
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e1', values: ['en'] }).ok).toBe(false);
    expect(s.call('browser_select_option', { element: 'Lingua', ref: 'e1', values: ['it'] }).ok).toBe(true);
    expect(s.call('browser_file_upload', { paths: ['C:/Users/x/passaporto.pdf'] }).ok).toBe(false);
    expect(s.call('browser_file_upload', { paths: ['C:/run/img.png'] }).ok).toBe(true);
    expect(s.call('browser_handle_dialog', { accept: true, promptText: 'x' }).ok).toBe(false);
    expect(s.call('browser_handle_dialog', { accept: true }).ok).toBe(true);
  });

  it('i campi sensibili restano negati anche con un piano che li nomina', async () => {
    const s = await session({ ...exec, plan: [step({ kind: 'fill', target: 'Password', value: 'x' })] });
    s.call('browser_navigate', { url: `https://${HOST}/post` });
    expect(s.call('browser_type', { element: 'Password', ref: 'e1', text: 'x' }).ok).toBe(false);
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
      use('t3', 'browser_type', { element: 'Password', ref: 'e2', text: 'segreto' }),
      use('t4', 'browser_click', { element: 'Pubblica', ref: 'e3' }),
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
