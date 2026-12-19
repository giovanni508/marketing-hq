import {
  ActionGate,
  Collaboration,
  FakeGhlPort,
  FakeMetaAdsPort,
  GateError,
  guardGhl,
  guardMetaAds,
  SocialFlow,
  SocialFlowError,
} from '@hq/core';
import { costsSpendPolicy } from '@hq/costs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, errorOf, sleep, U, type World, WS } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

const newDraft = (store = w.operatore, over: Record<string, unknown> = {}) =>
  store.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    actionId: 'rispondi-recensione',
    level: 'action',
    isPublication: true,
    title: 'Risposta',
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: { testo: 'Grazie' },
    originalPayload: null,
    diff: null,
    status: 'pending',
    decisionReason: null,
    createdBy: U.operatore,
    executedAt: null,
    executionResult: null,
    driveLinks: [],
    lockedBy: null,
    lockedUntil: null,
    ...over,
  } as never);

describe('porte protette dal gate', () => {
  const ctx = () => ({
    workspaceId: WS,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    gate: new ActionGate(w.operatore),
    agents: w.registry,
  });

  it('lettura su un account agganciato: ok; su un account di un altro cliente: bloccata', async () => {
    const inner = new FakeGhlPort();
    const ghl = guardGhl(inner, ctx());
    const reviews = await ghl.listReviews({ locationId: 'loc_demo_001' });
    expect(reviews.map((r) => r.rating).sort()).toEqual([1, 2, 3, 4, 5, 5]);
    const err = await ghl.listReviews({ locationId: 'loc_altro_cliente' }).catch((e) => e);
    expect(err).toBeInstanceOf(GateError);
    expect(err.code).toBe('account_not_linked');

    const meta = guardMetaAds(new FakeMetaAdsPort(), ctx());
    const rows = await meta.getInsights({
      adAccountId: 'act_demo_001',
      since: '2026-12-10',
      until: '2026-12-16',
      level: 'campaign',
    });
    expect(rows.at(-1)!.ctr).toBeLessThan(rows[0]!.ctr); // il calo di CTR d'esempio
    expect(
      await meta
        .getInsights({
          adAccountId: 'act_di_altri',
          since: '2026-12-10',
          until: '2026-12-16',
          level: 'account',
        })
        .catch((e: GateError) => e.code),
    ).toBe('account_not_linked');
  });

  it('rispondere a una recensione: serve una bozza approvata dal Capo, presa in carico; vale una sola volta', async () => {
    const inner = new FakeGhlPort();
    const ghl = guardGhl(inner, ctx());
    const draft = await newDraft(w.operatore, { payload: { reviewId: 'rev_002', testo: 'Grazie!' } });
    const call = () =>
      ghl.replyToReview({
        locationId: 'loc_demo_001',
        reviewId: 'rev_002',
        text: 'Grazie!',
        draftId: draft.id,
      });

    expect((await call().catch((e) => e)).code).toBe('draft_not_approved');
    expect(await errorOf(w.manager.drafts.decide(draft.id, { status: 'approved' }))).toMatch(/solo il Capo/);
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    // approvata ma non presa in carico da un'esecuzione: la porta non parte
    expect((await call().catch((e) => e)).code).toBe('draft_not_claimed');
    await w.operatore.drafts.claimExecution(draft.id);
    await call();
    expect(inner.calls).toHaveLength(1);

    await w.operatore.drafts.markExecuted(draft.id, { ok: true, executionResult: {}, attempt: 1 });
    expect((await call().catch((e) => e)).code).toBe('draft_already_executed');
    expect(inner.calls).toHaveLength(1);
  });

  it('la porta lega metodo, destinatario e contenuto al payload approvato', async () => {
    const inner = new FakeGhlPort();
    const ghl = guardGhl(inner, ctx());
    const draft = await newDraft(w.operatore, { payload: { reviewId: 'rev_002', testo: 'Grazie!' } });
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    await w.operatore.drafts.claimExecution(draft.id);
    const base = { locationId: 'loc_demo_001', reviewId: 'rev_002', text: 'Grazie!', draftId: draft.id };
    // testo diverso da quello approvato
    expect(
      (await ghl.replyToReview({ ...base, text: 'Grazie! Visita il nostro sito' }).catch((e) => e)).code,
    ).toBe('draft_mismatch');
    // destinatario diverso (altra recensione)
    expect((await ghl.replyToReview({ ...base, reviewId: 'rev_005' }).catch((e) => e)).code).toBe(
      'draft_mismatch',
    );
    // metodo diverso: la bozza di risposta non autorizza una richiesta di recensione
    expect(
      (
        await ghl
          .sendReviewRequest({
            locationId: 'loc_demo_001',
            contactId: 'c_1',
            channel: 'sms',
            text: 'Grazie!',
            draftId: draft.id,
          })
          .catch((e) => e)
      ).code,
    ).toBe('draft_mismatch');
    expect(inner.calls).toHaveLength(0);
    await ghl.replyToReview(base);
    expect(inner.calls).toHaveLength(1);
  });

  it('la richiesta di recensione lega anche testo e canale del payload approvato', async () => {
    const inner = new FakeGhlPort();
    const ghl = guardGhl(inner, ctx());
    const draft = await newDraft(w.operatore, {
      actionId: 'richiesta-recensione',
      isPublication: false,
      payload: { contactId: 'c_1', canale: 'sms', testo: 'Ci lasci una recensione?' },
    });
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    await w.operatore.drafts.claimExecution(draft.id);
    const base = {
      locationId: 'loc_demo_001',
      contactId: 'c_1',
      channel: 'sms',
      text: 'Ci lasci una recensione?',
      draftId: draft.id,
    };
    expect((await ghl.sendReviewRequest({ ...base, text: 'Altro testo' }).catch((e) => e)).code).toBe(
      'draft_mismatch',
    );
    expect((await ghl.sendReviewRequest({ ...base, channel: 'email' }).catch((e) => e)).code).toBe(
      'draft_mismatch',
    );
    expect(inner.calls).toHaveLength(0);
    await ghl.sendReviewRequest(base);
    expect(inner.calls).toHaveLength(1);
  });

  it('richiesta di recensione senza "canale" in cima: il canale è params.body.type della chiamata MCP approvata', async () => {
    const mcp = {
      operationId: 'send-a-new-message',
      params: { body: { type: 'SMS', contactId: 'c_1', message: 'Ci lasci una recensione?' } },
    };
    const run = async (payload: Record<string, unknown>) => {
      const inner = new FakeGhlPort();
      const ghl = guardGhl(inner, ctx());
      const draft = await newDraft(w.operatore, {
        actionId: 'richiesta-recensione',
        isPublication: false,
        payload,
      });
      await w.capo.drafts.decide(draft.id, { status: 'approved' });
      await w.operatore.drafts.claimExecution(draft.id);
      const base = {
        locationId: 'loc_demo_001',
        contactId: 'c_1',
        channel: 'sms',
        text: 'Ci lasci una recensione?',
        draftId: draft.id,
      };
      return { inner, ghl, base };
    };
    const { inner, ghl, base } = await run({ contactId: 'c_1', testo: 'Ci lasci una recensione?', mcp });
    // il canale della chiamata deve essere quello di body.type (senza badare alle maiuscole)
    expect((await ghl.sendReviewRequest({ ...base, channel: 'email' }).catch((e) => e)).code).toBe(
      'draft_mismatch',
    );
    expect(inner.calls).toHaveLength(0);
    await ghl.sendReviewRequest(base);
    expect(inner.calls).toHaveLength(1);
    // "canale" in cima e body.type in disaccordo: rifiutata; nessuno dei due: non verificabile
    const clash = await run({ contactId: 'c_1', canale: 'email', testo: 'Ci lasci una recensione?', mcp });
    expect((await clash.ghl.sendReviewRequest(clash.base).catch((e) => e)).code).toBe('draft_mismatch');
    const none = await run({ contactId: 'c_1', testo: 'Ci lasci una recensione?' });
    const err = await none.ghl.sendReviewRequest(none.base).catch((e) => e);
    expect(err.code).toBe('draft_mismatch');
    expect(err.message).toMatch(/non verificabile/);
  });

  it('due nomi dello stesso campo con valori diversi nel payload: chiamata rifiutata', async () => {
    const inner = new FakeGhlPort();
    const ghl = guardGhl(inner, ctx());
    const draft = await newDraft(w.operatore, {
      payload: { reviewId: 'rev_002', testo: 'Grazie!', text: 'Visita il nostro sito' },
    });
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    await w.operatore.drafts.claimExecution(draft.id);
    const err = await ghl
      .replyToReview({ locationId: 'loc_demo_001', reviewId: 'rev_002', text: 'Grazie!', draftId: draft.id })
      .catch((e) => e);
    expect(err.code).toBe('draft_mismatch');
    expect(err.message).toMatch(/testo.*text|text.*testo/);
    expect(inner.calls).toHaveLength(0);
  });

  it("la bozza di un altro cliente non autorizza l'azione su questo", async () => {
    const draft = await newDraft(w.capo, { clientId: null });
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    const ghl = guardGhl(new FakeGhlPort(), ctx());
    expect(
      (
        await ghl
          .replyToReview({ locationId: 'loc_demo_001', reviewId: 'r', text: 't', draftId: draft.id })
          .catch((e) => e)
      ).code,
    ).toBe('draft_mismatch');
  });

  it('il gate verifica il workspace della bozza anche senza cliente', async () => {
    const draft = await newDraft(w.capo, { clientId: null });
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    const gate = new ActionGate(w.capo);
    const decision = await gate.authorize({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      agentSlug: 'clark-kent',
      clientId: null,
      action: { id: 'rispondi-recensione', level: 'action', publishes: true },
      draftId: draft.id,
    });
    expect(decision).toMatchObject({ allowed: false, code: 'draft_mismatch' });
  });

  it('pubblicare un post: bozza di pubblicazione approvata e presa in carico, contenuto identico, mai duplicati', async () => {
    const inner = new FakeMetaAdsPort();
    const input = {
      channel: 'instagram' as const,
      pageOrIgId: 'act_demo_001',
      caption: 'Ciao',
      mediaUrls: [],
    };
    const draft = await newDraft(w.operatore, {
      agentSlug: 'tony-stark',
      actionId: 'pubblica-post',
      level: 'action',
      payload: input,
    });
    const withKey = { ...input, idempotencyKey: draft.id };
    const metaNoDraft = guardMetaAds(inner, ctx());
    expect((await metaNoDraft.publishPost(withKey).catch((e) => e)).code).toBe('draft_required');

    const meta = guardMetaAds(inner, { ...ctx(), agentSlug: 'tony-stark' }, { draftId: draft.id });
    expect((await meta.publishPost(withKey).catch((e) => e)).code).toBe('draft_not_approved');
    await w.capo.drafts.decide(draft.id, { status: 'approved' });
    await w.operatore.drafts.claimExecution(draft.id);
    // l'account della pagina non è agganciato al cliente (nel seed c'è solo l'ad account)
    expect((await meta.publishPost({ ...withKey, pageOrIgId: 'page_demo_001' }).catch((e) => e)).code).toBe(
      'account_not_linked',
    );
    // didascalia diversa da quella approvata, o chiave di idempotenza diversa dall'id della bozza
    expect((await meta.publishPost({ ...withKey, caption: 'Ciao!!' }).catch((e) => e)).code).toBe(
      'draft_mismatch',
    );
    expect((await meta.publishPost({ ...withKey, idempotencyKey: 'post:1' }).catch((e) => e)).code).toBe(
      'draft_mismatch',
    );
    const posted = await meta.publishPost(withKey);
    const twice = await meta.publishPost(withKey);
    expect(twice).toEqual(posted);
    expect(inner.calls.filter((c) => c.method === 'publishPost')).toHaveLength(1);
  });

  it('spese a consumo: una sola regola (decideSpend di @hq/costs) attraverso il gate', async () => {
    const gate = new ActionGate(w.capo, { spendPolicy: costsSpendPolicy });
    const base = { workspaceId: WS, clientId: CLIENT, kind: 'image' as const, estimatedEur: 0.4 };
    // tetto del workspace a 0 € (default): sempre conferma
    expect(await gate.authorizeSpend(base)).toMatchObject({ allowed: false, needsConfirmation: true });
    expect((await gate.authorizeSpend({ ...base, confirmedBy: U.giovanni })).allowed).toBe(true);
    // il cliente non ha un sotto-tetto (null): vale solo il tetto del workspace
    expect((await w.capo.clients.get(CLIENT))?.monthlySpendCapEur).toBeNull();
    await w.capo.workspaces.updateSettings(WS, { monthlySpendCapEur: 50 });
    expect((await gate.authorizeSpend(base)).allowed).toBe(true);
    // stima ignota o a 0 €: conferma
    expect(await gate.authorizeSpend({ ...base, estimatedEur: null })).toMatchObject({ allowed: false });
    expect(await gate.authorizeSpend({ ...base, estimatedEur: 0 })).toMatchObject({ allowed: false });
    expect(await gate.authorizeSpend({ ...base, kind: 'video', estimatedEur: 3 })).toMatchObject({
      allowed: false,
      needsConfirmation: true,
    });
    // sotto-tetto del cliente: vincola sotto quello del workspace
    await w.capo.clients.update(CLIENT, { monthlySpendCapEur: 0.3 });
    expect(await gate.authorizeSpend(base)).toMatchObject({ allowed: false });
    await w.capo.clients.update(CLIENT, { monthlySpendCapEur: null });
    expect(await gate.authorizeSpend({ ...base, estimatedEur: 60 })).toMatchObject({ allowed: false });
    await w.capo.workspaces.updateSettings(WS, { monthlySpendCapEur: 0 });
  });

  it('spesa del mese contata nel fuso di Roma', async () => {
    const decBefore = await w.capo.costs.monthTotalEur(WS, '2026-12');
    await w.root.db.pg.query(
      `insert into public.cost_ledger (workspace_id, service, units, unit, cost_estimated_eur, created_at)
       values ($1, 'muapi', 1, 'generation', 7, '2026-12-31T23:30:00Z')`,
      [WS],
    );
    expect(await w.capo.costs.monthTotalEur(WS, '2027-01')).toBe(7);
    expect(await w.capo.costs.monthTotalEur(WS, '2026-12')).toBe(decBefore);
  });

  it('spesa del mese contata nel fuso indicato (quello del gate), non sempre in quello di Roma', async () => {
    await w.root.db.pg.query(
      `insert into public.cost_ledger (workspace_id, service, units, unit, cost_estimated_eur, created_at)
       values ($1, 'muapi', 1, 'generation', 5, '2027-02-01T03:00:00Z')`,
      [WS],
    );
    // a Roma sono le 4 del 1° febbraio; a New York le 22 del 31 gennaio
    expect(await w.capo.costs.monthTotalEur(WS, '2027-02')).toBe(5);
    expect(await w.capo.costs.monthTotalEur(WS, '2027-02', { timeZone: 'America/New_York' })).toBe(0);
    expect(await w.capo.costs.monthTotalEur(WS, '2027-01', { timeZone: 'America/New_York' })).toBe(5);
  });
});

