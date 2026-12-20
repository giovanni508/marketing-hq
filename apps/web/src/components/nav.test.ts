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

describe('menu: voce "Collega Claude" non per i Viewer', () => {
  const has = (role?: string | null) => navFor({}, role).some((n) => n.href === '/collega-claude');
  it('c\u2019è per Capo, Manager, Operatore e senza ruolo noto', () => {
    for (const r of ['capo', 'manager', 'operatore', null, undefined]) expect(has(r)).toBe(true);
  });
  it('per i Viewer non c\u2019è', () => {
    expect(has('viewer')).toBe(false);
  });
});
