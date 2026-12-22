import type { ClaudeCodeAgentState, ClaudeCodeEvent } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
  addClaudeCodeEvents,
  claudeCodeAgentsSummary,
  claudeCodePollMs,
  claudeCodeStatus,
  groupClaudeCodeTurns,
  isClaudeCodeOfToday,
  isStartExpired,
} from './claude-code.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();
const ev = (seq: number, kind: ClaudeCodeEvent['kind'], agentSlug: string | null): ClaudeCodeEvent => ({
  id: `e${seq}`,
  sessionId: 's',
  seq,
  agentSlug,
  kind,
  text: `${kind} ${seq}`,
  at: ago(100 - seq),
});

describe('testi dello stato della sessione', () => {
  const s = (phase: string, sec: number) =>
    claudeCodeStatus({ phase: phase as never, message: null, requestedAt: ago(sec) }, NOW);

  it('mai aperta, in attesa, aperta, errore', () => {
    expect(claudeCodeStatus(null, NOW)).toMatchObject({ tone: 'fermo', canStart: true, canClose: false });
    expect(s('in_coda', 5)).toMatchObject({ tone: 'attesa', detail: null, canStart: false });
    expect(s('in_coda', 30).detail).toMatch(/Ci sta mettendo/);
    expect(s('aperta', 3600)).toMatchObject({ tone: 'ok', canStart: true, canClose: true });
    expect(s('errore', 5)).toMatchObject({ tone: 'errore', canStart: true });
  });
  it('computer spento o agenti tutti fermi: non dice che è aperto, e la finestra si può riaprire', () => {
    const aperta = { phase: 'aperta' as const, message: 'Squadra aperta', requestedAt: ago(3600) };
    const agenti = (...states: ClaudeCodeAgentState[]) =>
      states.map((state, i) => ({ slug: `a${i}`, state }));
    const stato = (extra: object) => claudeCodeStatus({ ...aperta, ...extra }, NOW);
    expect(stato({ agents: agenti('al_lavoro', 'pronto'), deviceOnline: false })).toMatchObject({
      title: 'Il computer HQ è spento',
      tone: 'fermo',
      canStart: true,
      canClose: true,
    });
    expect(stato({ agents: agenti('chiuso', 'non_aperto'), deviceOnline: true })).toMatchObject({
      title: 'Gli agenti sono fermi',
      tone: 'fermo',
      canStart: true,
    });
    // appena aperta, o con qualcuno in piedi, o senza saperlo: resta aperta
    for (const extra of [
      { agents: agenti('da_aprire'), deviceOnline: true },
      { agents: agenti('chiuso', 'pronto'), deviceOnline: true },
      { agents: agenti('non_aperto'), deviceOnline: null },
      {},
    ])
      expect(stato(extra)).toMatchObject({
        title: 'Claude Code è aperto',
        detail: 'Squadra aperta',
        tone: 'ok',
      });
  });
  it('dopo 3 minuti una richiesta non aperta si può rifare', () => {
    expect(isStartExpired({ phase: 'apertura', message: null, requestedAt: ago(181) }, NOW)).toBe(true);
    expect(isStartExpired({ phase: 'aperta', message: null, requestedAt: ago(9999) }, NOW)).toBe(false);
    expect(s('in_coda', 200)).toMatchObject({ tone: 'errore', canStart: true });
  });
  it('riassunto degli agenti, anche quando ne partono meno', () => {
    const r = claudeCodeAgentsSummary([
      { slug: 'a', state: 'al_lavoro' },
      { slug: 'b', state: 'aspetta_te' },
      { slug: 'c', state: 'pronto' },
      { slug: 'd', state: 'non_aperto' },
    ]);
    expect(r).toMatchObject({ total: 4, open: 3, working: 1, waiting: 1, notOpened: 1 });
    expect(r.text).toBe('3 agenti aperti su 4, 1 al lavoro, 1 aspetta te, 1 non aperto');
  });
});