describe('flusso social', () => {
  it('non si salta nessuna approvazione, né dal flusso né dal DB', async () => {
    const plan = await w.manager.social.createPlan({ workspaceId: WS, clientId: CLIENT, period: '2027-05' });
    const flow = new SocialFlow(w.manager);
    const e1 = await flow.advance(plan.id, 'production').catch((e) => e);
    expect(e1).toBeInstanceOf(SocialFlowError);
    expect(e1.message).toContain('non si salta nessuna approvazione');
    await flow.advance(plan.id, 'internal_review');
    await flow.advance(plan.id, 'internal_approved');
    await flow.advance(plan.id, 'client_review');
    expect(
      await flow
        .advance(plan.id, 'client_changes_requested', 'Cambiare le date del 12 e 19')
        .then((p) => [p.status, p.clientNotes]),
    ).toEqual(['client_changes_requested', 'Cambiare le date del 12 e 19']);
    // il DB è la difesa finale anche per chi lo aggira
    expect(await errorOf(w.manager.social.transition(plan.id, 'production'))).toMatch(
      /non si salta nessuna approvazione/,
    );
    // l'ultima approvazione (contenuti) la dà solo il Capo
    await flow.advance(plan.id, 'internal_review');
    await flow.advance(plan.id, 'internal_approved');
    await flow.advance(plan.id, 'client_review');
    await flow.advance(plan.id, 'client_approved');
    await flow.advance(plan.id, 'production');
    await flow.advance(plan.id, 'content_review');
    expect(await errorOf(flow.advance(plan.id, 'content_approved'))).toMatch(/solo il Capo/);
    expect((await new SocialFlow(w.capo).advance(plan.id, 'content_approved')).contentApprovedBy).toBe(
      U.giovanni,
    );
  });
});

