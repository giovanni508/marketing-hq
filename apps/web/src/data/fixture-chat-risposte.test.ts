import { WORKSPACE_IDS } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { FixtureDataSource } from './fixture-source';

const SP = WORKSPACE_IDS.salesProcess;

/** Gli agenti rispondono alle persone anche nei dati dimostrativi (decisioni 382-389). */
describe('fixture: risposte degli agenti alle persone', { timeout: 60_000 }, () => {
  it('"sta scrivendo", poi la risposta in risposta al messaggio; il messaggio risulta preso in carico', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    const m = await ds.postChatMessage(SP, 'squadra', 'ciao come state');
    // il messaggio è subito preso in carico e almeno un agente sta preparando la risposta
    const during = await ds.getChatReplyState(SP, 'squadra');
    expect(during.claimed).toContain(m.id);
    expect(during.typing.length).toBeGreaterThanOrEqual(1);
    expect(during.typing.length).toBeLessThanOrEqual(3);
    expect(during.typing.every((t) => t.messageId === m.id)).toBe(true);

    for (let i = 0; i < 100; i++) {
      if ((await ds.getChatReplyState(SP, 'squadra')).typing.length === 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const after = await ds.getChatReplyState(SP, 'squadra');
    expect(after.typing).toEqual([]);
    const page = await ds.listChatMessages(SP, 'squadra');
    const replies = page.messages.filter((x) => x.replyTo === m.id);
    expect(replies.length).toBe(during.typing.length);
    for (const r of replies) {
      expect(r.author.type).toBe('agent');
      expect(r.dedupeKey).toBe(`reply:${m.id}:${r.author.type === 'agent' ? r.author.agentSlug : ''}`);
      expect(r.mentions).toEqual([]);
    }
  });

  it('l’indicatore è del canale: un messaggio in #squadra non fa scrivere nessuno nel canale di un cliente', async () => {
    const ds = new FixtureDataSource();
    await ds.signIn({ method: 'google', email: 'giovanni@example.com' });
    const channels = await ds.listChatChannels(SP);
    const client = channels.find((c) => c.channel.clientId)?.channel.key as string;
    await ds.postChatMessage(SP, 'squadra', 'ciao come state');
    expect((await ds.getChatReplyState(SP, 'squadra')).typing.length).toBeGreaterThan(0);
    expect((await ds.getChatReplyState(SP, client)).typing).toEqual([]);
  });
});
