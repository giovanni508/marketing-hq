import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Toggle } from './controls.tsx';

/** Aspetto dell'interruttore (decisione 441). */
describe('Toggle', () => {
  it('a riposo: nessun anello, nessun «sta lavorando»', () => {
    const html = renderToStaticMarkup(<Toggle label="Nilo" checked />);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).not.toContain('aria-busy');
    expect(html).not.toContain('animate-spin');
  });

  it('mentre salva (busy): anello sul pallino, resta vivo (non disabilitato, non sbiadito)', () => {
    const html = renderToStaticMarkup(<Toggle label="Nilo" checked={false} busy />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-saving=""');
    expect(html).toContain('motion-safe:animate-spin');
    expect(html).not.toContain('disabled=""');
  });

  it('spento davvero (senza permesso): disabilitato e sbiadito', () => {
    const html = renderToStaticMarkup(<Toggle label="Nilo" checked={false} disabled />);
    expect(html).toContain('disabled=""');
    expect(html).toContain('disabled:opacity-50');
  });

  it('il colore dell’agente arriva alla pista', () => {
    const html = renderToStaticMarkup(<Toggle label="Nilo" checked color="#86bbea" />);
    expect(html).toContain('--tg:#86bbea');
  });
});
