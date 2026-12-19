import { describe, expect, it } from 'vitest';
import {
  decodeFakeVoice,
  encodeFakeVoice,
  FakeTelegramApi,
  FakeVoiceTranscriber,
  MemoryVoiceAudioStore,
  TelegramApiError,
  TelegramUpdate,
  UpdateFactory,
  voiceExtension,
  voicePath,
} from '../src/index.ts';

const WS = '00000000-0000-4000-8000-000000000002';
const PROPOSAL = '11111111-1111-4111-8111-111111111111';

describe('FakeTelegramApi', () => {
  it('manda, modifica e risponde ai tocchi in memoria, senza rete', async () => {
    const api = new FakeTelegramApi({ botUsername: 'ProvaBot' });
    expect(api.kind).toBe('fake');
    expect(api.botUsername).toBe('ProvaBot');
    const { messageId } = await api.sendMessage({
      chatId: -100,
      text: 'ciao',
      buttons: [[{ kind: 'callback', text: 'Vai', data: `hq:${'a'.repeat(32)}` }]],
    });
    expect(api.callbackDataOf(-100, messageId, 'Vai')).toBe(`hq:${'a'.repeat(32)}`);
    await api.editMessageText({ chatId: -100, messageId, text: 'ciao due' });
    expect(api.get(-100, messageId)).toMatchObject({ text: 'ciao due', buttons: [], edits: 1 });
    // "message is not modified" non è un errore e non conta come modifica
    await api.editMessageText({ chatId: -100, messageId, text: 'ciao due' });
    expect(api.get(-100, messageId)?.edits).toBe(1);
    await api.answerCallbackQuery({ callbackQueryId: 'q', text: 'ok' });
    expect(api.answers).toEqual([{ callbackQueryId: 'q', text: 'ok', showAlert: false }]);
  });

  it('rispetta i limiti della Bot API', async () => {
    const api = new FakeTelegramApi();
    await expect(api.sendMessage({ chatId: 1, text: '' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(api.sendMessage({ chatId: 1, text: 'x'.repeat(4097) })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(
      api.sendMessage({
        chatId: 1,
        text: 'x',
        buttons: [[{ kind: 'callback', text: 'a', data: 'x'.repeat(65) }]],
      }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    await expect(api.editMessageText({ chatId: 1, messageId: 99, text: 'x' })).rejects.toMatchObject({
      code: 'message_gone',
    });
  });

  it('errori iniettati: una volta sola, per metodo e (se serve) per chat', async () => {
    const api = new FakeTelegramApi();
    api.failNext('sendMessage', new TelegramApiError('rate_limited', 'troppe', 3), -5);
    await expect(api.sendMessage({ chatId: -6, text: 'altra chat' })).resolves.toBeTruthy();
    await expect(api.sendMessage({ chatId: -5, text: 'questa' })).rejects.toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 3,
    });
    await expect(api.sendMessage({ chatId: -5, text: 'questa' })).resolves.toBeTruthy();
  });

  it('file: getFile e downloadFile con il tetto di dimensione', async () => {
    const api = new FakeTelegramApi();
    api.addFile('v1', encodeFakeVoice('ordine di prova'));
    const f = await api.getFile('v1');
    expect(f.fileSize).toBeGreaterThan(0);
    expect(decodeFakeVoice(await api.downloadFile(f.filePath))).toBe('ordine di prova');
    await expect(api.downloadFile(f.filePath, { maxBytes: 3 })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(api.getFile('manca')).rejects.toBeInstanceOf(TelegramApiError);
  });
});

describe('FakeVoiceTranscriber e archivio audio in memoria', () => {
  it('restituisce il testo che il vocale finto porta con sé; audio sconosciuto = errore', async () => {
    const t = new FakeVoiceTranscriber();
    expect(await t.available()).toBe(true);
    const out = await t.transcribe({
      audio: encodeFakeVoice('prepara le risposte'),
      mimeType: 'audio/ogg',
      durationSeconds: 7,
      language: 'it',
    });
    expect(out).toMatchObject({ text: 'prepara le risposte', language: 'it', durationMs: 7000 });
    await expect(
      t.transcribe({
        audio: new Uint8Array([1, 2, 3]),
        mimeType: 'audio/ogg',
        durationSeconds: 1,
        language: 'it',
      }),
    ).rejects.toThrow(/non riconosciuto/);
    t.setAvailable(false);
    expect(await t.available()).toBe(false);
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      new FakeVoiceTranscriber().transcribe(
        { audio: encodeFakeVoice('x'), mimeType: 'audio/ogg', durationSeconds: 1, language: 'it' },
        ctrl.signal,
      ),
    ).rejects.toThrow(/interrotta/);
  });

  it('il percorso dell’audio ha la forma che la RPC del DB accetta', async () => {
    const store = new MemoryVoiceAudioStore();
    const { path } = await store.put({
      workspaceId: WS,
      proposalId: PROPOSAL,
      audio: new Uint8Array([9]),
      mimeType: 'audio/ogg; codecs=opus',
    });
    expect(path).toBe(`${WS}/${PROPOSAL}.oga`);
    // stessa regola di `start_telegram_transcription`: <workspace>/<proposta>.<estensione 2-5 caratteri minuscoli>
    expect(path).toMatch(new RegExp(`^${WS}/${PROPOSAL}\\.[a-z0-9]{2,5}$`));
    expect(voicePath(WS, PROPOSAL, 'x-strano/ignoto')).toMatch(/\.bin$/);
    expect(voiceExtension('audio/mpeg')).toBe('mp3');
    expect([...(await store.get(path))]).toEqual([9]);
    await store.remove(path);
    expect(store.has(path)).toBe(false);
    await expect(store.get(path)).rejects.toThrow(/non trovato/);
  });
});

describe('UpdateFactory', () => {
  it('fabbrica Update che passano lo schema, con id crescenti', () => {
    const u = new UpdateFactory({ startUpdateId: 10 });
    const chat = { id: -1001, type: 'supergroup' as const, title: 'G', isForum: true };
    const from = { id: 5, firstName: 'Ada', username: 'ada' };
    const a = u.message({ chat, from, text: '/ordine fai X', threadId: 4 });
    const b = u.message({ chat, from, voice: { fileId: 'f', seconds: 3 } });
    const c = u.callback({ chat, from, messageId: 1, data: `hq:${'b'.repeat(32)}` });
    const d = u.botMemberChanged({ chat, by: from, bot: { id: 1, username: 'ProvaBot' }, status: 'kicked' });
    for (const x of [a, b, c, d]) expect(TelegramUpdate.safeParse(x).success).toBe(true);
    expect([a.update_id, b.update_id, c.update_id, d.update_id]).toEqual([10, 11, 12, 13]);
    expect(b.message.message_id).toBe(a.message.message_id + 1);
    expect(a.message).toMatchObject({ message_thread_id: 4, is_topic_message: true });
  });
});
