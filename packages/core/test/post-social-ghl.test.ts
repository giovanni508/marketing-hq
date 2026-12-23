import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ACTION_GUARD_SCRIPT,
  type ActionGuardFiles,
  type ActionGuardPolicy,
  buildExpectedWriteCall,
  createActionGuard,
  createdId,
  type Draft,
  type ExpectedWriteCall,
  fillCallRefs,
  handleGuardEvent,
  payloadCoherenceIssue,
  readGuardLog,
  reconcileEditedPayload,
  type SocialPostPayload,
  socialPostCallIssue,
  socialPostCalls,
  socialPostIsLate,
  socialPostIssues,
  uploadedUrl,
  withSocialPostCalls,
} from '../src/index.ts';

const DRAFT = '00000000-0000-4000-8000-00000000d055';
const TOOL = 'mcp__claude_ai_GHL__execute_operation';
const FB = 'aF3K_fb';
const IG = 'aF3K_ig';

const post = (over: Partial<SocialPostPayload> = {}): SocialPostPayload =>
  withSocialPostCalls({
    socialPlanId: 'piano-1',
    itemRef: 'U1',
    canali: ['facebook', 'instagram'],
    formato: 'carosello',
    scheduledAt: '2027-01-08T17:30:00.000Z',
    caption: 'Tre esercizi per la schiena.\n\n#palestra #schiena',
    media: [
      { driveFileId: 'file_uno_123', nome: 'U1-1.png', tipo: 'image/png' },
      { driveFileId: 'file_due_456', nome: 'U1-2.jpg', tipo: 'image/jpeg' },
    ],
    account: [
      { id: FB, canale: 'facebook', nome: 'Palestra Demo' },
      { id: IG, canale: 'instagram', nome: '@palestrademo' },
    ],
    utente: { id: 'usr_ghl_1', nome: 'Agenzia' },
    locationId: 'loc_demo_001',
    ...over,
  });

const accounts = [
  { service: 'ghl', kind: 'location', externalId: 'loc_demo_001' },
  { service: 'ghl', kind: 'facebook', externalId: FB },
  { service: 'ghl', kind: 'instagram', externalId: IG },
  { service: 'ghl', kind: 'user', externalId: 'usr_ghl_1' },
];

const build = (payload: unknown, linked = accounts) =>
  buildExpectedWriteCall({
    draft: { id: DRAFT, payload } as Draft,
    action: {
      id: 'pubblica-post',
      mcpOperations: ['upload-media-content', 'create-post'],
      inputSchema: { type: 'object', properties: {} },
      maxMcpCalls: 11,
    },
    writeTool: 'execute_operation',
    toolNames: [TOOL],
    accounts: linked,
  });

