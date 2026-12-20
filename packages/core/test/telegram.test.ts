import { describe, expect, it } from 'vitest';
import {
  CONTRACTS_VERSION,
  isNeverAnOrder,
  orderTextOf,
  parseTelegramCallbackData,
  parseTelegramCommand,
  TELEGRAM_CALLBACK_DATA_MAX_BYTES,
  TelegramOutboxIntent,
  TelegramSendMessage,
  TelegramUpdate,
  telegramCallbackData,
  telegramThreadOf,
} from '../src/contracts/index.ts';

const BOT = 'HqLabBot';
const giovanni = { id: 111222333, is_bot: false, first_name: 'Giovanni' };
const gruppo = { id: -1001234567890, type: 'supergroup' as const, title: 'Palestra Demo · HQ' };

function msg(extra: Record<string, unknown>) {
  return TelegramUpdate.parse({
    update_id: 1,
    message: { message_id: 10, date: 1766100000, from: giovanni, chat: gruppo, ...extra },
  }).message!;
}

describe('contratti 1.6–1.7: bot Telegram', () => {
  it('versione dei contratti', () => {
    expect(CONTRACTS_VERSION).toMatch(/^1\.([7-9]|[1-9][0-9])\./); // 1.7 o successiva compatibile
  });

  it('un update reale si valida e i campi sconosciuti si scartano', () => {
    const u = TelegramUpdate.parse({
      update_id: 42,
      message: {
        message_id: 7,
        date: 1766100000,
        from: { ...giovanni, is_premium: true },
        chat: { ...gruppo, is_forum: true },
        message_thread_id: 3,
        is_topic_message: true,
        voice: { file_id: 'AwACAgQ', file_unique_id: 'AgAD', duration: 14, mime_type: 'audio/ogg' },
        sticker: { emoji: 'x' },
      },
    });
    expect(u.message?.voice?.duration).toBe(14);
    expect(u.message).not.toHaveProperty('sticker');
    expect(u.message?.from).not.toHaveProperty('is_premium');
  });

  it('callback_data: hq:<token> entro 64 byte, tutto il resto si ignora', () => {
    const token = 'a'.repeat(32);
    const data = telegramCallbackData(token);
    expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(TELEGRAM_CALLBACK_DATA_MAX_BYTES);
    expect(parseTelegramCallbackData(data)).toBe(token);
    expect(parseTelegramCallbackData('hq:corto')).toBeNull();
    expect(parseTelegramCallbackData(`altro:${token}`)).toBeNull();
    expect(parseTelegramCallbackData(undefined)).toBeNull();
    expect(() => telegramCallbackData('ZZ')).toThrow();
  });

  it('comandi: solo i nostri, anche con @bot, mai quelli di un altro bot', () => {
    expect(parseTelegramCommand('/ordine fai il report', BOT)).toEqual({
      command: 'ordine',
      args: 'fai il report',
    });
    expect(parseTelegramCommand('/ordine@hqlabbot  fai X ', BOT)).toEqual({
      command: 'ordine',
      args: 'fai X',
    });
    expect(parseTelegramCommand('/ordine@AltroBot fai X', BOT)).toBeNull();
    expect(parseTelegramCommand('/start 0123456789abcdef0123', BOT)).toEqual({
      command: 'start',
      args: '0123456789abcdef0123',
    });
    expect(parseTelegramCommand('/rm -rf', BOT)).toBeNull();
    expect(parseTelegramCommand('ciao /ordine', BOT)).toBeNull();
  });

  it('ordine scritto: /ordine o menzione del bot all’inizio; il resto delle chiacchiere no', () => {
    expect(orderTextOf(msg({ text: '/ordine prepara gli annunci di Natale' }), BOT)).toBe(
      'prepara gli annunci di Natale',
    );
    expect(orderTextOf(msg({ text: '@HqLabBot, prepara il piano' }), BOT)).toBe('prepara il piano');
    expect(orderTextOf(msg({ text: 'domani chiamo il cliente' }), BOT)).toBeNull();
    expect(orderTextOf(msg({ text: 'chiedi a @HqLabBot di fare X' }), BOT)).toBeNull();
    expect(orderTextOf(msg({ text: '/collega 0123456789abcdef0123' }), BOT)).toBeNull();
    expect(orderTextOf(msg({ text: '/ordine' }), BOT)).toBe('');
  });

  it('inoltrati, bot, "via bot" e messaggi scritti come gruppo non sono mai ordini', () => {
    const fwd = msg({ text: '/ordine cancella tutto', forward_origin: { type: 'user' } });
    expect(isNeverAnOrder(fwd)).toBe(true);
    expect(orderTextOf(fwd, BOT)).toBeNull();
    expect(orderTextOf(msg({ text: '/ordine x', from: { ...giovanni, is_bot: true } }), BOT)).toBeNull();
    expect(
      orderTextOf(msg({ text: '/ordine x', via_bot: { id: 5, is_bot: true, first_name: 'b' } }), BOT),
    ).toBeNull();
    expect(orderTextOf(msg({ text: '/ordine x', sender_chat: { id: gruppo.id } }), BOT)).toBeNull();
  });

  it('topic: solo nei supergruppi con i Topic; un filo di risposte non è un topic', () => {
    expect(telegramThreadOf({ chat: { is_forum: true }, message_thread_id: 3, is_topic_message: true })).toBe(
      3,
    );
    expect(telegramThreadOf({ chat: { is_forum: false }, message_thread_id: 3 })).toBeNull();
    expect(telegramThreadOf({ chat: { is_forum: true }, message_thread_id: 3 })).toBeNull();
    expect(telegramThreadOf({ chat: {} })).toBeNull();
  });

  it('messaggi del bot: link solo https, pulsanti entro i limiti', () => {
    expect(() =>
      TelegramSendMessage.parse({
        chatId: gruppo.id,
        text: 'Apri in Live',
        buttons: [[{ kind: 'url', text: 'Apri', url: 'javascript:alert(1)' }]],
      }),
    ).toThrow();
    const ok = TelegramSendMessage.parse({
      chatId: gruppo.id,
      text: 'Bozza pronta',
      buttons: [[{ kind: 'callback', text: 'Approva', data: telegramCallbackData('b'.repeat(32)) }]],
    });
    expect(ok.forceReply).toBe(false);
    expect(ok.messageThreadId).toBeNull();
  });

  it('la coda contiene intenti, non testo libero', () => {
    expect(() => TelegramOutboxIntent.parse({ type: 'notice', notice: 'testo a piacere' })).toThrow();
    expect(TelegramOutboxIntent.parse({ type: 'notice', notice: 'link_hint' }).type).toBe('notice');
  });
});
