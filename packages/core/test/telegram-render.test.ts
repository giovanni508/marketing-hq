import { describe, expect, it } from 'vitest';
import {
  callbackAnswerText,
  cleanLine,
  isButtonUrl,
  normalizeAppUrl,
  noticeText,
  type RenderContext,
  redactSecrets,
  renderOutboxItem,
  TelegramNotice,
  type TelegramOrderStatus,
  textHashOf,
} from '../src/index.ts';
import {
  CLIENT,
  DRAFT_ID,
  item,
  PROPOSAL_ID,
  proposal,
  STATUS_ID,
  statusMessage,
  stubReader,
  tokenOf,
  USER,
} from './telegram-stubs.ts';

const NOW = new Date('2026-12-19T09:42:00Z'); // 10:42 a Roma
const ctx = (over: Partial<RenderContext> = {}): RenderContext => ({
  reader: stubReader(),
  appUrl: 'https://hq.example.test',
  now: () => NOW,
  ...over,
});

describe('avvisi a testo fisso', () => {
  it('ogni avviso ha un testo in italiano; i nomi vengono dal DB', () => {
    for (const n of TelegramNotice.options)
      expect(noticeText(n, { client: 'Palestra Demo', person: 'Ada' }).length).toBeGreaterThan(3);
    expect(noticeText('user_linked', { person: 'Giovanni' })).toBe(
      'Fatto, Giovanni: da ora i tuoi ordini partono come te.',
    );
    expect(noticeText('group_unlinked', { client: 'Palestra Demo' })).toBe(
      'Gruppo scollegato da Palestra Demo.',
    );
    expect(noticeText('code_expired')).toBe("Codice scaduto: generane uno nuovo dall'app.");
    expect(noticeText('order_too_long')).toBe('Ordine troppo lungo (max 1000 caratteri).');
    expect(callbackAnswerText('action_used')).toBe('Già usato.');
    expect(callbackAnswerText(null)).toBeNull();
  });
});

describe('proposta di ordine', () => {
  const buttons = async () => [
    { token: tokenOf(1), kind: 'order_go' as const, usedAt: null, expiresAt: '2026-12-19T10:30:00Z' },
    { token: tokenOf(2), kind: 'order_cancel' as const, usedAt: null, expiresAt: '2026-12-19T10:30:00Z' },
  ];
  it('mostra TUTTO il testo che partirà, mai tagliato né riscritto, con Vai e Annulla', async () => {
    const text =
      `${'prepara le risposte alle recensioni, '.repeat(27)}fine <b>grassetto</b> https://esempio.it/x`.slice(
        0,
        1000,
      );
    const r = await renderOutboxItem(
      item({ intent: { type: 'order_proposal', proposalId: PROPOSAL_ID } }),
      ctx({
        reader: stubReader({
          actionsOf: buttons,
          proposal: async () => ({
            proposal: proposal({ text }),
            clientName: 'Palestra Demo',
            requesterName: 'G',
            confirmerName: null,
          }),
        }),
      }),
    );
    expect(r?.text).toBe(`Ho capito: «${text}». Lo passo a Zeno per Palestra Demo?`);
    expect(r?.buttons).toEqual([
      [
        { kind: 'callback', text: 'Vai', data: `hq:${tokenOf(1)}` },
        { kind: 'callback', text: 'Annulla', data: `hq:${tokenOf(2)}` },
      ],
    ]);
    expect(
      Math.max(
        ...r!.buttons
          .flat()
          .map((b) => (b.kind === 'callback' ? new TextEncoder().encode(b.data).length : 0)),
      ),
    ).toBe(35);
  });

  it('una proposta non più in attesa non si manda', async () => {
    for (const status of ['cancelled', 'launching', 'expired'] as const) {
      const r = await renderOutboxItem(
        item({ intent: { type: 'order_proposal', proposalId: PROPOSAL_ID } }),
        ctx({
          reader: stubReader({
            proposal: async () => ({
              proposal: proposal({ status }),
              clientName: 'X',
              requesterName: 'Y',
              confirmerName: null,
            }),
          }),
        }),
      );
      expect(r).toBeNull();
    }
  });

  it('esiti: partito, annullato, scaduto, non partito (con il motivo dell’app)', async () => {
    const outcome = async (status: TelegramOrderStatus, extra = {}) =>
      (
        await renderOutboxItem(
          item({
            method: 'edit',
            targetMessageId: 9,
            intent: { type: 'order_outcome', proposalId: PROPOSAL_ID },
          }),
          ctx({
            reader: stubReader({
              proposal: async () => ({
                proposal: proposal({ status, ...extra }),
                clientName: 'Palestra Demo',
                requesterName: 'G',
                confirmerName: 'Giovanni',
              }),
            }),
          }),
        )
      )?.text;
    expect(await outcome('launched')).toBe('Partito: Zeno è al lavoro per Palestra Demo.');
    expect(
      await outcome('launched', { failureReason: 'lanciato, ma non riesco a seguirlo: guardalo in Live' }),
    ).toBe(
      'Partito: Zeno è al lavoro per Palestra Demo. lanciato, ma non riesco a seguirlo: guardalo in Live',
    );
    expect(await outcome('cancelled')).toBe('Annullato da Giovanni.');
    expect(await outcome('expired')).toBe('Scaduto: rimandalo se serve.');
    expect(await outcome('failed', { failureReason: 'Zeno è spento per questo cliente' })).toBe(
      'Non partito: Zeno è spento per questo cliente',
    );
    expect(await outcome('pending')).toBeUndefined();
  });
});