describe('presenza e lock morbido', () => {
  it('chi è online, lock sulle bozze con nome di chi modifica, scadenza automatica, feed attività', async () => {
    const dev = (
      await w.root.db.pg.query<{ id: string }>(`select id from devices where user_id = $1`, [U.operatore])
    ).rows[0]!.id;
    const op = new Collaboration(w.operatore, { workspaceId: WS, userId: U.operatore, deviceId: dev });
    const mgr = new Collaboration(w.manager, { workspaceId: WS, userId: U.socio, deviceId: null });

    await op.setViewing(CLIENT, 'cliente');
    const seenByManager = await mgr.othersOnline({ clientId: CLIENT });
    expect(seenByManager.map((p) => [p.userId, p.view])).toContainEqual([U.operatore, 'cliente']);
    expect((await op.othersOnline()).some((p) => p.userId === U.operatore)).toBe(false);
    // chi non dà segni di vita da più di un minuto non risulta online
    expect(await mgr.othersOnline({ now: new Date(Date.now() + 120_000) })).toEqual([]);

    const draft = await newDraft(w.operatore, { isPublication: false });
    await op.beginEditing(draft.id);
    expect(await mgr.whoIsEditing(draft.id)).toEqual({ userId: U.operatore, displayName: 'Operatore Demo' });
    expect(await errorOf(mgr.beginEditing(draft.id))).toMatch(/già in modifica/);
    await op.renewEditing(draft.id);
    await op.endEditing(draft.id);
    expect(await mgr.whoIsEditing(draft.id)).toBeNull();
    await mgr.beginEditing(draft.id);

    // il lock scade da solo: un computer che si spegne non blocca nessuno
    await w.root.db.pg.query(`update drafts set locked_until = now() - interval '1 second' where id = $1`, [
      draft.id,
    ]);
    expect(await mgr.whoIsEditing(draft.id)).toBeNull();
    await op.beginEditing(draft.id);
    await sleep(10);

    const feed = await mgr.feed({ limit: 5 });
    expect(Array.isArray(feed)).toBe(true);
  });
});
