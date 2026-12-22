import { describe, expect, it } from 'vitest';
import { channelToShow, defaultChannel, SQUADRA } from './chat';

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

describe('il canale che si sta guardando', () => {
  const seen = { client: null, key: 'client:b' as never };
  it('non cambia da solo quando arriva un messaggio altrove', () => {
    const later = [ch(SQUADRA, null), ch('client:a', '2026-12-22'), ch('client:b', '2026-12-20')];
    expect(channelToShow(later, null, null)).toBe('client:a');
    expect(channelToShow(later, null, seen)).toBe('client:b');
    // nemmeno se si comincia a parlare in #squadra
    expect(channelToShow([ch(SQUADRA, '2026-12-22'), ch('client:b', null)], null, seen)).toBe('client:b');
  });
  it('si sceglie di nuovo cambiando cliente, o se il canale non c’è più', () => {
    const list = [ch(SQUADRA, null), ch('client:a', '2026-12-22'), ch('client:b', '2026-12-20')];
    expect(channelToShow(list, 'a' as never, seen)).toContain('a');
    expect(channelToShow(list.slice(0, 2), null, seen)).toBe('client:a');
  });
});
