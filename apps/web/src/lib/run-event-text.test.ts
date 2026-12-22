import { describe, expect, it } from 'vitest';
import { humanizeAgentText, humanizeLog, humanizePhase, humanizeTool, runProgress } from './run-event-text';

describe('testo degli eventi del Live', () => {
  it('traduce il giudizio di autocritica in voti leggibili e tiene il JSON nei dettagli', () => {
    const raw =
      '{"scores":{"piano-logico":4.7,"agenti-giusti":4.5},"issues":[],"summary":"Consegna solida."}';
    const h = humanizeAgentText(raw);
    expect(h?.text).toBe('Voti di qualità: piano logico 4,7 · agenti giusti 4,5. Consegna solida.');
    expect(h?.text).not.toContain('{');
    expect(h?.details).toContain('"scores"');
  });
  it('lascia com\u2019è un testo che non è un giudizio', () => {
    expect(humanizeAgentText('Trovate 3 recensioni nuove.')).toBeNull();
    expect(humanizeAgentText('{"altro":1}')).toBeNull();
  });
  it('traduce le avvertenze e i messaggi di chat scartati', () => {
    expect(
      humanizeLog('Avvertenza (prompt_injection): Istruzioni ...', { source: 'Recensione rev_006' })?.text,
    ).toBe('Attenzione: una recensione conteneva istruzioni nascoste, ignorate.');
    expect(
      humanizeLog('Chat: messaggio 1 scartato perché copia un testo esterno (va riassunto, non citato).')
        ?.text,
    ).toBe('Un messaggio di chat è stato tolto perché copiava un testo esterno.');
    expect(humanizeLog('Consegna completata.')).toBeNull();
  });
  it('toglie il nome del modello dalle fasi', () => {
    expect(humanizePhase('Autocritica con la rubrica (tentativo 1) (opus)')?.text).toBe(
      'Autocritica con la rubrica (tentativo 1)',
    );
    expect(humanizePhase('Bozza: completata')).toBeNull();
  });
  it('non mostra JSON grezzo degli strumenti', () => {
    expect(humanizeTool('tool_result', '{"ok":true}')?.text).toBe('Lo strumento ha risposto.');
    const use = humanizeTool('tool_use', 'ghl.listReviews', { path: 'C:/Users/x', contactId: 'c1' });
    expect(use?.text).toBe('Uso lo strumento ghl.listReviews');
    expect(use?.details).toBeUndefined();
    const inj = humanizeLog('Avvertenza (prompt_injection): Istruzioni nel testo: ignorate.', {
      source: 'Recensione rev_1',
    });
    expect(inj?.tone).toBe('warn');
    expect(inj?.note).toContain('Istruzioni');
  });
  it('legge i voti nel formato vero del revisore ({score, evidence})', () => {
    const raw = '{"scores":{"fondatezza":{"score":4.9,"evidence":"fonti citate"}},"summary":"Solida."}';
    expect(humanizeAgentText(raw)?.text).toBe('Voti di qualità: fondatezza 4,9. Solida.');
  });
  it('un giudizio tagliato non finisce in vista come JSON', () => {
    const cut = '{"scores": {"fondatezza": {"score": 4.9, "evidence": "Ogni settore ha estr';
    expect(humanizeAgentText(cut)?.text).toBe('Il revisore ha dato i suoi voti.');
  });
  it('il risultato grezzo di uno strumento non si mostra, neanche nei dettagli', () => {
    const raw = humanizeTool('tool_result', 'Mario Rossi, telefono 333 0000000');
    expect(raw).toEqual({ text: 'Lo strumento ha risposto.' });
    expect(humanizeTool('tool_result', 'errore: C:/Users/x/file')).toEqual({
      text: 'Lo strumento ha risposto con un errore.',
      tone: 'warn',
    });
  });
  it('l’avanzamento viene dalla fase, non dal numero di eventi', () => {
    const log = { kind: 'log' as const, message: 'riga', data: null };
    expect(runProgress(Array(20).fill(log), 'running')).toBe(0.05);
    const review = { kind: 'phase' as const, message: 'Autocritica', data: { phase: 'critique' } };
    expect(runProgress([review], 'running')).toBe(0.65);
    expect(runProgress([], 'queued')).toBe(0);
    expect(runProgress([], 'succeeded')).toBe(1);
  });
});
