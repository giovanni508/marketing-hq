import { describe, expect, it } from 'vitest';
import type { TelegramPhoneSnapshot, TelegramSimMessage } from '@/data/types';
import { classifyButton, demoSteps, formatCountdown, previewOf, safeTmeLink, voiceClock } from './format';

describe('conto alla rovescia dei codici', () => {
  it('scrive minuti e secondi e si ferma a zero', () => {
    expect(formatCountdown(15 * 60_000)).toBe('15:00');
    expect(formatCountdown(61_000)).toBe('1:01');
    expect(formatCountdown(500)).toBe('0:01');
    expect(formatCountdown(0)).toBeNull();
    expect(formatCountdown(-5)).toBeNull();
  });
  it('durata del vocale', () => {
    expect(voiceClock(14)).toBe('0:14');
    expect(voiceClock(75)).toBe('1:15');
  });
});

describe('link: solo il bot su t.me e l’app', () => {
  it('accetta il link del bot con il codice', () => {
    expect(safeTmeLink('https://t.me/HqLabSalesBot?start=0a1b2c')).toBe(
      'https://t.me/HqLabSalesBot?start=0a1b2c',
    );
    expect(safeTmeLink('https://t.me/HqLabSalesBot?startgroup=ff00')).not.toBeNull();
  });
  it('scarta ogni altro indirizzo', () => {
    for (const bad of [
      'http://t.me/HqLabSalesBot?start=ab',
      'https://t.me.evil.example/Bot?start=ab',
      'https://example.com/?start=ab',
      'javascript:alert(1)',
      'https://t.me/HqLabSalesBot?start=ab&x=1',
      'https://t.me/HqLabSalesBot',
      '',
      null,
    ])
      expect(safeTmeLink(bad)).toBeNull();
  });
  it('un pulsante in linea porta a un’azione, all’app o a t.me, mai altrove', () => {
    expect(classifyButton({ text: 'Vai', callbackData: 'hq:abc', url: null })).toEqual({
      kind: 'action',
      callbackData: 'hq:abc',
    });
    expect(classifyButton({ text: 'Live', callbackData: null, url: '/live' })).toEqual({
      kind: 'app',
      href: '/live',
    });
    expect(classifyButton({ text: 'x', callbackData: null, url: 'https://evil.example/live' }).kind).toBe(
      'blocked',
    );
    expect(classifyButton({ text: 'x', callbackData: null, url: '//evil.example' }).kind).toBe('blocked');
    expect(classifyButton({ text: 'x', callbackData: null, url: '//evilhost/live' }).kind).toBe('blocked');
    expect(
      classifyButton({ text: 'x', callbackData: null, url: 'https://t.me/HqLabSalesBot?startgroup=ab' }).kind,
    ).toBe('tme');
  });
});

const msg = (over: Partial<TelegramSimMessage>): TelegramSimMessage => ({
  messageId: 1,
  from: { kind: 'bot' },
  text: null,
  voiceSeconds: null,
  buttons: [],
  replyToMessageId: null,
  forwarded: false,
  sentAt: '2026-12-19T10:00:00.000Z',
  editedAt: null,
  ...over,
});

describe('anteprima delle chat', () => {
  it('distingue chi ha scritto e i vocali', () => {
    expect(previewOf(null)).toBe('Nessun messaggio');
    expect(previewOf(msg({ text: 'Ciao' }))).toBe('Ciao');
    expect(
      previewOf(msg({ from: { kind: 'person', name: 'Giovanni Rossi', me: true }, voiceSeconds: 14 })),
    ).toBe('Tu: Vocale 0:14');
    expect(previewOf(msg({ from: { kind: 'person', name: 'Giulia Neri', me: false }, text: 'ok' }))).toBe(
      'Giulia: ok',
    );
  });
});

describe('percorso della demo', () => {
  const phone = (chats: TelegramPhoneSnapshot['chats']): TelegramPhoneSnapshot => ({
    botUsername: 'HqLabSalesBot',
    me: { telegramUserId: 1, firstName: 'Giovanni' },
    chats,
    transcriberOnline: true,
  });
  const done = (p: TelegramPhoneSnapshot, linked: boolean) => demoSteps(p, linked).map((s) => s.done);

  it('parte tutto da fare', () => {
    expect(done(phone([]), false)).toEqual([false, false, false, false, false, false]);
  });
  it('si spunta guardando il telefono', () => {
    const me = { kind: 'person', name: 'Giovanni', me: true } as const;
    const group = {
      chatId: -100,
      type: 'group' as const,
      title: 'Palestra',
      threadId: null,
      linkedClientId: 'c1',
      messages: [
        msg({ messageId: 1, from: me, voiceSeconds: 12 }),
        msg({ messageId: 2, text: 'Partito: Zeno è al lavoro per Palestra.' }),
        msg({ messageId: 3, text: 'Bozza pronta: annunci (Kai).' }),
      ],
    };
    expect(done(phone([group]), true)).toEqual([true, true, true, true, true, true]);
    expect(done(phone([{ ...group, linkedClientId: null, messages: [] }]), true)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it('non salta avanti: un /ordine prima di persona e gruppo non spunta il passo 4', () => {
    const me = { kind: 'person', name: 'Giovanni', me: true } as const;
    const priv = {
      chatId: 1,
      type: 'private' as const,
      title: 'HQ Lab',
      threadId: null,
      linkedClientId: null,
      messages: [msg({ messageId: 1, from: me, text: '/ordine prepara il piano' })],
    };
    expect(done(phone([priv]), false)).toEqual([false, false, false, false, false, false]);
  });
  it('il passo 5 si spunta appena parte l\u2019ordine (messaggio di stato in diretta)', () => {
    const me = { kind: 'person', name: 'Giovanni', me: true } as const;
    const group = {
      chatId: -100,
      type: 'group' as const,
      title: 'Palestra',
      threadId: null,
      linkedClientId: 'c1',
      messages: [
        msg({ messageId: 1, from: me, voiceSeconds: 12 }),
        msg({ messageId: 2, text: 'Ho capito: «piano». Lo passo a Zeno per Palestra?' }),
      ],
    };
    expect(done(phone([group]), true)).toEqual([true, true, true, true, false, false]);
    group.messages.push(
      msg({ messageId: 3, text: 'Ordine di Giovanni per Palestra\n«piano»\n\nZeno · al lavoro' }),
    );
    expect(done(phone([group]), true)).toEqual([true, true, true, true, true, false]);
  });
});
