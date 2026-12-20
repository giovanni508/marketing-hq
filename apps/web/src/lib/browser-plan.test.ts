import { describe, expect, it } from 'vitest';
import { browserPlanView } from './browser-plan';
import { humanizeLog, humanizeTool } from './run-event-text';

const plan = {
  domain: 'panel.example.com',
  effect: 'pubblica il post di Natale',
  steps: [
    { kind: 'open', url: 'https://panel.example.com/post?token=segreto#x' },
    { kind: 'fill', target: 'Titolo', value: 'Offerta di Natale', expect: { textIncludes: 'Nuovo post' } },
    { kind: 'submit', target: 'Pubblica', expect: { urlPrefix: 'https://panel.example.com/post' } },
  ],
};

describe('piano del browser nella bozza (F10)', () => {
  it('senza payload.browser non c\u2019è nulla da mostrare', () => {
    expect(browserPlanView({ testo: 'ciao' })).toBeNull();
    expect(browserPlanView(null)).toBeNull();
  });

  it('passi, valori, controlli ed effetto finale in frasi; indirizzi senza query', () => {
    const v = browserPlanView({ browser: plan });
    expect(v?.issues).toEqual([]);
    expect(v?.domain).toBe('panel.example.com');
    expect(v?.effect).toBe('pubblica il post di Natale');
    expect(v?.steps.map((s) => s.text)).toEqual([
      'Apre https://panel.example.com/post',
      'Scrive «Offerta di Natale» nel campo «Titolo»',
      'Preme «Pubblica» per inviare',
    ]);
    expect(v?.steps[1]?.check).toBe('Prima controlla che la pagina mostra «Nuovo post»');
    expect(v?.steps[0]?.effect).toBe(false);
    expect(v?.steps[2]?.effect).toBe(true);
    expect(JSON.stringify(v)).not.toContain('segreto');
  });

  it('un campo di password non mostra nessun valore e il piano non è approvabile', () => {
    const v = browserPlanView({
      browser: { ...plan, steps: [{ kind: 'fill', target: 'Password', value: 'hunter2' }] },
    });
    expect(JSON.stringify(v)).not.toContain('hunter2');
    expect(v?.steps[0]?.sensitive).toBe(true);
    expect(v?.issues.length).toBeGreaterThan(0);
  });

  it('un piano non leggibile non si approva', () => {
    expect(browserPlanView({ browser: { domain: 'x' } })?.issues).toHaveLength(1);
  });
});

describe('passi del browser nel Live (decisione 264)', () => {
  const t = (action: string, extra: Record<string, string> = {}) =>
    humanizeTool('tool_use', 'mcp__hq-browser__browser_x', { browser: { action, kind: 'x', ...extra } })
      ?.text;

  it('frasi semplici, senza query né valori', () => {
    expect(t('navigate', { url: 'https://business.facebook.com/adsmanager?token=abc' })).toBe(
      'Apro business.facebook.com/adsmanager',
    );
    expect(t('snapshot')).toBe('Leggo la pagina');
    expect(t('click', { element: 'Statistiche' })).toBe('Clicco «Statistiche»');
    expect(t('type', { element: 'Titolo' })).toBe('Compilo «Titolo» con il valore approvato');
    expect(t('evaluate')).toBe('Uso il browser');
  });

  it('non mostra l\u2019input grezzo né il contenuto delle pagine', () => {
    const h = humanizeTool('tool_use', 'mcp__hq-browser__browser_type', {
      browser: { action: 'type', element: 'Titolo' },
      text: 'valore segreto',
    });
    expect(JSON.stringify(h)).not.toContain('segreto');
    expect(humanizeTool('tool_result', 'Pagina letta')?.text).toBe('La pagina ha risposto.');
    expect(humanizeTool('tool_result', 'errore del browser')?.tone).toBe('warn');
  });

  it('screenshot: collegamento solo https', () => {
    const ok = humanizeLog('Screenshot del browser salvato', {
      browserShot: { name: 'page-1.png', url: 'https://drive.google.com/file/d/1/view' },
    });
    expect(ok?.link).toEqual({ href: 'https://drive.google.com/file/d/1/view', label: 'page-1.png' });
    expect(
      humanizeLog('x', { browserShot: { name: 'a', url: 'javascript:alert(1)' } })?.link,
    ).toBeUndefined();
  });

  it('la guardia che nega un passo del browser è un\u2019avvertenza leggibile', () => {
    const h = humanizeLog(
      'Guardia: negato mcp__hq-browser__browser_type: in una run che prepara bozze non si scrive nelle pagine',
    );
    expect(h?.tone).toBe('warn');
    expect(h?.text).toContain('type');
  });
});
