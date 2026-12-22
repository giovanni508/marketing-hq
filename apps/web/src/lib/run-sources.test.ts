import { describe, expect, it } from 'vitest';
import { runSources, sourcesOfEvents } from './run-sources';

describe('runSources', () => {
  it('forma tollerante, solo http(s), senza doppioni né segreti', () => {
    const list = runSources({
      sources: [
        { label: 'Listino', url: 'https://www.sito.example/prezzi/?token=segreto#x', tool: 'WebFetch' },
        { label: 'Lo stesso', url: 'http://sito.example/prezzi' },
        { label: 'Scheda cliente', url: null },
        { label: 'scheda cliente' },
        { label: 'Pericolo', url: 'javascript:alert(1)' },
        'Recensioni - https://altro.example/r.',
        { url: 'https://solo.example/pagina', retrievedAt: '2026-12-22T10:00:00Z' },
        { tool: 'x' },
        null,
      ],
    });
    expect(list.map((s) => [s.label, s.url])).toEqual([
      ['Listino', 'https://www.sito.example/prezzi/'],
      ['Scheda cliente', null],
      ['Pericolo', null],
      ['Recensioni - https://altro.example/r.', 'https://altro.example/r'],
      ['solo.example/pagina', 'https://solo.example/pagina'],
    ]);
    expect(list[0]).toMatchObject({ host: 'sito.example', tool: 'WebFetch', retrievedAt: null });
    expect(JSON.stringify(list)).not.toContain('segreto');
  });

  it('run senza fonti o con output illeggibile: elenco vuoto', () => {
    for (const o of [null, undefined, 'x', {}, { sources: 'x' }]) expect(runSources(o)).toEqual([]);
  });
});

describe('sourcesOfEvents', () => {
  const at = '2026-12-22T10:00:00.000Z';
  const ev = (kind: 'tool_use' | 'tool_result' | 'log', message: string, data: unknown) => ({
    kind,
    message,
    data: data as never,
    createdAt: at,
  });

  it('pagine cercate e aperte, pulite; le fallite spariscono; mai l’input grezzo', () => {
    const list = sourcesOfEvents([
      ev('tool_use', 'WebSearch', { query: 'prezzi palestre riservato' }),
      ev('tool_result', 'Links: …', {
        toolUseId: 's1',
        web: [
          { url: 'https://a.example/uno', via: 'search' },
          { url: 'https://b.example/due', via: 'search' },
        ],
      }),
      ev('tool_use', 'WebFetch', { url: 'https://a.example/uno?api_key=abc', prompt: 'segretissimo' }),
      ev('tool_use', 'WebFetch', { url: 'https://c.example/rotta' }),
      ev('tool_result', 'errore', { toolUseId: 'f2', webFailed: ['https://c.example/rotta'] }),
      ev('tool_use', 'mcp__ghl__x', { url: 'https://no.example' }),
      ev('log', 'x', null),
    ]);
    expect(list.map((s) => [s.url, s.opened, s.tool])).toEqual([
      ['https://a.example/uno', true, 'WebFetch'],
      ['https://b.example/due', false, 'WebSearch'],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/api_key|segretissimo|riservato/);
  });

  it('un secondo tentativo fallito non cancella la pagina già letta o trovata', () => {
    const fetch = (url: string) => ev('tool_use', 'WebFetch', { url });
    const failed = (url: string) => ev('tool_result', 'errore', { webFailed: [url] });
    const list = sourcesOfEvents([
      fetch('https://a.example/letta'),
      ev('tool_result', 'ok', { web: [{ url: 'https://a.example/letta', via: 'fetch' }] }),
      fetch('https://a.example/letta'),
      failed('https://a.example/letta'),
      ev('tool_result', 'Links', { web: [{ url: 'https://a.example/trovata', via: 'search' }] }),
      fetch('https://a.example/trovata'),
      failed('https://a.example/trovata'),
    ]);
    expect(list.map((s) => [s.url, s.opened, s.tool])).toEqual([
      ['https://a.example/letta', true, 'WebFetch'],
      ['https://a.example/trovata', false, 'WebSearch'],
    ]);
  });
});
