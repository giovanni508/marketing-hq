import { describe, expect, it } from 'vitest';
import { smsSegments, smsSendsOf } from '../src/index.ts';

describe('segmenti SMS', () => {
  it('GSM: 160 caratteri in un segmento, 161 in due (153 a segmento)', () => {
    expect(smsSegments('a'.repeat(160))).toBe(1);
    expect(smsSegments('a'.repeat(161))).toBe(2);
    expect(smsSegments('a'.repeat(306))).toBe(2);
    expect(smsSegments('a'.repeat(307))).toBe(3);
    expect(smsSegments('')).toBe(1);
  });
  it('accentate italiane dell’alfabeto GSM restano a 7 bit', () => {
    expect(smsSegments(`${'àèéìòù'.repeat(26)}abcd`)).toBe(1); // 160
  });
  it('i caratteri estesi (€ [ ] { } \\ ^ ~ |) contano doppio', () => {
    expect(smsSegments('€'.repeat(80))).toBe(1); // 160 septetti
    expect(smsSegments('€'.repeat(81))).toBe(2); // 162 septetti
    expect(smsSegments(`${'a'.repeat(158)}[]`)).toBe(2); // 162
    for (const c of ['[', ']', '{', '}', '\\', '^', '~', '|'])
      expect(smsSegments(`${'a'.repeat(159)}${c}`), c).toBe(2); // 161
  });
  it('un carattere esteso non si spezza tra due segmenti', () => {
    // 152 'a' + '€' (2) = 154 > 153: il carattere va nel segmento successivo
    expect(smsSegments(`${'a'.repeat(152)}€${'a'.repeat(153)}`)).toBe(3);
  });
  it('fuori dall’alfabeto GSM: UCS-2 a 70 (67) unità; le emoji ne valgono 2', () => {
    expect(smsSegments(`${'a'.repeat(69)}ç`)).toBe(1); // ç minuscola non è GSM
    expect(smsSegments(`${'a'.repeat(70)}ç`)).toBe(2);
    expect(smsSegments('😀'.repeat(35))).toBe(1); // 70 unità
    expect(smsSegments('😀'.repeat(36))).toBe(2);
    expect(smsSegments(`${'a'.repeat(100)}“`)).toBe(2); // virgolette tipografiche: tutto UCS-2
    expect(smsSegments('`'.repeat(100))).toBe(2); // il backtick non è GSM
  });
});

describe('SMS di una bozza con più chiamate', () => {
  const call = (operationId: string, type: string, message: string) => ({
    input: { operationId, params: { body: { type, message } } },
  });
  it('si contano tutti, anche se il primo passo non è un SMS', () => {
    expect(
      smsSendsOf([
        call('create-tag', '', ''),
        call('send-a-new-message', 'SMS', 'a'.repeat(161)),
        call('send-a-new-message', 'sms', 'ciao'),
        call('send-a-new-message', 'Email', 'a'.repeat(5000)),
      ]),
    ).toEqual({ segments: 3 });
    expect(smsSendsOf([call('create-tag', '', '')])).toBeNull();
    expect(smsSendsOf([])).toBeNull();
  });
});
