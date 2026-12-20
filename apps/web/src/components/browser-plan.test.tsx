import type { Draft } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BrowserPlanSection } from './browser-plan';

const draft = (payload: unknown, status: Draft['status'] = 'pending') => ({ payload, status }) as Draft;
const plan = {
  domain: 'panel.example.com',
  effect: 'pubblica il post di Natale',
  steps: [
    { kind: 'open', url: 'https://panel.example.com/post' },
    { kind: 'fill', target: 'Titolo', value: 'Offerta di Natale' },
    { kind: 'submit', target: 'Pubblica' },
  ],
};

describe('piano del browser in Approvazioni', () => {
  it('mostra sito, passi numerati, effetto finale e le garanzie', () => {
    const html = renderToStaticMarkup(<BrowserPlanSection draft={draft({ browser: plan })} />);
    expect(html).toContain('Cosa farà nel browser');
    expect(html).toContain('panel.example.com');
    expect(html).toContain('Scrive «Offerta di Natale» nel campo «Titolo»');
    expect(html).toContain('pubblica il post di Natale');
    expect(html).toContain('una volta sola');
    expect(html).not.toContain('non si può approvare');
  });
  it('senza piano non rende nulla', () => {
    expect(renderToStaticMarkup(<BrowserPlanSection draft={draft({ testo: 'x' })} />)).toBe('');
  });
  it('con un campo di password avvisa e non mostra il valore', () => {
    const html = renderToStaticMarkup(
      <BrowserPlanSection
        draft={draft({
          browser: { ...plan, steps: [{ kind: 'fill', target: 'Password', value: 'hunter2' }] },
        })}
      />,
    );
    expect(html).toContain('non si può approvare');
    expect(html).not.toContain('hunter2');
  });
});
