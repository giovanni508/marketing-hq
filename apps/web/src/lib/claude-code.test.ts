import type { ClaudeCodeEvent } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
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
    expect(r.text).toBe('3 agenti aperti su 4 · 1 al lavoro · 1 aspetta te · 1 non aperto');
  });
});

describe('ogni quanto rileggere', () => {
  const poll = (phase: string, sec: number, state: 'pronto' | 'al_lavoro' = 'pronto', visible = true) =>
    claudeCodePollMs(
      { phase: phase as never, message: null, requestedAt: ago(sec), agents: [{ slug: 'fury', state }] },
      NOW,
      visible,
    );

  it('svelti mentre si apre, poi piano: la finestra resta aperta tutto il giorno', () => {
    expect(poll('in_coda', 5)).toBe(2000);
    expect(poll('apertura', 5)).toBe(2000);
    expect(poll('aperta', 3600, 'al_lavoro')).toBe(10_000);
    expect(poll('aperta', 3600)).toBe(60_000);
  });
  it('mai aperta, chiusa, scaduta o scheda nascosta: non si rilegge', () => {
    expect(claudeCodePollMs(null, NOW)).toBeNull();
    for (const p of ['chiusa', 'errore', 'annullata']) expect(poll(p, 5)).toBeNull();
    expect(poll('in_coda', 200)).toBeNull();
    expect(poll('aperta', 3600, 'al_lavoro', false)).toBeNull();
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