describe('un post con il pianificatore social di GoHighLevel', () => {
  it('le chiamate si ricavano dal post: un caricamento per file, poi il post programmato', () => {
    const calls = socialPostCalls(post());
    expect(calls.map((c) => c.operationId)).toEqual([
      'upload-media-content',
      'upload-media-content',
      'create-post',
    ]);
    expect(calls[2]?.params).toEqual({
      body: {
        type: 'post',
        accountIds: [FB, IG],
        summary: 'Tre esercizi per la schiena.\n\n#palestra #schiena',
        media: [
          { url: 'hq:upload:1', type: 'image/png' },
          { url: 'hq:upload:2', type: 'image/jpeg' },
        ],
        status: 'scheduled',
        scheduleDate: '2027-01-08T17:30:00.000Z',
        userId: 'usr_ghl_1',
      },
    });
  });

  it('dice in parole semplici cosa le piattaforme rifiutano', () => {
    const issues = (over: Partial<SocialPostPayload>) => socialPostIssues(post(over)).join('; ');
    const one = [{ driveFileId: 'f1', nome: 'a.png', tipo: 'image/png' }];
    const video = [{ driveFileId: 'v1', nome: 'a.mp4', tipo: 'video/mp4' }];
    expect(issues({})).toBe('');
    expect(issues({ formato: 'post', media: one })).toBe('');
    expect(issues({ formato: 'post', media: [] })).toContain('Instagram vuole sempre un’immagine');
    expect(issues({ formato: 'post', media: [], canali: ['facebook'] })).toBe('');
    expect(issues({ formato: 'reel', media: one })).toContain('un solo video');
    expect(issues({ formato: 'reel', media: video })).toBe('');
    expect(issues({ formato: 'storia', media: one })).toContain('una storia non ha testo');
    expect(issues({ formato: 'storia', media: one, caption: undefined })).toBe('');
    expect(issues({ formato: 'carosello', media: one })).toContain('da 2 a 10');
    expect(issues({ caption: '' })).toContain('manca il testo');
    expect(issues({ caption: 'x'.repeat(2201) })).toContain('2200');
    expect(issues({ caption: '😀'.repeat(2200) })).toBe('');
    expect(issues({ caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ') })).toContain('30');
    expect(issues({ media: [...one, { ...one[0], nome: 'b.webp', tipo: 'image/webp' }] as never })).toContain(
      'JPG o PNG',
    );
  });

  it('la guardia lascia passare solo il post che si vede, dagli account del cliente', () => {
    const ok = build(post());
    expect(ok.ok && ok.calls).toHaveLength(3);
    expect(ok.ok && ok.calls[2]?.input).toMatchObject({
      operationId: 'create-post',
      locationId: 'loc_demo_001',
      idempotencyKey: `${DRAFT}-3`,
    });
    const why = (payload: unknown, linked = accounts) => {
      const r = build(payload, linked);
      return r.ok ? 'ok' : r.reason;
    };
    const p = post();
    // chiamata con un testo, uno stato o un file diversi da ciò che si vede
    const tampered = (change: (calls: ReturnType<typeof socialPostCalls>) => void) => {
      const calls = structuredClone(socialPostCalls(p));
      change(calls);
      return why({ ...p, mcp: calls });
    };
    const body = (c: { params: Record<string, unknown> } | undefined) =>
      (c as { params: { body: Record<string, unknown> } }).params.body;
    expect(tampered((c) => Object.assign(body(c[2]), { summary: 'altro' }))).toContain('diverse');
    expect(tampered((c) => Object.assign(body(c[2]), { status: 'published' }))).toContain('diverse');
    expect(tampered((c) => Object.assign(body(c[2]), { followUpComment: 'link' }))).toContain('diverse');
    expect(tampered((c) => Object.assign(body(c[0]), { hosted: true }))).toContain('diverse');
    expect(tampered((c) => c.splice(0, 1))).toContain('diverse');
    // account o utente di un altro cliente
    expect(why(p, accounts.slice(0, 2))).toContain('@palestrademo');
    expect(why(p, accounts.slice(0, 3))).toContain('utente');
    expect(why({ ...p, account: p.account?.slice(0, 1) })).toContain('un account per ogni canale');
  });

  it('un segnaposto di file fuori da un post non parte', () => {
    const r = buildExpectedWriteCall({
      draft: {
        id: DRAFT,
        payload: { mcp: { operationId: 'create-tag', params: { body: { name: 'hq:file:abc' } } } },
      } as unknown as Draft,
      action: { id: 'x', mcpOperations: ['create-tag'], inputSchema: { type: 'object', properties: {} } },
      writeTool: 'execute_operation',
      toolNames: [TOOL],
      accounts,
    });
    expect(r.ok ? 'ok' : r.reason).toContain('non carica file');
  });

  it('chi approva cambia testo o data: le chiamate si rifanno da sole', () => {
    const before = post();
    const edited = { ...before, caption: 'Testo nuovo', scheduledAt: '2027-01-09T09:00:00.000Z' };
    expect(payloadCoherenceIssue(edited)).toContain('diverse');
    const r = reconcileEditedPayload(before, edited);
    expect(r.issue).toBeNull();
    expect(socialPostCallIssue(r.payload, accounts)).toBeNull();
    expect(JSON.stringify(r.payload)).toContain('"scheduleDate":"2027-01-09T09:00:00.000Z"');
    expect(reconcileEditedPayload(before, { ...before, caption: '' }).issue).toContain('manca il testo');
  });

  it('una data passata, o quasi, non si programma', () => {
    const at = { scheduledAt: '2027-01-08T17:30:00.000Z' };
    expect(socialPostIsLate(at, new Date('2027-01-08T17:00:00Z'))).toBe(false);
    expect(socialPostIsLate(at, new Date('2027-01-08T17:28:00Z'))).toBe(true);
  });
});

describe('i file dentro la chiamata: la guardia scambia i segnaposto', () => {
  let guard: ActionGuardFiles | null = null;
  afterEach(async () => {
    await guard?.cleanup();
    guard = null;
  });
  const bytes = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, n]);
  const b64 = (n: number) => Buffer.from(bytes(n)).toString('base64');

  const start = async () => {
    const r = build(post());
    if (!r.ok) throw new Error(r.reason);
    const policy: ActionGuardPolicy = {
      version: 1,
      draftId: DRAFT,
      mcpReadTools: [],
      write: r.call,
      writes: r.calls,
      nonMcpTools: ['ToolSearch'],
    };
    guard = await createActionGuard(policy, undefined, [
      { ref: 'hq:file:file_uno_123', bytes: bytes(1) },
      { ref: 'hq:file:file_due_456', bytes: bytes(2) },
    ]);
    return { calls: r.calls, file: guard.policyFile, log: guard.logFile };
  };
  const ev = (id: string, input: unknown, response?: unknown) => ({
    tool_name: TOOL,
    tool_use_id: id,
    tool_input: input,
    ...(response === undefined ? {} : { tool_response: response }),
  });
  const reply = (o: unknown) => [{ type: 'text', text: JSON.stringify({ status: 201, data: o }) }];
  const call = (calls: ExpectedWriteCall[], i: number) => calls[i]?.input as Record<string, unknown>;

  it('carica i file, usa gli indirizzi ricevuti nel post e tiene l’id creato', async () => {
    const { calls, file, log } = await start();
    for (const [i, url] of ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.jpg'].entries()) {
      const out = handleGuardEvent('pre', file, ev(`u${i}`, call(calls, i)));
      const sent = out?.hookSpecificOutput.updatedInput;
      expect(out?.hookSpecificOutput.permissionDecision).toBe('allow');
      expect(sent).toMatchObject({ params: { body: { file: { base64: b64(i + 1) } } } });
      handleGuardEvent('post', file, ev(`u${i}`, sent, reply({ fileId: `f${i}`, url })));
    }
    const out = handleGuardEvent('pre', file, ev('p', call(calls, 2)));
    const sent = out?.hookSpecificOutput.updatedInput;
    expect(sent).toMatchObject({
      params: {
        body: {
          status: 'scheduled',
          media: [{ url: 'https://cdn.example.com/a.png' }, { url: 'https://cdn.example.com/b.jpg' }],
        },
      },
    });
    handleGuardEvent('post', file, ev('p', sent, reply({ results: { post: { _id: '66f0aa11bb22' } } })));
    const done = readGuardLog(log).filter((e) => e.event === 'post_tool_use');
    expect(done.map((e) => e.matches)).toEqual([true, true, true]);
    expect(done[2]?.createdId).toBe('66f0aa11bb22');
    // nel registro della guardia non finiscono i file
    expect(readFileSync(log, 'utf8')).not.toContain(b64(1));
  });

  it('Claude scrive l’indirizzo vero al posto del segnaposto: è lo stesso file, passa', async () => {
    const { calls, file } = await start();
    const urls = ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.jpg'];
    for (const [i, url] of urls.entries()) {
      const sent = handleGuardEvent('pre', file, ev(`u${i}`, call(calls, i)))?.hookSpecificOutput
        .updatedInput;
      handleGuardEvent('post', file, ev(`u${i}`, sent, reply({ url })));
    }
    const resolved = fillCallRefs(call(calls, 2), (r) => urls[Number(r.split(':')[2]) - 1] ?? null).value;
    expect(handleGuardEvent('pre', file, ev('p', resolved))?.hookSpecificOutput.permissionDecision).toBe(
      'allow',
    );
    const other = JSON.parse(JSON.stringify(resolved).replace('a.png', 'altra.png'));
    const second = await start();
    expect(handleGuardEvent('pre', second.file, ev('p', other))?.hookSpecificOutput.permissionDecision).toBe(
      'deny',
    );
  });

  it('se un caricamento non dà un indirizzo, il post non parte', async () => {
    const { calls, file } = await start();
    for (const i of [0, 1]) {
      const sent = handleGuardEvent('pre', file, ev(`u${i}`, call(calls, i)))?.hookSpecificOutput
        .updatedInput;
      handleGuardEvent(
        'post',
        file,
        ev(`u${i}`, sent, reply(i === 0 ? { url: 'https://cdn.example.com/a' } : {})),
      );
    }
    const out = handleGuardEvent('pre', file, ev('p', call(calls, 2)));
    expect(out?.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(out?.hookSpecificOutput.permissionDecisionReason).toContain('chiamata 2');
  });

  it('se lo scambio non è avvenuto (input partito con il segnaposto) la chiamata non risulta fatta', async () => {
    const { calls, file, log } = await start();
    handleGuardEvent('pre', file, ev('u0', call(calls, 0)));
    handleGuardEvent('post', file, ev('u0', call(calls, 0), reply({ url: 'https://cdn.example.com/a' })));
    expect(readGuardLog(log).at(-1)?.matches).toBe(false);
  });

  it('lo script vero dell’hook restituisce l’input con il file', async () => {
    const { calls, file } = await start();
    const r = spawnSync(process.execPath, [ACTION_GUARD_SCRIPT, 'pre', file], {
      input: JSON.stringify(ev('u0', call(calls, 0))),
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.updatedInput.params.body.file.base64).toBe(b64(1));
  });

  it('legge indirizzo e id dalle risposte, anche dentro testo JSON', () => {
    expect(uploadedUrl(reply({ fileId: 'x', url: 'https://a.example.com/x.png' }))).toBe(
      'https://a.example.com/x.png',
    );
    expect(uploadedUrl(reply({ url: 'http://a.example.com/x.png' }))).toBeNull();
    expect(uploadedUrl('niente')).toBeNull();
    expect(createdId(reply({ traceId: 'zzzzzz', results: { post: { _id: 'abc123def' } } }))).toBe(
      'abc123def',
    );
    expect(createdId(reply({ success: true }))).toBeNull();
  });
});