describe('ogni quanto rileggere', () => {
  const poll = (phase: string, sec: number, state: 'pronto' | 'al_lavoro' = 'pronto') =>
    claudeCodePollMs(
      { phase: phase as never, message: null, requestedAt: ago(sec), agents: [{ slug: 'fury', state }] },
      NOW,
    );

  it('svelti mentre si apre, poi piano: la finestra resta aperta tutto il giorno', () => {
    expect(poll('in_coda', 5)).toBe(2000);
    expect(poll('apertura', 5)).toBe(2000);
    expect(poll('aperta', 3600, 'al_lavoro')).toBe(10_000);
    expect(poll('aperta', 3600)).toBe(60_000);
    // computer spento: «al lavoro» è l'ultimo stato arrivato, non c'è fretta
    const s = { phase: 'aperta' as const, message: null, requestedAt: ago(3600), deviceOnline: false };
    expect(claudeCodePollMs({ ...s, agents: [{ slug: 'fury', state: 'al_lavoro' }] }, NOW)).toBe(60_000);
  });
  it('mai aperta, chiusa o scaduta: non si rilegge', () => {
    expect(claudeCodePollMs(null, NOW)).toBeNull();
    for (const p of ['chiusa', 'errore', 'annullata']) expect(poll(p, 5)).toBeNull();
    expect(poll('in_coda', 200)).toBeNull();
  });
});

describe('eventi già letti e nuovi', () => {
  it('si aggiungono in coda solo quelli mai visti', () => {
    const had = [ev(0, 'persona', 'fury'), ev(1, 'agente', 'fury')];
    expect(
      addClaudeCodeEvents(had, [ev(1, 'agente', 'fury'), ev(2, 'persona', 'fury')]).map((e) => e.seq),
    ).toEqual([0, 1, 2]);
    // niente di nuovo: resta lo stesso elenco, e lo schermo non si ridisegna
    expect(addClaudeCodeEvents(had, [])).toBe(had);
    expect(addClaudeCodeEvents(had, [ev(1, 'agente', 'fury')])).toBe(had);
  });
});

describe('battute persona → agente', () => {
  it('con sessioni intrecciate ogni agente ha le sue', () => {
    const turns = groupClaudeCodeTurns([
      ev(3, 'agente', 'fury'),
      ev(0, 'persona', 'fury'),
      ev(1, 'persona', 'sole'),
      ev(2, 'attivita', 'fury'),
      ev(4, 'agente', 'sole'),
      ev(5, 'persona', 'fury'),
      ev(6, 'stato', null),
      ev(3, 'agente', 'fury'),
    ]);
    expect(turns.map((t) => [t.key, t.agentSlug, t.person?.seq ?? null])).toEqual([
      ['0', 'fury', 0],
      ['1', 'sole', 1],
      ['5', 'fury', 5],
      ['6', null, null],
    ]);
    expect(turns[0]?.replies.map((e) => e.seq)).toEqual([3]);
    expect(turns[0]?.activity.map((e) => e.seq)).toEqual([2]);
    expect(turns[1]?.replies.map((e) => e.seq)).toEqual([4]);
    expect(turns[3]?.notes.map((e) => e.seq)).toEqual([6]);
  });
});

describe('le sessioni di oggi (per il Capo)', () => {
  const at = (
    phase: 'aperta' | 'chiusa' | 'in_coda',
    requestedAt: string,
    lastEventAt: string | null = null,
  ) => isClaudeCodeOfToday({ phase, requestedAt, lastEventAt }, NOW, 'Europe/Rome');
  it('oggi nel fuso dell’agenzia, o ancora aperta', () => {
    expect(at('chiusa', '2026-12-21T23:30:00.000Z')).toBe(true); // a Roma è già il 22
    expect(at('chiusa', '2026-12-21T12:00:00.000Z')).toBe(false);
    expect(at('aperta', '2026-12-20T12:00:00.000Z')).toBe(true);
    expect(at('in_coda', '2026-12-20T12:00:00.000Z')).toBe(false);
  });
});
