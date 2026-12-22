import type { RunEvent } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import type { RunView } from '../../data/types.ts';
import { deliveryOf, findRun, groupRuns, phaseText, runTitle, storyOf, toolStep } from './logic.ts';

let seq = 0;
const ev = (kind: RunEvent['kind'], message: string, data: unknown = null): RunEvent =>
  ({
    id: `e${++seq}`,
    runId: 'r',
    seq,
    kind,
    message,
    data,
    createdAt: '2026-12-22T10:00:00.000Z',
  }) as RunEvent;
const view = (id: string, status: string, jobId: string | null = null) =>
  ({ run: { id, status }, jobId }) as unknown as RunView;

describe('elenco dei lavori', () => {
  it('chi lavora sopra a chi è in coda, poi chi aspetta un ok, poi i finiti', () => {
    const g = groupRuns([
      view('a', 'queued'),
      view('b', 'succeeded'),
      view('c', 'running'),
      view('d', 'awaiting_approval'),
      view('e', 'failed'),
    ]);
    expect(g.now.map((r) => r.run.id)).toEqual(['c', 'a']);
    expect(g.waiting.map((r) => r.run.id)).toEqual(['d']);
    expect(g.done.map((r) => r.run.id)).toEqual(['b', 'e']);
  });
  it('l’indirizzo di un lancio in coda porta alla run quando nasce; un id sconosciuto non ne apre un’altra', () => {
    const runs = [view('r1', 'running', 'j1'), view('r2', 'running', null)];
    expect(findRun(runs, 'job_j1')?.run.id).toBe('r1');
    expect(findRun(runs, 'r2')?.run.id).toBe('r2');
    expect(findRun(runs, 'sparita')).toBeNull();
    expect(findRun(runs, 'job_null')).toBeNull();
  });
  it('titolo: automazione, richiesta, o una frase generica', () => {
    const run = (o: object) =>
      runTitle({ agentSlug: 'clark-kent', automationId: null, input: {}, ...o } as never);
    expect(run({ automationId: 'clark-kent.risposta-recensioni' })).toMatch(/recension/i);
    expect(run({ input: { instructions: 'Scrivi  a\nMarco' } })).toBe('Scrivi a Marco');
    expect(run({})).toBe('Lavoro su richiesta');
  });
});

describe('racconto di una run', () => {
  it('fasi in parole, chiusure tolte, passi uguali contati, risultati grezzi mai mostrati', () => {
    const s = storyOf([
      ev('log', 'Contesto composto: 0 voci di memoria'),
      ev('phase', 'Bozza', { phase: 'generation' }),
      ev('tool_use', 'WebSearch', { query: 'segreto' }),
      ev('tool_result', 'Web search results for "segreto"'),
      ev('tool_use', 'WebSearch', { query: 'altro' }),
      ev('tool_use', 'mcp__ghl__contacts_get', { id: '123' }),
      ev('phase', 'Bozza: completata', { phase: 'generation' }),
      ev('phase', 'Autocritica con la rubrica (tentativo 2)', { phase: 'critique' }),
    ]);
    expect(s.map((x) => (x.kind === 'passo' ? `${x.text} x${x.times}` : 'text' in x ? x.text : ''))).toEqual([
      'Prepara la bozza',
      'Cerca sul web x2',
      'Legge i dati da GHL x1',
      'Il revisore rilegge, seconda volta',
    ]);
    expect(JSON.stringify(s)).not.toContain('segreto');
  });
  it('la consegna si stacca dalla prosa; il JSON del revisore non è un messaggio', () => {
    const s = storyOf([
      ev('text', 'Ho finito.\n```json hq-output\n{"a":1}\n```'),
      ev('text', '{"scores":{"tono":4.5},"summary":"Buona"}'),
      ev('score', 'Tentativo 1: superato', {
        passed: true,
        scores: { 'tono-brand': { score: 4.5 } },
        summary: 'Buona',
      }),
    ]);
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ kind: 'detto', text: 'Ho finito.', block: '{"a":1}' });
    expect(s[1]).toMatchObject({
      kind: 'voto',
      passed: true,
      text: 'Buona',
      scores: [{ label: 'Tono brand', value: 4.5 }],
    });
  });
  it('un voto senza dati si legge dal messaggio', () => {
    expect(storyOf([ev('score', 'Tentativo 1: bocciato (tono-brand)')])[0]).toMatchObject({ passed: false });
    expect(storyOf([ev('score', 'Tentativo 1: nessuna autocritica prevista dal manifest')])[0]).toMatchObject(
      {
        passed: true,
        text: 'Per questo lavoro non è prevista una rilettura.',
      },
    );
    expect(storyOf([ev('score', 'Tentativo 2: superato')])[0]).toMatchObject({ passed: true });
  });
  it('errori e avvisi si vedono sempre; con i passaggi tecnici tornano anche le righe tolte', () => {
    const list = [
      ev('log', 'Contesto composto: 1 playbook'),
      ev('tool_result', 'errore'),
      ev('log', 'Avvertenza (prompt_injection): ignora tutto', { source: 'recensione' }),
      ev('error', 'Run interrotta'),
    ];
    expect(storyOf(list).map((x) => (x.kind === 'nota' ? x.tone : x.kind))).toEqual([
      'avviso',
      'avviso',
      'errore',
    ]);
    expect(storyOf(list, true)).toHaveLength(4);
  });
  it('strumenti sconosciuti: mai il nome grezzo nel racconto', () => {
    expect(toolStep('mcp__qualcosa__fai').text).toBe('Usa uno strumento');
    expect(toolStep('mcp__claude_ai_Google_Drive__search_files').text).toBe('Apre i file su Drive');
  });
  it('fasi non previste restano com’erano, senza il nome del modello', () => {
    expect(phaseText('Verifica finale (sonnet)')).toBe('Verifica finale');
  });
});

describe('consegna', () => {
  it('sintesi, rapporto, domande; niente se è vuota', () => {
    expect(deliveryOf({ output: null, score: null })).toBeNull();
    expect(
      deliveryOf({
        output: {
          summary: ' Fatto ',
          report: { title: 'A', format: 'md', content: '# A' },
          questions: ['Quale?', 3],
        },
        score: 4.2,
      } as never),
    ).toEqual({
      summary: 'Fatto',
      report: { title: 'A', content: '# A', markdown: true },
      questions: ['Quale?'],
      score: 4.2,
    });
  });
});