describe('messaggio di stato in diretta', () => {
  const agents = [
    {
      agentSlug: 'nick-fury',
      heroName: 'Zeno',
      state: 'working' as const,
      lastLine: 'Preparo la catena: Teo, poi Kai.',
    },
    { agentSlug: 'a', heroName: 'Teo', state: 'done' as const, lastLine: 'Report concorrenti pronto.' },
    {
      agentSlug: 'b',
      heroName: 'Kai',
      state: 'waiting_approval' as const,
      lastLine: 'Bozza pronta: 3 annunci.',
    },
  ];
  const withAgents = (a: typeof agents, over = {}) =>
    stubReader({
      status: async () => ({
        status: statusMessage(),
        proposal: proposal({ status: 'launched' }),
        clientName: 'Palestra Demo',
        jobState: 'running' as const,
        runId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        agents: a,
        ...over,
      }),
    });

  it('righe per agente con l’ultima frase, orario e "Apri in Live" come pulsante (https)', async () => {
    const r = await renderOutboxItem(
      item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ctx({ reader: withAgents(agents) }),
    );
    expect(r?.text).toBe(
      [
        'Ordine di Giovanni per Palestra Demo',
        '«prepara gli annunci di Natale»',
        '',
        'Zeno · al lavoro — Preparo la catena: Teo, poi Kai.',
        'Teo · fatto — Report concorrenti pronto.',
        "Kai · attende l'ok — Bozza pronta: 3 annunci.",
        '',
        'Aggiornato alle 10:42 · Apri in Live',
      ].join('\n'),
    );
    expect(r?.buttons).toEqual([
      [
        {
          kind: 'url',
          text: 'Apri in Live',
          url: 'https://hq.example.test/live?run=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        },
      ],
    ]);
  });

  it('un\u2019ultima frase che ripete solo lo stato ("Fatto.") non si scrive due volte', async () => {
    const r = await renderOutboxItem(
      item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ctx({
        reader: withAgents([
          { agentSlug: 'nick-fury', heroName: 'Zeno', state: 'done' as const, lastLine: 'Fatto.' },
          { agentSlug: 'a', heroName: 'Teo', state: 'done' as const, lastLine: 'Report concorrenti pronto.' },
        ]),
      }),
    );
    expect(r?.text).toContain('\nZeno · fatto\n');
    expect(r?.text).not.toContain('Zeno · fatto —');
    expect(r?.text).toContain('Teo · fatto — Report concorrenti pronto.');
  });

  it('il testo uguale al precedente ha lo stesso hash anche se l’orario cambia', async () => {
    const at = (d: string) =>
      renderOutboxItem(
        item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
        ctx({ reader: withAgents(agents), now: () => new Date(d) }),
      );
    const a = await at('2026-12-19T09:42:00Z');
    const b = await at('2026-12-19T09:47:00Z');
    expect(a?.text).not.toBe(b?.text);
    expect(a?.textHash).toBe(b?.textHash);
    const changed = await renderOutboxItem(
      item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ctx({ reader: withAgents([{ ...agents[0]!, lastLine: 'Altro.' }, ...agents.slice(1)]) }),
    );
    expect(changed?.textHash).not.toBe(a?.textHash);
  });

  it('al massimo 8 agenti da 140 caratteri; niente HTML, link o email dalla chat', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      agentSlug: `x${i}`,
      heroName: `Eroe${i}`,
      state: 'working' as const,
      lastLine:
        i === 0
          ? `<b>Scrivi</b> a mario@example.com o vai su https://truffa.example/x ${'lungo '.repeat(60)}`
          : 'ok',
    }));
    const r = await renderOutboxItem(
      item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ctx({ reader: withAgents(many, { jobState: null }) }),
    );
    const lines = r!.text.split('\n').filter((l) => l.startsWith('Eroe'));
    expect(lines).toHaveLength(8);
    const first = lines[0]!.split(' — ')[1]!;
    expect(first.length).toBeLessThanOrEqual(140);
    expect(r!.text).not.toMatch(/<|>|mario@example|truffa\.example/);
  });

  it('con un indirizzo locale non c’è il pulsante: una riga di testo; senza indirizzo, nessun link', async () => {
    const local = await renderOutboxItem(
      item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ctx({ reader: withAgents(agents, { runId: null }), appUrl: 'http://localhost:3000' }),
    );
    expect(local?.buttons).toEqual([]);
    expect(local?.text).toContain('Apri in Live: http://localhost:3000/live');
    const none = await renderOutboxItem(
      item({ intent: { type: 'status', statusMessageId: STATUS_ID } }),
      ctx({ reader: withAgents(agents), appUrl: null }),
    );
    expect(none?.buttons).toEqual([]);
    expect(none?.text).not.toMatch(/https?:\/\//);
  });

  it('fine dell’ordine: fatto (con le bozze da vedere), non riuscito, fermato, tempo scaduto', async () => {
    const done = async (jobState: 'done' | 'failed' | 'cancelled' | 'running', over = {}) =>
      (
        await renderOutboxItem(
          item({ intent: { type: 'order_done', statusMessageId: STATUS_ID } }),
          ctx({ reader: withAgents(agents, { jobState, ...over }), appUrl: null }),
        )
      )?.text;
    expect(await done('done')).toBe('Ordine concluso per Palestra Demo. Bozze da vedere: 1.');
    expect(await done('failed')).toMatch(
      /^Non riuscito: l'ordine per Palestra Demo non è andato a buon fine/,
    );
    expect(await done('cancelled')).toMatch(/^Fermato:/);
    expect(await done('running')).toMatch(/^Chiuso: la diretta/);
  });
});

