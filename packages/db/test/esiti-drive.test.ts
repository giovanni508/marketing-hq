import type { DriveLink } from '@hq/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgGateway } from '../src/pglite.ts';
import { createDraftOutcomeRepository } from '../src/store/draft-outcomes.ts';
import { CLIENT, createWorld, errorOf, U, type World, WS } from './world.ts';

/**
 * Esiti delle bozze su Drive (migrazione 20261220002800, decisioni 447-452): il DB segna l'esito come dovuto quando la
 * bozza viene decisa; lo registra solo chi ha deciso (o il Capo dopo un'ora), con un link valido, una volta sola;
 * nessuno cambia le due colonne con un update diretto.
 */
let w: World;
beforeAll(async () => {
  w = await createWorld();
  await w.capo.clients.setAgentEnabled(CLIENT, 'clark-kent', true);
});
afterAll(async () => {
  await w.close();
});

const repo = (uid: string) => createDraftOutcomeRepository(new PgGateway(w.root.db, uid));
const admin = (q: string, params: unknown[] = []) => w.root.db.pg.query(q, params).then((r) => r.rows);
const asUser = (uid: string, q: string, params: unknown[] = []) =>
  w.root.db.asUser(uid, (tx) => tx.query(q, params)).then((r) => r.rows);

const link = (over: Partial<DriveLink> = {}): DriveLink => ({
  fileId: 'esito-1',
  name: '2026-12-21_clark-kent_Esito – Richiesta di recensione.md',
  url: 'https://drive.google.com/file/d/esito-1/view',
  mimeType: 'text/markdown',
  logicalPath: '06_Report/2026-12',
  ...over,
});

async function pending(title = 'Richiesta di recensione') {
  return w.operatore.drafts.create({
    workspaceId: WS,
    runId: null,
    clientId: CLIENT,
    agentSlug: 'clark-kent',
    actionId: 'richiesta-recensione',
    level: 'action',
    isPublication: false,
    title,
    rationale: '',
    estimatedImpact: null,
    estimatedCostEur: null,
    payload: { testo: 'Ciao, ci lasci una recensione?' },
    originalPayload: null,
    diff: null,
    createdBy: null,
    driveLinks: [
      {
        fileId: 'scheda-1',
        name: 'Bozza – Richiesta di recensione.md',
        url: 'https://drive.google.com/file/d/scheda-1/view',
        mimeType: 'text/markdown',
        logicalPath: '06_Report/2026-12',
      },
    ],
  } as never);
}

describe('esito dovuto: lo mette il DB alla decisione', () => {
  it('in attesa: nessun esito dovuto e nessuna bozza da scrivere', async () => {
    const d = await pending();
    expect(d.outcomeDue).toBe(false);
    expect(d.outcomeFileAt).toBeNull();
    expect((await repo(U.giovanni).toFile(WS)).map((x) => x.id)).not.toContain(d.id);
    expect(await errorOf(repo(U.giovanni).record(d.id, link()))).toContain('non è ancora decisa');
  });

  it('approvata o rifiutata: esito dovuto, nella lista di chi ha deciso e di nessun altro', async () => {
    const a = await pending('Approvata');
    const r = await pending('Rifiutata');
    expect((await w.capo.drafts.decide(a.id, { status: 'approved' })).outcomeDue).toBe(true);
    expect(
      (await w.capo.drafts.decide(r.id, { status: 'rejected', reason: 'Tono sbagliato' })).outcomeDue,
    ).toBe(true);
    const ids = (await repo(U.giovanni).toFile(WS)).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, r.id]));
    expect((await repo(U.socio).toFile(WS)).map((x) => x.id)).not.toContain(a.id);
    expect((await repo(U.operatore).toFile(WS)).map((x) => x.id)).not.toContain(a.id);
    expect(await repo(U.ospite).toFile(WS)).toEqual([]);
  });

  it('un update diretto non cambia le due colonne, neanche alla creazione', async () => {
    const d = await pending('Update diretto');
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    await asUser(
      U.giovanni,
      `update public.drafts set outcome_due = false, outcome_file_at = now() where id = $1`,
      [d.id],
    );
    const [row] = (await admin(`select outcome_due, outcome_file_at from public.drafts where id = $1`, [
      d.id,
    ])) as Array<{
      outcome_due: boolean;
      outcome_file_at: Date | null;
    }>;
    expect(row).toEqual({ outcome_due: true, outcome_file_at: null });
    const [ins] = (await asUser(
      U.operatore,
      `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload, outcome_due, outcome_file_at)
       values ($1, $2, 'clark-kent', 'richiesta-recensione', 'action', 'Furba', '{}'::jsonb, true, now())
       returning outcome_due, outcome_file_at`,
      [WS, CLIENT],
    )) as Array<{ outcome_due: boolean; outcome_file_at: Date | null }>;
    expect(ins).toEqual({ outcome_due: false, outcome_file_at: null });
  });
});

