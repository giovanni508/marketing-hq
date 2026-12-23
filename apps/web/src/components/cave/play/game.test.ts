import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CRACK_MS, EMOTES, emoteRequest, nextRow, prankRequest, ROW_MS, whipMove } from './game.ts';
import { agentSlugs } from './glb-fixture.ts';
import { LINES, lineFor, RHYTHM, STILL } from './lines.ts';
import { MOVES } from './moves.ts';
import { endPlay, isActing, onPlay, type Play, startPlay } from './play-store.ts';
import { requestPlay, setDirector } from './stage-calls.ts';

const slugs = agentSlugs();

describe('battute', () => {
  it('ci sono per tutti e 19, e solo per loro', () => {
    expect(Object.keys(LINES).sort()).toEqual([...slugs].sort());
    for (const slug of slugs)
      for (const prank of ['frusta', 'cinque', 'solletico', 'complimento'] as const)
        for (let n = 1; n < 9; n++) expect(lineFor(slug, prank, n, n), `${slug} ${prank} ${n}`).toBeTruthy();
  });

  it('sono brevi, tutte diverse, senza maiuscole urlate né segni da interfaccia', () => {
    const all = [
      ...Object.values(LINES).flatMap((l) => [...l.frusta, ...l.cinque, ...l.solletico, ...l.complimento]),
      ...RHYTHM,
      ...Object.values(STILL),
    ];
    expect(new Set(all).size).toBe(all.length);
    for (const line of all) {
      expect(line.length, line).toBeLessThanOrEqual(70);
      expect(line, line).not.toMatch(/[·→]|\b[A-ZÀ-Ú]{4,}\b/);
    }
  });

  it('con il movimento ridotto ogni mossa ha la sua battuta', () => {
    for (const e of EMOTES)
      expect(emoteRequest('tony-stark', e.id, true)).toMatchObject({ move: null, line: STILL[e.id] });
  });
});

describe('frustate di fila', () => {
  it('la reazione cambia a ogni schiocco e dopo una pausa si ricomincia', () => {
    const moves = [1, 2, 3, 4, 5, 6].map(whipMove);
    expect(new Set(moves).size).toBe(6);
    let row = nextRow(undefined, 1000);
    expect(row.n).toBe(1);
    row = nextRow(row, 3000);
    expect(row.n).toBe(2);
    expect(prankRequest('tony-stark', 'frusta', row, false)).toMatchObject({
      move: 'corsetta',
      delay: CRACK_MS,
    });
    row = nextRow(row, 3000 + ROW_MS + 1);
    expect(row.n).toBe(1);
  });

  it('con il movimento ridotto resta solo la battuta', () => {
    const r = prankRequest('alfred', 'frusta', nextRow(undefined, 0), true);
    expect(r.move).toBeNull();
    expect(r.line).toBe(LINES.alfred?.frusta[0]);
    expect(r.delay).toBeUndefined();
  });
});

describe('cosa sta giocando chi', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    setDirector(null);
    vi.useRealTimers();
  });

  it('una mossa finisce da sola, e uno stato vero la interrompe subito', () => {
    startPlay({ slug: 'alfred', move: 'inchino', prank: null, line: null });
    expect(isActing('alfred')).toBe(true);
    vi.advanceTimersByTime(MOVES.inchino.seconds * 1000 + 20);
    expect(isActing('alfred')).toBe(false);
    startPlay({ slug: 'alfred', move: 'inchino', prank: null, line: 'x' });
    endPlay('alfred');
    expect(isActing('alfred')).toBe(false);
  });

  it('la fine di una mossa vecchia non spegne quella nuova', () => {
    const a = startPlay({ slug: 'alfred', move: 'sobbalzo', prank: 'frusta', line: null });
    vi.advanceTimersByTime(500);
    startPlay({ slug: 'alfred', move: 'corsetta', prank: 'frusta', line: null });
    endPlay('alfred', a.id);
    expect(isActing('alfred')).toBe(true);
    endPlay('alfred');
  });

  it('con la stanza 3D decide lei quando far partire la mossa; senza, parte subito', () => {
    const seen: Play[] = [];
    const stop = onPlay((p) => seen.push(p));
    setDirector(() => true);
    requestPlay(emoteRequest('alfred', 'capriola', false));
    expect(seen).toHaveLength(0);
    setDirector(null);
    requestPlay(emoteRequest('alfred', 'capriola', false));
    expect(seen).toHaveLength(1);
    stop();
    endPlay('alfred');
  });
});
