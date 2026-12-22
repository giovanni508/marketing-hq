import type { ClaudeCodeEvent } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import {
  claudeCodeDoing,
  claudeCodeInPlay,
  claudeCodeNews,
  claudeCodeRows,
  claudeCodeSquad,
  usedText,
} from './logic';

let n = 0;
const ev = (
  agentSlug: string | null,
  kind: ClaudeCodeEvent['kind'],
  text: string,
  seq = n++,
): ClaudeCodeEvent => ({
  id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
  sessionId: '00000000-0000-4000-8000-000000000001',
  seq,
  agentSlug,
  kind,
  text,
  at: '2026-12-22T10:00:00.000Z',
});
const KAI = 'tony-stark';
const TEO = 'bruce-wayne';

describe('canale di Claude Code', () => {
  it('una domanda e la sua risposta: ciò che ha usato sta nella risposta, senza ripetizioni', () => {
    const rows = claudeCodeRows([
      ev(TEO, 'stato', 'Sessione aperta'),
      ev(TEO, 'persona', 'Cerca i concorrenti'),
      ev(TEO, 'attivita', 'Sta cercando sul web'),
      ev(TEO, 'attivita', 'Sta leggendo una pagina web'),
      ev(TEO, 'attivita', 'Sta cercando sul web'),
      ev(TEO, 'agente', 'Ne ho trovati tre.'),
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['persona', 'agente']);
    expect(rows[1]).toMatchObject({ asked: null, used: ['ricerche sul web', 'pagine web lette'] });
  });

  it('se intanto si è scritto a un altro, la risposta porta la sua domanda', () => {
    const rows = claudeCodeRows([
      ev(KAI, 'persona', 'Fammi la landing'),
      ev(TEO, 'persona', 'Cerca i concorrenti'),
      ev(KAI, 'agente', 'Fatta.'),
      ev(TEO, 'agente', 'Trovati.'),
      ev(TEO, 'agente', 'Aggiungo una cosa.'),
    ]);
    expect(rows.filter((r) => r.kind === 'agente').map((r) => (r.kind === 'agente' ? r.asked : ''))).toEqual([
      'Fammi la landing',
      'Cerca i concorrenti',
      null,
    ]);
    expect(claudeCodeRows([ev(KAI, 'persona', 'a'), ev(TEO, 'persona', 'b')], TEO)).toHaveLength(1);
  });

  it('gli avvisi che servono restano; ordine e doppioni li decide il numero', () => {
    const wait = ev(KAI, 'stato', 'Aspetta una tua risposta nella sua finestra.', 9000);
    const rows = claudeCodeRows([wait, ev(null, 'stato', '19 agenti pronti.', 8000), wait]);
    expect(rows.map((r) => r.id)).toEqual(['8000', '9000']);
  });

  it('dice cosa sta facendo chi lavora', () => {
    const asked = ev(KAI, 'persona', 'Vai');
    expect(claudeCodeDoing([asked], KAI)).toBe('sta pensando');
    expect(claudeCodeDoing([asked, ev(KAI, 'attivita', 'Sta scrivendo un file')], KAI)).toBe(
      'sta scrivendo un file',
    );
    expect(usedText('Sta usando il connettore Shopify')).toBe('connettore Shopify');
    expect(usedText('Sta usando TodoWrite')).toBe('TodoWrite');
  });

  it('prima chi aspetta la persona, poi chi lavora, poi chi ha parlato', () => {
    const agents = [
      { slug: 'nick-fury', state: 'pronto' as const },
      { slug: 'clark-kent', state: 'pronto' as const },
      { slug: KAI, state: 'al_lavoro' as const },
      { slug: TEO, state: 'aspetta_te' as const },
    ];
    expect(claudeCodeInPlay(agents, [ev('nick-fury', 'persona', 'Ciao')]).map((a) => a.slug)).toEqual([
      TEO,
      KAI,
      'nick-fury',
    ]);
    expect(claudeCodeSquad(agents).map((a) => a.slug)).toEqual([TEO, KAI, 'nick-fury', 'clark-kent']);
    expect(claudeCodeNews(agents)).toMatchObject({ tone: 'aspetta', text: 'Teo ti aspetta in Claude Code' });
    expect(claudeCodeNews(agents.slice(0, 3))?.text).toBe('Kai lavora in Claude Code');
    expect(claudeCodeNews(agents.slice(0, 2))).toBeNull();
  });
});
