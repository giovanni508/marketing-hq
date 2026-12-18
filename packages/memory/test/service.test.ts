import { LessonProposedEvent, sectorId } from '@hq/core';
import { describe, expect, it } from 'vitest';
import { agentCtx, CLIENT, makeService, WS } from './helpers.ts';

const FITNESS = sectorId(WS, 'fitness');

describe('MemoryService: scrittura e lettura', () => {
  it('registra autore, run, cliente, confidenza e scadenza', async () => {
    const { service } = makeService();
    const ctx = agentCtx({ runId: '00000000-0000-4000-8000-0000000000f1' });
    const e = await service.write(ctx, {
      scope: 'client',
      title: 'Tono approvato',
      body: 'Diretto, dai del tu.',
      confidence: 0.9,
      expiresAt: '2999-01-01T00:00:00Z',
      tags: ['tono'],
    });
    expect(e).toMatchObject({
      scope: 'client',
      clientId: CLIENT,
      author: { type: 'agent', agentSlug: 'tony-stark' },
      runId: '00000000-0000-4000-8000-0000000000f1',
      confidence: 0.9,
      status: 'active',
      tags: ['tono'],
    });
    expect(await service.read(ctx, e.id)).toEqual(e);
  });

  it('valida gli input (livello senza riferimento, scadenza passata, testo vuoto)', async () => {
    const { service } = makeService();
    const noClient = agentCtx({ clientId: null });
    await expect(service.write(noClient, { scope: 'client', title: 't', body: 'b' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(service.write(agentCtx(), { scope: 'sector', title: 't', body: 'b' })).rejects.toMatchObject(
      { code: 'invalid_input' },
    );
    await expect(
      service.write(agentCtx(), { scope: 'team', title: 't', body: 'b', expiresAt: '2000-01-01T00:00:00Z' }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(service.write(agentCtx(), { scope: 'team', title: ' ', body: 'b' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(
      service.write(agentCtx(), { scope: 'team', title: 't', body: 'x'.repeat(10_001) }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('i livelli team e settore non portano mai il cliente', async () => {
    const { service } = makeService();
    const team = await service.write(agentCtx(), {
      scope: 'team',
      title: 'Regola',
      body: 'Report brevi',
      clientId: CLIENT,
    });
    const sector = await service.write(agentCtx(), {
      scope: 'sector',
      sectorId: FITNESS,
      title: 'Pattern',
      body: 'Hook con prezzo esplicito convertono meglio',
      clientId: CLIENT,
    });
    expect(team.clientId).toBeNull();
    expect(sector.clientId).toBeNull();
  });

  it('una voce di un altro workspace non esiste', async () => {
    const { service } = makeService();
    const e = await service.write(agentCtx(), { scope: 'team', title: 'T', body: 'B' });
    const other = agentCtx({ workspaceId: '00000000-0000-4000-8000-000000000001' });
    await expect(service.read(other, e.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(service.append(other, e.id, 'x')).rejects.toMatchObject({ code: 'not_found' });
    expect(await service.search(other, { text: 'B' })).toEqual([]);
  });

  it('append aggiunge in coda con data e autore, e non su voci archiviate', async () => {
    const { service } = makeService(() => new Date('2026-12-19T10:00:00Z'));
    const e = await service.write(agentCtx(), {
      scope: 'client',
      title: 'Offerta',
      body: 'Prova gratuita 7 giorni.',
    });
    const after = await service.append(agentCtx(), e.id, 'Aggiornata: 14 giorni.');
    expect(after.body).toBe(
      'Prova gratuita 7 giorni.\n\n_Aggiunta del 2026-12-19 (tony-stark)_\n\nAggiornata: 14 giorni.',
    );
    await service.archive(agentCtx(), e.id);
    await expect(service.append(agentCtx(), e.id, 'ancora')).rejects.toMatchObject({ code: 'archived' });
  });
});

describe('MemoryService: ricerca e priorità', () => {
  it('ordina cliente → settore → team → agente, qualunque sia la pertinenza', async () => {
    const { service } = makeService();
    const ctx = agentCtx({ sectorIds: [FITNESS] });
    await service.write(ctx, { scope: 'agent', title: 'Hook personali hook hook', body: 'hook hook hook' });
    await service.write(ctx, { scope: 'team', title: 'Hook del team', body: 'hook' });
    await service.write(ctx, { scope: 'sector', title: 'Hook di settore', body: 'hook con prezzo' });
    await service.write(ctx, { scope: 'client', title: 'Cliente', body: 'evita hook aggressivi' });
    const res = await service.search(ctx, { text: 'hook' });
    expect(res.map((r) => r.scope)).toEqual(['client', 'sector', 'team', 'agent']);
  });

  it('filtri per livello, cliente, settore e agente', async () => {
    const { service } = makeService();
    const ctx = agentCtx();
    const other = '00000000-0000-4000-8000-0000000000c2';
    await service.write(ctx, { scope: 'client', title: 'Mio', body: 'promozione estate' });
    await service.write(agentCtx({ clientId: other }), {
      scope: 'client',
      title: 'Altrui',
      body: 'promozione estate',
    });
    await service.write(ctx, {
      scope: 'sector',
      sectorId: FITNESS,
      title: 'Fitness',
      body: 'promozione estate',
    });
    await service.write(ctx, {
      scope: 'sector',
      sectorId: sectorId(WS, 'bar'),
      title: 'Bar',
      body: 'promozione estate',
    });
    await service.write(ctx, { scope: 'agent', title: 'Mia', body: 'promozione estate' });
    await service.write(
      agentCtx({ actor: { type: 'agent', agentSlug: 'oliver-queen' }, agentSlug: 'oliver-queen' }),
      { scope: 'agent', title: 'Sua', body: 'promozione estate' },
    );
    const titles = async (input: Parameters<typeof service.search>[1], c = ctx) =>
      (await service.search(c, input)).map((r) => r.title).sort();
    expect(await titles({ text: 'promozione' })).toEqual(['Bar', 'Fitness', 'Mia', 'Mio']);
    expect(await titles({ text: 'promozione', scopes: ['client'] })).toEqual(['Mio']);
    // il filtro per cliente vale per le run senza cliente (es. Alfred); con un cliente attivo vedi il test sul vincolo
    expect(
      await titles({ text: 'promozione', clientId: other, scopes: ['client'] }, agentCtx({ clientId: null })),
    ).toEqual(['Altrui']);
    expect(await titles({ text: 'promozione', sectorId: FITNESS, scopes: ['sector'] })).toEqual(['Fitness']);
    expect(await titles({ text: 'promozione', agentSlug: 'oliver-queen', scopes: ['agent'] })).toEqual([
      'Sua',
    ]);
  });

  it('ricerca in italiano: forme diverse della stessa parola, accenti, esclusioni', async () => {
    const { service } = makeService();
    const ctx = agentCtx();
    await service.write(ctx, {
      scope: 'client',
      title: 'Recensioni negative',
      body: 'Rispondere sempre entro 24 ore, con empatia.',
    });
    await service.write(ctx, { scope: 'client', title: 'Tariffe', body: 'Il listino è cambiato a gennaio.' });
    expect((await service.search(ctx, { text: 'recensione' })).map((r) => r.title)).toEqual([
      'Recensioni negative',
    ]);
    expect((await service.search(ctx, { text: 'LISTINO' })).map((r) => r.title)).toEqual(['Tariffe']);
    expect(await service.search(ctx, { text: 'recensioni -empatia' })).toEqual([]);
    expect((await service.search(ctx, { text: 'tariffe or empatia' })).length).toBe(2);
  });

  it('esclude archiviate e scadute, a meno che richieste', async () => {
    let now = new Date('2026-12-19T10:00:00Z');
    const { service } = makeService(() => now);
    const ctx = agentCtx();
    const a = await service.write(ctx, {
      scope: 'client',
      title: 'Promo di Natale',
      body: 'sconto 20%',
      expiresAt: '2026-12-25T00:00:00Z',
    });
    await service.write(ctx, { scope: 'client', title: 'Promo permanente', body: 'sconto sempre' });
    const old = await service.write(ctx, { scope: 'client', title: 'Promo vecchia', body: 'sconto 5%' });
    await service.archive(ctx, old.id, 'smentita dai dati di dicembre');
    expect((await service.search(ctx, { text: 'promo' })).map((r) => r.title).sort()).toEqual([
      'Promo di Natale',
      'Promo permanente',
    ]);
    now = new Date('2026-12-30T10:00:00Z');
    expect((await service.search(ctx, { text: 'promo' })).map((r) => r.title)).toEqual(['Promo permanente']);
    expect((await service.search(ctx, { text: 'promo', includeArchived: true })).length).toBe(3);
    expect(await service.archiveExpired(WS)).toBe(1);
    expect((await service.read(ctx, a.id)).status).toBe('archived');
    expect(await service.archiveExpired(WS)).toBe(0);
    const archived = await service.read(ctx, old.id);
    expect(archived.status).toBe('archived');
    expect(archived.body).toContain('Archiviata: smentita dai dati di dicembre');
  });
});

describe('MemoryService: permessi per agente', () => {
  it('rispetta i livelli leggibili e scrivibili del manifest', async () => {
    const { service } = makeService();
    const ctx = agentCtx({ allowedReadScopes: ['client', 'team'], allowedWriteScopes: ['client'] });
    const sector = await service.write(agentCtx(), {
      scope: 'sector',
      sectorId: FITNESS,
      title: 'Pattern',
      body: 'hook con prezzo',
    });
    await expect(service.write(ctx, { scope: 'team', title: 't', body: 'b' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(service.read(ctx, sector.id)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.search(ctx, { text: 'hook', scopes: ['sector'] })).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(await service.search(ctx, { text: 'hook' })).toEqual([]);
  });

  it('un agente scrive e modifica solo la propria memoria personale', async () => {
    const { service } = makeService();
    const tony = agentCtx();
    const oliver = agentCtx({
      actor: { type: 'agent', agentSlug: 'oliver-queen' },
      agentSlug: 'oliver-queen',
    });
    const mine = await service.write(tony, { scope: 'agent', title: 'Tecnica', body: 'usa numeri concreti' });
    expect(mine.agentSlug).toBe('tony-stark');
    await expect(
      service.write(tony, { scope: 'agent', agentSlug: 'oliver-queen', title: 'x', body: 'y' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.append(oliver, mine.id, 'sabotaggio')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(service.archive(oliver, mine.id)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('una persona può scrivere nella memoria di un agente', async () => {
    const { service } = makeService();
    const person = agentCtx({
      actor: { type: 'person', userId: '00000000-0000-4000-8000-0000000000a1' },
      agentSlug: null,
    });
    const e = await service.write(person, {
      scope: 'agent',
      agentSlug: 'tony-stark',
      title: 'Nota',
      body: 'del capo',
    });
    expect(e.author).toEqual({ type: 'person', userId: '00000000-0000-4000-8000-0000000000a1' });
  });
});

describe('MemoryService: privacy del livello settore', () => {
  const sectorWrite = (body: string, title = 'Pattern') => ({
    scope: 'sector' as const,
    sectorId: FITNESS,
    title,
    body,
  });

  it('accetta pattern aggregati', async () => {
    const { service } = makeService();
    const e = await service.write(
      agentCtx(),
      sectorWrite('Nel fitness gli hook con prezzo esplicito hanno CPL -30% su 12 annunci.'),
    );
    expect(e.scope).toBe('sector');
  });

  it('blocca nome, slug, sito, e-mail e telefoni di un cliente', async () => {
    const { service } = makeService();
    const ctx = agentCtx();
    for (const body of [
      'La Palestra Demo Pilota ha avuto CPL 4 euro',
      'palestra DEMO pilota funziona con i video',
      'il cliente palestra-demo-pilota risponde bene',
      'vedi example.com/offerta',
      'scrivi a mario.rossi@gmail.com',
      'chiama il 333 123 4567',
    ])
      await expect(service.write(ctx, sectorWrite(body)), body).rejects.toMatchObject({ code: 'privacy' });
    await expect(service.write(ctx, sectorWrite('ok', 'Palestra Demo Pilota'))).rejects.toMatchObject({
      code: 'privacy',
    });
  });

  it('il controllo vale anche per append e lezioni di settore', async () => {
    const { service } = makeService();
    const ctx = agentCtx();
    const e = await service.write(ctx, sectorWrite('Pattern generico sugli hook.'));
    await expect(service.append(ctx, e.id, 'Esempio: Palestra Demo Pilota')).rejects.toMatchObject({
      code: 'privacy',
    });
    await expect(
      service.proposeLesson(ctx, {
        scope: 'sector',
        sectorId: FITNESS,
        text: 'Da Palestra Demo Pilota abbiamo visto...',
      }),
    ).rejects.toMatchObject({ code: 'privacy' });
  });

  it('senza elenco clienti il livello settore è bloccato (fail-closed)', async () => {
    const { memory } = makeService();
    const { MemoryService } = await import('../src/index.ts');
    const service = new MemoryService({ memory });
    await expect(service.write(agentCtx(), sectorWrite('pattern'))).rejects.toMatchObject({
      code: 'privacy',
    });
    // gli altri livelli non sono toccati
    await expect(
      service.write(agentCtx(), { scope: 'client', title: 'c', body: 'Palestra Demo Pilota' }),
    ).resolves.toBeDefined();
  });

  it('nome troppo corto non genera falsi positivi', async () => {
    const { findClientLeaks } = await import('../src/index.ts');
    expect(findClientLeaks('un bar ben gestito', [{ name: 'Bar' }])).toEqual([]);
    expect(findClientLeaks('Pizzeria da Gino ha vinto', [{ name: 'Pizzeria da Gino' }])).toHaveLength(1);
  });
});

describe('MemoryService: collegamenti e archiviazione', () => {
  it('supersedes archivia la vecchia voce senza cancellarla; related no', async () => {
    const { service, memory } = makeService();
    const ctx = agentCtx();
    const oldE = await service.write(ctx, { scope: 'client', title: 'Prezzo', body: 'mensile 49' });
    const newE = await service.write(ctx, { scope: 'client', title: 'Prezzo 2027', body: 'mensile 55' });
    const related = await service.link(ctx, { fromId: newE.id, toId: oldE.id, relation: 'related' });
    expect(related.archivedId).toBeNull();
    expect((await service.read(ctx, oldE.id)).status).toBe('active');
    const sup = await service.link(ctx, { fromId: newE.id, toId: oldE.id, relation: 'supersedes' });
    expect(sup.archivedId).toBe(oldE.id);
    expect((await service.read(ctx, oldE.id)).status).toBe('archived');
    expect(memory.allLinks()).toHaveLength(2);
    expect((await service.search(ctx, { text: 'prezzo' })).map((r) => r.id)).toEqual([newE.id]);
  });

  it('collegamenti non validi', async () => {
    const { service } = makeService();
    const ctx = agentCtx();
    const e = await service.write(ctx, { scope: 'client', title: 'A', body: 'B' });
    await expect(service.link(ctx, { fromId: e.id, toId: e.id, relation: 'related' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(
      service.link(ctx, { fromId: e.id, toId: '00000000-0000-4000-8000-0000000000ff', relation: 'related' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      service.link(ctx, { fromId: e.id, toId: e.id, relation: 'boh' as never }),
    ).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('MemoryService: lezioni', () => {
  it('lesson_propose salva la proposta con evidenze e pubblica lesson.proposed', async () => {
    const { service, learning, events } = makeService();
    const l = await service.proposeLesson(agentCtx(), {
      scope: 'agent',
      text: 'Con CTA unica il CTR sale',
      evidence: [{ kind: 'run', ref: 'r1', summary: 'CTR 2,1% vs 1,4%' }],
    });
    expect(l).toMatchObject({
      status: 'proposed',
      scope: 'agent',
      agentSlug: 'tony-stark',
      proposedBy: { type: 'agent', agentSlug: 'tony-stark' },
    });
    expect(learning.lessons).toHaveLength(1);
    expect(LessonProposedEvent.safeParse(events[0]).success).toBe(true);
  });
});

describe('MemoryService: una run vede solo la memoria del proprio cliente', () => {
  const OTHER = '00000000-0000-4000-8000-0000000000c2';

  it('non cerca, legge, scrive né modifica la memoria di un altro cliente', async () => {
    const { service } = makeService();
    const mine = agentCtx();
    const theirs = await service.write(agentCtx({ clientId: OTHER }), {
      scope: 'client',
      title: 'Offerta riservata',
      body: 'sconto segreto del 40%',
    });
    await expect(
      service.search(mine, { text: 'sconto', clientId: OTHER, scopes: ['client'] }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(await service.search(mine, { text: 'sconto' })).toEqual([]);
    await expect(service.read(mine, theirs.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(service.append(mine, theirs.id, 'x')).rejects.toMatchObject({ code: 'not_found' });
    await expect(service.archive(mine, theirs.id)).rejects.toMatchObject({ code: 'not_found' });
    const own = await service.write(mine, { scope: 'client', title: 'Mia', body: 'nota' });
    await expect(
      service.link(mine, { fromId: own.id, toId: theirs.id, relation: 'supersedes' }),
    ).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      service.write(mine, { scope: 'client', clientId: OTHER, title: 't', body: 'b' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      service.proposeLesson(mine, { scope: 'client', clientId: OTHER, text: 'lezione' }),
    ).rejects.toMatchObject({ code: 'forbidden' });
    // senza cliente attivo (es. Alfred) la memoria dei clienti resta leggibile
    expect((await service.read(agentCtx({ clientId: null }), theirs.id)).id).toBe(theirs.id);
  });
});

describe('MemoryService: privacy del livello settore, tag ed evidenze', () => {
  it('blocca il cliente nascosto nei tag di una voce di settore', async () => {
    const { service } = makeService();
    await expect(
      service.write(agentCtx(), {
        scope: 'sector',
        sectorId: FITNESS,
        title: 'Pattern',
        body: 'Gli hook con prezzo esplicito convertono meglio.',
        tags: ['palestra-demo-pilota'],
      }),
    ).rejects.toMatchObject({ code: 'privacy' });
  });

  it('blocca il cliente nelle evidenze di una lezione di settore', async () => {
    const { service, learning } = makeService();
    await expect(
      service.proposeLesson(agentCtx(), {
        scope: 'sector',
        sectorId: FITNESS,
        text: 'Gli hook con prezzo esplicito convertono meglio.',
        evidence: [{ kind: 'kpi', summary: 'CPL di Palestra Demo Pilota sceso a 4 euro' }],
      }),
    ).rejects.toMatchObject({ code: 'privacy' });
    expect(learning.lessons).toHaveLength(0);
  });
});
