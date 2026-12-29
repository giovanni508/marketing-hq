import type { ChatMessage } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { announceNew, segmentsOf } from '@/lib/chat';
import { MessageRow, ReplyHint } from './message';

const ME = '00000000-0000-4000-8000-0000000000a1';
const NILO_RUN = '00000000-0000-4000-8000-0000000000b1';

const base: ChatMessage = {
  id: '00000000-0000-4000-8000-0000000000d1',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  channel: 'squadra',
  clientId: null,
  author: { type: 'agent', agentSlug: 'clark-kent' },
  authorName: 'Nilo',
  kind: 'status',
  text: 'Sto leggendo le recensioni.',
  mentions: [],
  proposals: [],
  runId: null,
  draftId: null,
  replyTo: null,
  dedupeKey: null,
  createdAt: '2026-12-19T10:30:00.000Z',
};
const render = (m: Partial<ChatMessage>, props: { grouped?: boolean; dense?: boolean } = {}) =>
  renderToStaticMarkup(
    <ol>
      <MessageRow
        m={{ ...base, ...m }}
        me={ME}
        grouped={props.grouped ?? false}
        launched={new Set()}
        onLaunch={vi.fn()}
        dense={props.dense ?? false}
      />
    </ol>,
  );

describe('chat: risposte', () => {
  it('una risposta dice a chi risponde, anche se l’originale non è caricato', () => {
    const orig = {
      ...base,
      id: '00000000-0000-4000-8000-0000000000d2',
      text: 'Mi serve una mano sul report',
    };
    const reply = {
      ...base,
      replyTo: orig.id,
      dedupeKey: `reply:${orig.id}:tony-stark`,
      text: 'Ci penso io',
    };
    const withTarget = renderToStaticMarkup(<ReplyHint m={reply} target={orig} />);
    expect(withTarget).toContain('in risposta a');
    expect(withTarget).toContain('Nilo');
    expect(withTarget).toContain('Mi serve una mano');
    expect(renderToStaticMarkup(<ReplyHint m={reply} />)).toContain('un messaggio precedente');
    expect(renderToStaticMarkup(<ReplyHint m={base} />)).toBe('');
  });
});

