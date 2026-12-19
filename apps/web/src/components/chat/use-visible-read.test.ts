import { describe, expect, it } from 'vitest';
import { newestVisible } from './use-visible-read';

describe('letto solo ciò che si vede', () => {
  it('il più recente tra i visibili, mai uno fuori dallo schermo', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    expect(newestVisible(ids, new Set(['b', 'c']))).toBe('c');
    expect(newestVisible(ids, new Set(['e']))).toBe('e');
    expect(newestVisible(ids, new Set())).toBeNull();
    expect(newestVisible([], new Set(['a']))).toBeNull();
  });
});
