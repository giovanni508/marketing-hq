import type { MediaItemResult } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftView } from '@/data/types';
import { ExecutionPanel } from './execution';

/** Il riquadro «a che punto è» di una bozza approvata (decisione 560): i pulsanti compaiono solo a chi può usarli. */
const view = (over: Partial<Omit<DraftView, 'draft'>>, draft: Record<string, unknown> = {}) =>
  ({
    executionMode: 'generate',
    execution: null,
    canRetry: false,
    canMarkDone: false,
    canConfirmOutcome: false,
    messageCost: null,
    ...over,
    draft: {
      id: 'd',
      status: 'failed',
      actionId: 'creativita-statiche',
      level: 'spend',
      payload: {},
      executionResult: null,
      executedAt: null,
      ...draft,
    },
  }) as unknown as DraftView;
const html = (v: DraftView, over: { busy?: 'retry'; error?: string } = {}) =>
  renderToStaticMarkup(
    <ExecutionPanel v={v} busy={over.busy ?? null} error={over.error ?? null} onAct={() => {}} />,
  );
const buttons = (h: string) =>
  [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => (m[1] ?? '').replace(/<[^>]+>/g, '').trim());

const file = (id: string, url = `https://drive.google.com/file/d/${id}/view`) => ({
  id,
  nome: `${id}.png`,
  url,
  percorso: `03_Marketing/Ads Meta/${id}.png`,
});
const result = (
  id: string,
  stato: MediaItemResult['stato'],
  motivo: string | null = null,
  url?: string,
): MediaItemResult => ({
  id,
  etichetta: id,
  stato,
  richiesta: null,
  file: stato === 'salvata' ? file(id, url) : null,
  pagata: stato === 'salvata',
  motivo,
});

describe('a che punto è una bozza approvata', () => {
  it('in coda e al lavoro: si legge, non si preme niente', () => {
    for (const state of ['queued', 'running'] as const) {
      const h = html(view({ execution: { state, note: null } }, { status: 'approved' }));
      expect(h).toContain('A che punto è');
      expect(buttons(h)).toEqual([]);
    }
  });

  it('non riuscita: dice cosa è pronto e cosa no, con «Riprova» e «L’ho fatta a mano»', () => {
    const v = view(
      { execution: { state: 'failed', note: 'Credito finito su MuAPI.' }, canRetry: true, canMarkDone: true },
      {
        executionResult: { generazioni: [result('V1', 'salvata'), result('V2', 'non-riuscita', 'credito')] },
      },
    );
    const h = html(v);
    expect(h).toContain('Credito finito su MuAPI.');
    expect(h).toContain('pronta, su Drive');
    expect(h).toContain('non riuscita: credito');
    expect(buttons(h)).toEqual(['Riprova', 'L’ho fatta a mano']);
  });

  it('esito incerto: solo il Capo ha le due risposte, e niente «Riprova»', () => {
    const execution = { state: 'unverified', note: null } as const;
    expect(buttons(html(view({ execution, canConfirmOutcome: true })))).toHaveLength(2);
    expect(buttons(html(view({ execution })))).toEqual([]);
  });

  it('mentre salva i pulsanti si fermano, e un errore si legge', () => {
    const v = view({ execution: { state: 'failed', note: null }, canRetry: true, canMarkDone: true });
    const h = html(v, { busy: 'retry', error: 'Il server non risponde.' });
    expect(buttons(h)[0]).toContain('Riprovo…');
    expect(h.match(/<button[^>]*disabled/g)).toHaveLength(2);
    expect(h).toContain('role="alert"');
  });

  it('fatta: i file si aprono da qui, e un indirizzo strano non diventa un collegamento', () => {
    const generazioni = [result('V1', 'salvata'), result('V2', 'salvata', null, 'javascript:alert(1)')];
    const h = html(view({}, { status: 'executed', executionResult: { generazioni } }));
    expect(h).toContain('href="https://drive.google.com/file/d/V1/view"');
    expect(h).toContain('Guarda i file prima');
    expect(h).not.toContain('javascript:');
    expect(html(view({ executionMode: 'mcp' }, { status: 'executed' }))).not.toContain('Guarda i file');
  });

  it('niente riquadro per ciò che si fa a mano o non parte', () => {
    expect(html(view({ executionMode: 'manual', canMarkDone: true }, { status: 'approved' }))).toBe('');
    expect(html(view({ executionMode: 'none' }, { status: 'approved' }))).toBe('');
  });
});