describe('chat: messaggi come vignette', () => {
  it('mostra il nome dell’eroe, piccolo l’agente e il ruolo', () => {
    const html = render({});
    expect(html).toContain('Nilo');
    expect(html).toContain('Clark Kent');
    expect(html.toLowerCase()).toContain('recensioni');
  });

  it('nella chat fissa a destra il ruolo non c’è (lo spazio è poco), il nome sì', () => {
    const html = render({}, { dense: true });
    expect(html).toContain('Nilo');
    expect(html).not.toContain('recensioni</span>');
  });

  it('stile diverso per tipo di messaggio', () => {
    expect(render({ kind: 'status' })).toContain('balloon-quiet');
    expect(render({ kind: 'alert', text: 'Meta Ads è giallo' })).toContain('balloon-alert');
    expect(render({ kind: 'result', text: 'Fatto' })).toContain('Risultato');
    const human = render({
      kind: 'human',
      author: { type: 'person', userId: ME },
      authorName: 'Giovanni',
    });
    expect(human).toContain('balloon-human');
    expect(human).toContain('flex-row-reverse');
    expect(render({ author: { type: 'system' }, authorName: 'HQ', text: 'Nilo è in coda.' })).toContain('HQ');
  });

  it('il passaggio mostra la freccia verso l’agente menzionato', () => {
    const html = render({
      kind: 'handoff',
      text: 'Passo la palla a @Kai.',
      mentions: [{ type: 'agent', agentSlug: 'tony-stark', label: '@Kai' }],
    });
    expect(html).toContain('prende il testimone');
    expect(html).toContain('href="/agenti/tony-stark"');
  });

  it('menzioni evidenziate e cliccabili, collegamenti a run e bozza', () => {
    const html = render({
      kind: 'result',
      text: 'Bozza pronta, @Giovanni.',
      mentions: [{ type: 'person', userId: ME, label: '@Giovanni' }],
      runId: NILO_RUN,
      draftId: '00000000-0000-4000-8000-0000000000e1',
    });
    expect(html).toContain('class="mention');
    expect(html).toContain(`href="/live/${NILO_RUN}"`);
    expect(html).toContain('href="/approvazioni?bozza=00000000-0000-4000-8000-0000000000e1"');
    // nella chat fissa a destra ci sono gli stessi collegamenti: da lì si guarda il lavoro
    expect(render({ runId: NILO_RUN }, { dense: true })).toContain(`href="/live/${NILO_RUN}"`);
  });

  it('le proposte di lavoro mostrano "Lancia" (che apre il passo di conferma, mai un lancio)', () => {
    const html = render({
      kind: 'human',
      author: { type: 'person', userId: ME },
      authorName: 'Giovanni',
      text: '@Nilo rispondi alle recensioni',
      mentions: [{ type: 'agent', agentSlug: 'clark-kent', label: '@Nilo' }],
      proposals: [{ agentSlug: 'clark-kent', clientId: null, text: 'rispondi alle recensioni' }],
    });
    expect(html).toContain('Lancia Nilo');
    expect(
      render(
        {
          kind: 'human',
          author: { type: 'person', userId: ME },
          authorName: 'G',
          proposals: [{ agentSlug: 'clark-kent', clientId: null, text: 'x' }],
        },
        { dense: true },
      ),
    ).toContain('Lancia Nilo');
  });

  it('se si chiede un piano editoriale a un altro agente, il pulsante dice già Sole (586)', () => {
    const html = render({
      kind: 'human',
      author: { type: 'person', userId: ME },
      authorName: 'Giovanni',
      text: '@Nilo preparami il piano editoriale di marzo',
      mentions: [{ type: 'agent', agentSlug: 'clark-kent', label: '@Nilo' }],
      proposals: [
        { agentSlug: 'clark-kent', clientId: null, text: 'preparami il piano editoriale di marzo' },
      ],
    });
    expect(html).toContain('Lancia Sole');
    expect(html).not.toContain('Lancia Nilo');
  });

  it('il testo delle persone è testo semplice: niente HTML né link interpretati', () => {
    const html = render({
      kind: 'human',
      author: { type: 'person', userId: ME },
      authorName: 'Giovanni',
      text: 'guarda https://example.com/x e &lt;b&gt;grassetto&lt;/b&gt;',
    });
    expect(html).not.toContain('<a href="https://example.com');
    expect(html).not.toContain('<b>');
    expect(html).toContain('https://example.com/x');
  });

  it('i messaggi dello stesso autore ravvicinati non ripetono nome e avatar', () => {
    expect(render({}, { grouped: true })).not.toContain('font-display');
  });
});

describe('chat: testo con menzioni', () => {
  it('spezza il testo sulle etichette scritte, senza toccare le parole simili', () => {
    const segs = segmentsOf('Ciao @Kai e @Kaitlyn, vai @kai!', [
      { type: 'agent', agentSlug: 'tony-stark', label: '@Kai' },
    ]);
    const hits = segs.filter((s) => 'mention' in s).map((s) => s.text);
    expect(hits).toEqual(['@Kai', '@kai']);
    expect(segs.map((s) => s.text).join('')).toBe('Ciao @Kai e @Kaitlyn, vai @kai!');
  });
});

describe('chat: annunci per gli screen reader', () => {
  const at = (id: string, min: number, m: Partial<ChatMessage> = {}): ChatMessage => ({
    ...base,
    id: `00000000-0000-4000-8000-0000000001${id}`,
    text: `Messaggio ${id}`,
    createdAt: new Date(Date.UTC(2026, 11, 19, 10, min)).toISOString(),
    ...m,
  });
  const a = at('01', 1);
  const b = at('02', 2);
  const c = at('03', 3);
  const d = at('04', 4);

  it('il primo caricamento e i messaggi più vecchi caricati in cima non si annunciano', () => {
    expect(announceNew([], [a, b, c], ME)).toBeNull();
    expect(announceNew([c, d], [a, b, c, d], ME)).toBeNull();
    expect(announceNew([c, d], [c, d], ME)).toBeNull();
  });

  it('i messaggi nuovi in fondo sì, con chi parla; i propri no', () => {
    expect(announceNew([a], [a, b], ME)).toBe('Nilo: Messaggio 02');
    expect(announceNew([a], [a, b, c], ME)).toBe('2 messaggi nuovi. L’ultimo, di Nilo: Messaggio 03');
    const mine = at('05', 5, {
      kind: 'human',
      author: { type: 'person', userId: ME },
      authorName: 'Giovanni',
    });
    expect(announceNew([a], [a, mine], ME)).toBeNull();
  });
});
