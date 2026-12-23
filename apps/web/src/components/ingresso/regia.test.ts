import { describe, expect, it } from 'vitest';
import { BEAT, paceOf, STEPS, type Step, stepsDone, stepText } from './regia.ts';

describe('la regia dell’ingresso', () => {
  it('i catenacci rientrano in ordine, anche se la scena è pronta prima dei dati', () => {
    expect(stepsDone(new Set<Step>())).toBe(0);
    expect(stepsDone(new Set<Step>(['caverna']))).toBe(0);
    expect(stepsDone(new Set<Step>(['persona', 'agenzia', 'caverna']))).toBe(2);
    expect(stepsDone(new Set(STEPS))).toBe(STEPS.length);
  });

  it('dice sempre cosa sta aspettando, e alla fine che è pronta', () => {
    expect(STEPS.map((_, i) => stepText(i))).toEqual([
      'Riconosco chi sei',
      'Apro la tua agenzia',
      'Chiamo la squadra',
      'Accendo la Caverna',
    ]);
    expect(stepText(STEPS.length)).toBe('Caverna pronta');
  });

  it('l’ingresso intero si vede la prima volta nella Caverna, poi è svelto', () => {
    const base = { reduced: false, wanted: true, seen: false, cave: true };
    expect(paceOf(base)).toBe('piena');
    expect(paceOf({ ...base, seen: true })).toBe('svelta');
    // chi arriva da una notifica su una bozza vuole la bozza
    expect(paceOf({ ...base, cave: false })).toBe('svelta');
  });

  it('con il movimento ridotto o con le porte spente non si muove niente', () => {
    expect(paceOf({ reduced: true, wanted: true, seen: false, cave: true })).toBe('ferma');
    expect(paceOf({ reduced: false, wanted: false, seen: false, cave: true })).toBe('ferma');
  });

  it('non fa aspettare: con i dati già pronti si è dentro in meno di quattro secondi, e poi in poco più di uno', () => {
    const total = (p: keyof typeof BEAT) => BEAT[p].bolt * STEPS.length + BEAT[p].wheel + BEAT[p].open;
    expect(total('piena')).toBeLessThan(4000);
    expect(total('svelta')).toBeLessThan(1200);
    expect(total('ferma')).toBeLessThan(400);
  });
});