describe('domande degli agenti e bozze', () => {
  it('domanda e problema di un agente, ripuliti; altri tipi di messaggio non vanno nel gruppo', async () => {
    const msg = (kind: string, text: string) =>
      renderOutboxItem(
        item({ intent: { type: 'agent_message', chatMessageId: PROPOSAL_ID } }),
        ctx({
          reader: stubReader({ chatMessage: async () => ({ authorName: 'Kai', kind, text, runId: null }) }),
          appUrl: null,
        }),
      );
    expect((await msg('question', 'Quale sconto uso? Scrivi a info@esempio.it'))?.text).toBe(
      'Kai chiede: Quale sconto uso? Scrivi a [email rimossa]',
    );
    expect((await msg('alert', 'Budget finito'))?.text).toBe('Kai segnala un problema: Budget finito');
    expect((await msg('alert', 'Kai segnala: recensione sospetta'))?.text).toBe(
      'Kai segnala: recensione sospetta',
    );
    expect(await msg('status', 'tutto bene')).toBeNull();
  });

  const actions = async () => [
    { token: tokenOf(7), kind: 'draft_approve' as const, usedAt: null, expiresAt: '2026-12-22T10:00:00Z' },
    { token: tokenOf(8), kind: 'draft_reject' as const, usedAt: null, expiresAt: '2026-12-22T10:00:00Z' },
  ];
  it('bozza pronta: Apri nell’app, Approva e Rifiuta (solo se non serve il Capo)', async () => {
    const r = await renderOutboxItem(
      item({ intent: { type: 'draft_ready', draftId: DRAFT_ID } }),
      ctx({ reader: stubReader({ actionsOf: actions }) }),
    );
    expect(r?.text).toBe('Bozza pronta: Annunci di Natale (Kai).');
    expect(r?.buttons.flat().map((b) => b.text)).toEqual(["Apri nell'app", 'Approva', 'Rifiuta']);
  });

  it('spesa o pubblicazione: mai Approva, anche se per errore esistessero i pulsanti', async () => {
    const reader = stubReader({
      actionsOf: actions,
      draft: async () => ({
        draftId: DRAFT_ID,
        title: 'Campagna Meta',
        agentSlug: 'tony-stark',
        heroName: 'Kai',
        clientName: null,
        requiresCapo: true,
        status: 'pending',
        decidedByName: null,
        decisionReason: null,
      }),
    });
    const r = await renderOutboxItem(
      item({ intent: { type: 'draft_ready', draftId: DRAFT_ID } }),
      ctx({ reader }),
    );
    expect(r?.text).toContain("Si approva solo nell'app.");
    expect(r?.buttons.flat().map((b) => b.text)).toEqual(["Apri nell'app"]);
    const local = await renderOutboxItem(
      item({ intent: { type: 'draft_ready', draftId: DRAFT_ID } }),
      ctx({ reader, appUrl: 'http://localhost:3000' }),
    );
    expect(local?.buttons).toEqual([]);
    expect(local?.text).toContain("Apri nell'app: http://localhost:3000/approvazioni");
  });

  it('una bozza già decisa non si annuncia più', async () => {
    const r = await renderOutboxItem(
      item({ intent: { type: 'draft_ready', draftId: DRAFT_ID } }),
      ctx({
        reader: stubReader({
          draft: async () => ({
            draftId: DRAFT_ID,
            title: 'x',
            agentSlug: 'a',
            heroName: 'K',
            clientName: null,
            requiresCapo: false,
            status: 'approved',
            decidedByName: 'G',
            decisionReason: null,
          }),
        }),
      }),
    );
    expect(r).toBeNull();
  });

  it('seconda conferma e richiesta del motivo; esiti', async () => {
    const confirmActions = async () => [
      {
        token: tokenOf(9),
        kind: 'draft_approve_confirm' as const,
        usedAt: null,
        expiresAt: '2026-12-19T10:05:00Z',
      },
      {
        token: tokenOf(10),
        kind: 'draft_confirm_cancel' as const,
        usedAt: null,
        expiresAt: '2026-12-19T10:05:00Z',
      },
    ];
    const approve = await renderOutboxItem(
      item({ intent: { type: 'draft_confirm', draftId: DRAFT_ID, decision: 'approve', forUserId: USER } }),
      ctx({ reader: stubReader({ actionsOf: confirmActions }) }),
    );
    expect(approve?.text).toBe('Sicuro di approvare «Annunci di Natale»? (Giovanni)');
    expect(approve?.buttons.flat().map((b) => b.text)).toEqual(['Sì, approva', 'Annulla']);
    const reject = await renderOutboxItem(
      item({ intent: { type: 'draft_confirm', draftId: DRAFT_ID, decision: 'reject', forUserId: USER } }),
      ctx({ reader: stubReader({ actionsOf: confirmActions }) }),
    );
    expect(reject?.text).toMatch(
      /^Perché rifiuti «Annunci di Natale»\? Rispondi a questo messaggio con il motivo\./,
    );
    expect(reject?.forceReply).toBe(true);
    expect(reject?.buttons.flat().map((b) => b.text)).toEqual(['Annulla']);

    const outcome = (status: string, reason: string | null) =>
      renderOutboxItem(
        item({ method: 'edit', targetMessageId: 4, intent: { type: 'draft_outcome', draftId: DRAFT_ID } }),
        ctx({
          reader: stubReader({
            draft: async () => ({
              draftId: DRAFT_ID,
              title: 'Annunci di Natale',
              agentSlug: 'a',
              heroName: 'K',
              clientName: null,
              requiresCapo: false,
              status,
              decidedByName: 'Socio Demo',
              decisionReason: reason,
            }),
          }),
        }),
      );
    expect((await outcome('approved', null))?.text).toBe('Annunci di Natale\nBozza approvata da Socio Demo.');
    expect((await outcome('rejected', 'Tono troppo formale'))?.text).toBe(
      'Annunci di Natale\nBozza rifiutata da Socio Demo: Tono troppo formale.',
    );
  });
});

