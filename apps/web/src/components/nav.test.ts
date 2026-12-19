import { describe, expect, it } from 'vitest';
import { navFor } from './nav';

const has = (items: { href: string }[]) => items.some((n) => n.href === '/telefono');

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