describe('record_draft_outcome_file', () => {
  it('chi non ha deciso non registra; un link non valido è rifiutato', async () => {
    const d = await pending('Permessi');
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    expect(await errorOf(repo(U.operatore).record(d.id, link()))).toContain('permesso negato');
    expect(await errorOf(repo(U.socio).record(d.id, link()))).toContain('permesso negato');
    expect(await errorOf(repo(U.ospite).record(d.id, link()))).toContain('permesso negato');
    expect(await errorOf(repo(U.giovanni).record(d.id, link({ url: 'javascript:alert(1)' })))).toContain(
      'link di Drive non valido',
    );
    expect(await errorOf(repo(U.giovanni).record(d.id, link({ fileId: '' })))).toContain(
      'link di Drive non valido',
    );
  });

  it('registra il link una volta sola e toglie la bozza dalla lista', async () => {
    const d = await pending('Registrata');
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    const saved = await repo(U.giovanni).record(d.id, link({ fileId: 'esito-reg' }));
    expect(saved.outcomeFileAt).not.toBeNull();
    expect(saved.driveLinks.map((l) => l.fileId)).toEqual(['scheda-1', 'esito-reg']);
    expect(saved.status).toBe('approved');
    expect(saved.decidedBy).toBe(U.giovanni);
    // una seconda chiamata (dopo un errore di rete) non aggiunge nulla
    const again = await repo(U.giovanni).record(d.id, link({ fileId: 'esito-altro' }));
    expect(again.driveLinks.map((l) => l.fileId)).toEqual(['scheda-1', 'esito-reg']);
    expect((await repo(U.giovanni).toFile(WS)).map((x) => x.id)).not.toContain(d.id);
  });

  it('deciso dal Manager: lo scrive lui; il Capo solo dopo un’ora', async () => {
    const d = await pending('Del Manager');
    await w.manager.drafts.decide(d.id, { status: 'approved' });
    expect((await repo(U.socio).toFile(WS)).map((x) => x.id)).toContain(d.id);
    expect((await repo(U.giovanni).toFile(WS)).map((x) => x.id)).not.toContain(d.id);
    expect(await errorOf(repo(U.giovanni).record(d.id, link({ fileId: 'esito-capo' })))).toContain(
      'permesso negato',
    );
    await admin(`update public.drafts set decided_at = now() - interval '2 hours' where id = $1`, [d.id]);
    expect((await repo(U.giovanni).toFile(WS)).map((x) => x.id)).toContain(d.id);
    const saved = await repo(U.giovanni).record(d.id, link({ fileId: 'esito-capo' }));
    expect(saved.decidedBy).toBe(U.socio);
    expect(saved.outcomeFileAt).not.toBeNull();
  });

  it('bozze decise da più di 30 giorni non tornano nella lista', async () => {
    const d = await pending('Vecchia');
    await w.capo.drafts.decide(d.id, { status: 'approved' });
    await admin(`update public.drafts set decided_at = now() - interval '31 days' where id = $1`, [d.id]);
    expect((await repo(U.giovanni).toFile(WS, 50)).map((x) => x.id)).not.toContain(d.id);
  });
});
