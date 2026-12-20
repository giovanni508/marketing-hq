import { describe, expect, it } from 'vitest';
import { navFor } from './nav';

const has = (items: { href: string }[]) => items.some((n) => n.href === '/telefono');

describe('menu: voci Skill e Agenzie', () => {
  it('Skill per tutti, Agenzie solo per il super admin', () => {
    expect(navFor(null).map((n) => n.href)).toContain('/skill');
    expect(navFor({}).map((n) => n.href)).not.toContain('/agenzie');
    expect(navFor({ platformAdmin: false }).map((n) => n.href)).not.toContain('/agenzie');
    expect(navFor({ platformAdmin: true }).map((n) => n.href)).toContain('/agenzie');
  });
});

describe('menu: voce "Telefono" solo con il backend simulato', () => {
  it('simulato: c’è', () => {
    expect(has(navFor({ simulated: true }))).toBe(true);
  });
  it('non simulato, senza flag o senza sessione: non c’è', () => {
    expect(has(navFor({ simulated: false }))).toBe(false);
    expect(has(navFor({}))).toBe(false);
    expect(has(navFor(null))).toBe(false);
  });
  it('le altre voci restano sempre', () => {
    expect(navFor(null).map((n) => n.href)).toContain('/caverna');
    expect(navFor(null).length).toBe(navFor({ simulated: true }).length - 1);
  });
});

describe('menu: voce "Agenzie" solo per il super admin di piattaforma', () => {
  const agenzie = (s: Parameters<typeof navFor>[0]) => navFor(s).some((n) => n.href === '/agenzie');
  it('super admin: c’è (in simulazione o in produzione)', () => {
    expect(agenzie({ platformAdmin: true })).toBe(true);
    expect(agenzie({ platformAdmin: true, simulated: true })).toBe(true);
  });
  it('tutti gli altri, anche un Capo: non c’è', () => {
    expect(agenzie({ platformAdmin: false })).toBe(false);
    expect(agenzie({ simulated: true })).toBe(false);
    expect(agenzie({})).toBe(false);
    expect(agenzie(null)).toBe(false);
  });
});
