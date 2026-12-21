import type { ChatMessage } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MessageRow } from './message';
import { NoComputerNote, Typing } from './typing';
import { personReplyActivity } from './use-chat';

const ME = '00000000-0000-4000-8000-0000000000a1';
const NOW = new Date('2026-12-21T14:00:00.000Z').getTime();
const person = (id: string, ageS: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  workspaceId: '00000000-0000-4000-8000-000000000002',
  channel: 'squadra',
  clientId: null,
  author: { type: 'person', userId: ME },
  authorName: 'Giovanni',
  kind: 'human',
  text: 'ciao come state',
  mentions: [],
  proposals: [],
  runId: null,
  draftId: null,
  replyTo: null,
  dedupeKey: null,
  createdAt: new Date(NOW - ageS * 1000).toISOString(),
  ...over,
});
const M1 = '00000000-0000-4000-8000-0000000000d1';
const reply = (to: string, slug: string): ChatMessage =>
  person('00000000-0000-4000-8000-0000000000d9', 3, {
    author: { type: 'agent', agentSlug: slug },
    authorName: 'Kai',
    kind: 'status',
    replyTo: to,
    dedupeKey: `reply:${to}:${slug}`,
  });

describe('chat: risposte alle persone nell’app', () => {
  it('"sta scrivendo" per gli agenti che preparano la risposta, mai due volte lo stesso', () => {
    const r = personReplyActivity({
      messages: [person(M1, 5)],
      state: {
        typing: [
          { messageId: M1, agentSlug: 'clark-kent' },
          { messageId: M1, agentSlug: 'tony-stark' },
          { messageId: M1, agentSlug: 'clark-kent' },
        ],
        claimed: [M1],
      },
      me: ME,
      nowMs: NOW,
    });
    expect(r.typing.map((a) => a.slug)).toEqual(['clark-kent', 'tony-stark']);
    expect(r.noComputer.size).toBe(0);
    const html = renderToStaticMarkup(<Typing agents={r.typing} />);
    expect(html).toContain('stanno scrivendo');
  });

  it('una risposta già in chat non è più "in preparazione"', () => {
    const r = personReplyActivity({
      messages: [person(M1, 8), reply(M1, 'tony-stark')],
      state: { typing: [{ messageId: M1, agentSlug: 'tony-stark' }], claimed: [M1] },
      me: ME,
      nowMs: NOW,
    });
    expect(r.typing).toEqual([]);
  });

  it('nota "nessun computer": solo sui miei messaggi, dopo 20 s, senza prenotazione né risposta, entro 30 minuti', () => {
    const open = { typing: [], claimed: [] as string[] };
    const at = (age: number, state = open, over: Partial<ChatMessage> = {}, me: string | null = ME) =>
      personReplyActivity({ messages: [person(M1, age, over)], state, me, nowMs: NOW }).noComputer.has(M1);
    expect(at(5)).toBe(false); // troppo presto
    expect(at(25)).toBe(true);
    expect(at(25, { typing: [], claimed: [M1] })).toBe(false); // un computer l'ha preso
    expect(at(25, open, { author: { type: 'person', userId: 'altro' } })).toBe(false); // non è mio
    expect(at(25, open, {}, null)).toBe(false);
    expect(at(31 * 60)).toBe(false); // oltre la finestra di recupero
    // senza stato letto (errore o primo caricamento) non si dice nulla
    expect(
      personReplyActivity({ messages: [person(M1, 60)], state: null, me: ME, nowMs: NOW }).noComputer.size,
    ).toBe(0);
    // con una risposta già arrivata, niente nota
    expect(
      personReplyActivity({
        messages: [person(M1, 60), reply(M1, 'tony-stark')],
        state: open,
        me: ME,
        nowMs: NOW,
      }).noComputer.size,
    ).toBe(0);
  });

  it('la nota sta sotto il messaggio, con il testo atteso', () => {
    const html = renderToStaticMarkup(
      <ol>
        <MessageRow
          m={person(M1, 40)}
          me={ME}
          grouped={false}
          launched={new Set()}
          onLaunch={vi.fn()}
          note={<NoComputerNote />}
        />
      </ol>,
    );
    expect(html).toContain('data-testid="chat-no-computer"');
    expect(html).toContain('Gli agenti risponderanno appena un computer della squadra è acceso.');
    expect(html.indexOf('ciao come state')).toBeLessThan(html.indexOf('chat-no-computer'));
  });
});