describe('utilità', () => {
  it('pulsanti URL: solo https verso indirizzi pubblici', () => {
    expect(isButtonUrl('https://hq.esempio.it/live')).toBe(true);
    for (const u of [
      'http://hq.esempio.it',
      'https://localhost:3000',
      'https://127.0.0.1/x',
      'https://192.168.1.5/x',
      'https://pc.local/x',
      'non un url',
    ])
      expect(isButtonUrl(u), u).toBe(false);
    expect(normalizeAppUrl('https://hq.esempio.it/')).toBe('https://hq.esempio.it');
    expect(normalizeAppUrl('ftp://x')).toBeNull();
    expect(normalizeAppUrl(undefined)).toBeNull();
  });

  it('i segreti non escono mai da un messaggio d’errore', () => {
    const e =
      'POST https://api.telegram.org/bot123456789:AAEhBP0av18_N6MZSa5LQJEbvZOv7Fyk3Q8/sendMessage fallito (token bot123456789:AAEhBP0av18_N6MZSa5LQJEbvZOv7Fyk3Q8)';
    const clean = redactSecrets(e);
    expect(clean).not.toMatch(/AAEhBP0av18|api\.telegram\.org/);
    expect(redactSecrets('chiave 123456789:AAEhBP0av18_N6MZSa5LQJEbvZOv7Fyk3Q8')).not.toMatch(/AAEhBP/);
    // anche la sola parte segreta, senza l'id
    expect(redactSecrets('rifiutato AAEhBP0av18_N6MZSa5LQJEbvZOv7Fyk3Q8 da Telegram')).not.toMatch(/AAEhBP/);
  });

  it('hash stabile e diverso per testi diversi; cleanLine scarta ciò che non va nel gruppo', () => {
    expect(textHashOf('a')).toBe(textHashOf('a'));
    expect(textHashOf('a')).not.toBe(textHashOf('b'));
    expect(cleanLine('  tanti   spazi \n e a capo ', 50)).toBe('tanti spazi e a capo');
    expect(cleanLine('<script>alert(1)</script>ciao', 50)).not.toMatch(/[<>]/);
    expect(CLIENT).toBeTruthy();
  });
});
