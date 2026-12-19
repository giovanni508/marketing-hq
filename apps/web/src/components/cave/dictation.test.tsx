import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DictationAvailability } from '@/data/types';
import type { DictationUi } from '@/lib/dictation';
import { DictationStatus, MicButton } from './dictation';

const READY: DictationAvailability = { state: 'ready', reason: null, maxSeconds: 120 };
const SIM: DictationAvailability = {
  state: 'simulated',
  reason: 'Simulazione: testo d’esempio.',
  maxSeconds: 120,
};
const OFF: DictationAvailability = {
  state: 'off',
  reason: 'Per dettare serve whisper.cpp sul computer: vedi la guida',
  maxSeconds: 120,
};
const d = (ui: DictationUi) => ({ ui, down: vi.fn(), up: vi.fn(), toggle: vi.fn() });
const mic = (a: DictationAvailability | null, ui: DictationUi = { phase: 'idle' }) =>
  renderToStaticMarkup(<MicButton availability={a} dictation={d(ui)} />);
const status = (ui: DictationUi, extra: Partial<Parameters<typeof DictationStatus>[0]> = {}) =>
  renderToStaticMarkup(
    <DictationStatus
      ui={ui}
      availability={READY}
      showReason={false}
      note={null}
      ready={false}
      onCancel={() => {}}
      {...extra}
    />,
  );

describe('pulsante del microfono', () => {
  it('è da 44 px (h-11 w-11), un vero button con etichetta accessibile', () => {
    const html = mic(READY);
    expect(html).toContain('<button');
    expect(html).toContain('h-11 w-11');
    expect(html).toContain('aria-label="Detta l’ordine: tieni premuto o tocca per registrare"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('aria-disabled');
  });

  it('registrando diventa "Ferma", premuto, e il lampeggio si spegne con prefers-reduced-motion', () => {
    const html = mic(READY, { phase: 'recording', seconds: 3 });
    expect(html).toContain('aria-label="Ferma la registrazione"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('motion-reduce:animate-none');
  });

  it('simulato: lo dice nell’etichetta', () => {
    expect(mic(SIM)).toContain('Dettatura simulata');
  });

  it('spento (whisper assente, Viewer, in attesa): aria-disabled con il motivo, sempre toccabile per leggerlo', () => {
    const html = mic(OFF);
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('Per dettare serve whisper.cpp sul computer: vedi la guida');
    expect(html).not.toContain(' disabled');
    expect(mic(null)).toContain('aria-disabled="true"');
  });

  it('mentre trascrive non si può premere di nuovo', () => {
    expect(mic(READY, { phase: 'transcribing' })).toContain('aria-disabled="true"');
  });
});

describe('stato sotto la casella', () => {
  it('registrazione: tempo che scorre su 2:00, come fermare, Annulla', () => {
    const html = status({ phase: 'recording', seconds: 75.4 });
    expect(html).toContain('1:15 / 2:00');
    expect(html).toContain('Tocca il microfono per fermare');
    expect(html).toContain('Annulla');
    expect(html).toContain('motion-reduce:animate-none');
  });

  it('la regione aria-live dice "Sto registrando…" e "Sto trascrivendo…" (non ogni secondo)', () => {
    const rec = status({ phase: 'recording', seconds: 4 });
    expect(rec).toContain('role="status"');
    expect(rec).toContain('aria-live="polite"');
    expect(rec).toContain('Sto registrando…');
    expect(rec.match(/aria-live/g)).toHaveLength(1);
    // il tempo è nascosto agli screen reader: non si annuncia a ogni tick
    expect(rec).toMatch(/aria-hidden="true">1?0?:0?4 \/ 2:00|aria-hidden="true">0:04 \/ 2:00/);
    const tr = status({ phase: 'transcribing' });
    expect(tr).toContain('Sto trascrivendo…');
    expect(tr).toContain('Annulla');
  });

  it('testo pronto: avviso di rileggere prima di inviare', () => {
    expect(status({ phase: 'idle' }, { ready: true })).toContain('rileggilo e correggilo prima di inviarlo');
    expect(status({ phase: 'idle' })).not.toContain('rileggilo');
  });

  it('errore: role=alert con il messaggio e "Chiudi"', () => {
    const html = status({ phase: 'error', message: 'Il microfono è bloccato.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Il microfono è bloccato.');
    expect(html).toContain('Chiudi');
  });

  it('simulazione e pulsante spento: la nota e il motivo si leggono', () => {
    expect(status({ phase: 'idle' }, { note: 'Simulazione: l’audio non è stato ascoltato' })).toContain(
      'Simulazione',
    );
    expect(status({ phase: 'idle' }, { availability: OFF, showReason: true })).toContain('vedi la guida');
    expect(status({ phase: 'idle' }, { availability: OFF, showReason: false })).not.toContain(
      'vedi la guida',
    );
  });

  it('(minore) i pulsanti Annulla e Chiudi sono da 44 px a ogni larghezza, anche da md in su', () => {
    for (const ui of [
      { phase: 'transcribing' },
      { phase: 'recording', seconds: 1 },
      { phase: 'error', message: 'x' },
    ] as const) {
      const html = status(ui);
      expect(html).toContain('h-11 min-w-11');
      expect(html).not.toMatch(/md:h-8|h-8\b/);
    }
  });
});
