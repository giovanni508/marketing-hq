import { describe, expect, it } from 'vitest';
import { defaultChannel, SQUADRA } from './chat';

const ch = (key: string, lastMessageAt: string | null) => ({ channel: { key: key as never }, lastMessageAt });

describe('da quale canale si parte', () => {
  it('dal cliente scelto; altrimenti da #squadra, se qualcuno ci ha scritto', () => {
    expect(defaultChannel([ch(SQUADRA, null)], 'c1' as never)).toContain('c1');
    expect(defaultChannel([ch(SQUADRA, '2026-01-01'), ch('client:a', '2026-12-01')], null)).toBe(SQUADRA);
  });
  it('se #squadra è vuota, dal canale dove si è parlato per ultimo', () => {
    const list = [ch(SQUADRA, null), ch('client:a', '2026-12-01'), ch('client:b', '2026-12-20')];
    expect(defaultChannel(list, null)).toBe('client:b');
    expect(defaultChannel([ch(SQUADRA, null), ch('client:a', null)], null)).toBe(SQUADRA);
    expect(defaultChannel([], null)).toBe(SQUADRA);
  });
});
