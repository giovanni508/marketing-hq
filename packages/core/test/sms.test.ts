import { describe, expect, it } from 'vitest';
import { smsSegments, smsSendAt, smsSendsOf } from '../src/index.ts';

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

describe('un SMS approvato parte all’ora giusta (decisione 577)', () => {
  const sms = (over: object = {}) => ({
    mcp: { operationId: 'send-a-new-message', params: { body: { type: 'SMS', message: 'Ciao' } } },
    ...over,
  });
  const at = (now: string, payload: object = sms(), tz?: string) =>
    smsSendAt(payload, new Date(now), tz)?.toISOString() ?? null;

  it('di giorno subito, la sera alle 9 del giorno dopo, all’alba alle 9', () => {
    expect(at('2026-12-23T09:17:00Z')).toBeNull();
    expect(at('2026-12-23T18:59:00Z')).toBeNull();
    expect(at('2026-12-23T19:00:00Z')).toBe('2026-12-24T08:00:00.000Z');
    expect(at('2026-12-23T23:30:00Z')).toBe('2026-12-24T08:00:00.000Z');
    expect(at('2026-12-23T05:00:00Z')).toBe('2026-12-23T08:00:00.000Z');
  });
  it('mai prima dell’ora scritta nella bozza, che è quella dell’agenzia', () => {
    const from = (invio_dalle: string) => sms({ invio_dalle });
    expect(at('2026-12-23T09:17:00Z', from('2026-12-23 11:00'))).toBe('2026-12-23T10:00:00.000Z');
    expect(at('2026-12-23T10:00:00Z', from('2026-12-23 11:00'))).toBeNull();
    // scritta di sera: la mattina dopo
    expect(at('2026-12-23T09:17:00Z', from('2026-12-23 21:00'))).toBe('2026-12-24T08:00:00.000Z');
    // scritta a parole: vale solo la fascia
    expect(at('2026-12-23T09:17:00Z', from('dalle 11'))).toBeNull();
    // una data impossibile non ferma niente
    expect(at('2026-12-23T09:17:00Z', from('2026-13-40 27:00'))).toBeNull();
    expect(at('2026-12-23T15:00:00Z', from('2026-12-23 11:00'), 'America/New_York')).toBe(
      '2026-12-23T16:00:00.000Z',
    );
  });
  it('il giorno del cambio dell’ora le 9 restano le 9', () => {
    expect(at('2027-03-27T21:00:00Z')).toBe('2027-03-28T07:00:00.000Z');
    expect(at('2026-10-24T20:00:00Z')).toBe('2026-10-25T08:00:00.000Z');
  });
  it('una bozza che non manda SMS non aspetta mai', () => {
    expect(at('2026-12-23T23:30:00Z', { invio_dalle: '2026-12-24 11:00', testo: 'x' })).toBeNull();
    expect(at('2026-12-23T23:30:00Z', { mcp: { operationId: 'create-post' } })).toBeNull();
    // più chiamate: basta un SMS
    expect(at('2026-12-23T23:30:00Z', { mcp: [{ operationId: 'create-tag' }, sms().mcp] })).not.toBeNull();
  });
});
