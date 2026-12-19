import { DraftPayloadError, type JsonValue, type LoadedAgent, updateDraftPayload } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT, createWorld, errorOf, U, type World, WS } from './world.ts';

/**
 * "Salva" di una bozza in attesa (decisione 135): `DraftRepository.updatePayload` e `updateDraftPayload` del core.
 * Chi può modificare (chi opera sul cliente; spese e pubblicazioni solo il Capo), originale dell'agente e diff, coerenza testo ↔ chiamata (`mcp`),
 * controlli dello schema, lock morbido e concorrenza.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const SMS_TEXT = 'Ciao Chiara, ci lasci una recensione? https://g.page/r/demo';
const smsPayload = (testo = SMS_TEXT) => ({
  contactId: 'c_1',
  testo,
  mcp: {
    operationId: 'send-a-new-message',
    params: { body: { type: 'SMS', contactId: 'c_1', message: testo } },
  },
});

async function pending(
  payload: JsonValue,
  over: { isPublication?: boolean; actionId?: string; level?: 'draft' | 'action' } = {},
) {
  return w.operatore.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    actionId: over.actionId ?? 'richiesta-recensione',
    level: over.level ?? 'action',
    isPublication: over.isPublication ?? false,
    title: 'Richiesta di recensione',
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload,
    originalPayload: null,
    diff: null,
    createdBy: null,
    driveLinks: [],
  } as never);
}

describe('DraftRepository.updatePayload: chi può salvare', () => {
  it('il Capo salva senza decidere: resta in attesa, originale dell’agente conservato, diff ricalcolato', async () => {
    const d = await pending(smsPayload());
    const saved = await w.capo.drafts.updatePayload(
      d.id,
      smsPayload('Ciao Chiara, grazie! Ci lasci una recensione?'),
    );
    expect(saved).toMatchObject({ status: 'pending', decidedBy: null, decidedAt: null });
    expect(saved.originalPayload).toEqual(smsPayload());
    expect(saved.diff).toContain('@@');
    // la chiamata annidata segue il testo mostrato
    expect(
      (saved.payload as { mcp: { params: { body: { message: string } } } }).mcp.params.body.message,
    ).toBe('Ciao Chiara, grazie! Ci lasci una recensione?');
    // un secondo salvataggio confronta sempre con l'originale dell'agente
    const again = await w.capo.drafts.updatePayload(d.id, smsPayload('Terza versione'));
    expect(again.originalPayload).toEqual(smsPayload());
    expect(again.diff).toContain('Terza versione');
    // poi si approva come sempre
    expect((await w.capo.drafts.decide(d.id, { status: 'approved' })).status).toBe('approved');
  });

  it('testo e chiamata incoerenti (messaggio della chiamata cambiato a parte): rifiutato', async () => {
    const d = await pending(smsPayload());
    const bad = {
      ...smsPayload(),
      mcp: {
        operationId: 'send-a-new-message',
        params: { body: { type: 'SMS', contactId: 'c_1', message: 'Testo diverso da quello mostrato' } },
      },
    };
    expect(await errorOf(w.capo.drafts.updatePayload(d.id, bad))).toMatch(/incoerente/);
  });

  it('Manager e Operatore modificano sui clienti assegnati, il Viewer no; spese e pubblicazioni solo il Capo', async () => {
    const d = await pending(smsPayload());
    expect((await w.operatore.drafts.updatePayload(d.id, smsPayload('Dall’Operatore'))).status).toBe(
      'pending',
    );
    expect((await w.manager.drafts.updatePayload(d.id, smsPayload('Dal Manager'))).status).toBe('pending');
    await expect(w.viewer.drafts.updatePayload(d.id, smsPayload('X'))).rejects.toThrow();
    const pub = await pending({ testo: 'Post' }, { isPublication: true, actionId: 'rispondi-recensione' });
    for (const who of [w.manager, w.operatore])
      expect(await errorOf(who.drafts.updatePayload(pub.id, { testo: 'Post modificato' }))).toMatch(
        /solo il Capo/,
      );
    const spesa = await pending({ immagini: 2 }, { actionId: 'creativita', level: 'spend' as never });
    expect(await errorOf(w.operatore.drafts.updatePayload(spesa.id, { immagini: 20 }))).toMatch(
      /solo il Capo/,
    );
    expect((await w.capo.drafts.updatePayload(pub.id, { testo: 'Post del Capo' })).status).toBe('pending');
  });

  it('il lock morbido di un’altra persona blocca il salvataggio; dopo lo sblocco si salva', async () => {
    const d = await pending(smsPayload());
    await w.manager.drafts.lock(d.id, 90);
    expect(await errorOf(w.capo.drafts.updatePayload(d.id, smsPayload('Capo')))).toMatch(/sta modificando/);
    // chi tiene il lock salva
    expect((await w.manager.drafts.updatePayload(d.id, smsPayload('Manager'))).status).toBe('pending');
    await w.manager.drafts.unlock(d.id);
    expect((await w.capo.drafts.updatePayload(d.id, smsPayload('Capo'))).status).toBe('pending');
  });

  it('concorrenza: con l’updatedAt di quando l’ha aperta, una bozza cambiata nel frattempo non si sovrascrive', async () => {
    const d = await pending(smsPayload());
    const first = await w.capo.drafts.updatePayload(d.id, smsPayload('Prima'), {
      expectedUpdatedAt: d.updatedAt,
    });
    expect(
      await errorOf(
        w.capo.drafts.updatePayload(d.id, smsPayload('Seconda'), { expectedUpdatedAt: d.updatedAt }),
      ),
    ).toMatch(/cambiata nel frattempo/);
    expect(
      (await w.capo.drafts.updatePayload(d.id, smsPayload('Seconda'), { expectedUpdatedAt: first.updatedAt }))
        .payload,
    ).toMatchObject({ testo: 'Seconda' });
  });

  it('concorrenza: il proprio lock (e i rinnovi) non rendono "cambiata" la bozza aperta; una modifica altrui sì', async () => {
    const d = await pending(smsPayload());
    const locked = await w.manager.drafts.lock(d.id, 90);
    await w.manager.drafts.lock(d.id, 90); // rinnovo
    expect(locked.updatedAt).toBe(d.updatedAt);
    const saved = await w.manager.drafts.updatePayload(d.id, smsPayload('Con il lock'), {
      expectedUpdatedAt: d.updatedAt,
    });
    expect(saved.payload).toMatchObject({ testo: 'Con il lock' });
    await w.manager.drafts.unlock(d.id);
    // il Capo aveva aperto la bozza prima del salvataggio del Manager: il suo salvataggio non la sovrascrive
    expect(
      await errorOf(
        w.capo.drafts.updatePayload(d.id, smsPayload('Capo'), { expectedUpdatedAt: d.updatedAt }),
      ),
    ).toMatch(/cambiata nel frattempo/);
  });

  it('una bozza decisa non si modifica più', async () => {
    const d = await pending(smsPayload());
    await w.capo.drafts.decide(d.id, { status: 'rejected', reason: 'no' });
    expect(await errorOf(w.capo.drafts.updatePayload(d.id, smsPayload('Tardi')))).toMatch(/già decisa/);
  });

  it('l’originale dell’agente non si falsifica nemmeno con un update diretto: lo fissa il DB', async () => {
    const d = await pending(smsPayload());
    await w.root.db.asUser(U.giovanni, (tx) =>
      tx.query(`update public.drafts set payload = $2::jsonb, original_payload = $3::jsonb where id = $1`, [
        d.id,
        JSON.stringify(smsPayload('Nuovo')),
        JSON.stringify({ testo: 'originale inventato' }),
      ]),
    );
    expect((await w.capo.drafts.get(d.id))?.originalPayload).toEqual(smsPayload());
  });
});

describe('updateDraftPayload del core: schema dell’azione e coerenza prima del DB', () => {
  const schema = {
    type: 'object' as const,
    required: ['testo'],
    properties: { testo: { type: 'string' as const, maxLength: 40 } },
    additionalProperties: false,
  };
  const agents = {
    get(slug: string): LoadedAgent | undefined {
      const a = w.registry.get(slug);
      if (!a) return undefined;
      const actions = a.manifest.actions.map((x) =>
        x.id === 'rispondi-recensione' ? { ...x, inputSchema: schema } : x,
      );
      return { ...a, manifest: { ...a.manifest, actions } };
    },
  };

  it('un payload fuori schema non si salva (né arriva al DB); uno valido sì', async () => {
    const d = await pending({ testo: 'Grazie!' }, { actionId: 'rispondi-recensione', isPublication: true });
    const err = await updateDraftPayload({ store: w.capo, agents }, d.id, { testo: 'x'.repeat(80) }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(DraftPayloadError);
    expect(err.message).toMatch(/\(modifica\)/);
    expect((await w.capo.drafts.get(d.id))?.payload).toEqual({ testo: 'Grazie!' });
    const ok = await updateDraftPayload({ store: w.capo, agents }, d.id, { testo: 'Grazie mille!' });
    expect(ok).toMatchObject({ status: 'pending', payload: { testo: 'Grazie mille!' } });
  });
});
