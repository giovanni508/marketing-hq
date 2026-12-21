import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClaudeLoginView } from '@/data/types';
import { AuthorizeConnector, ClaudeLoginProgress } from './account-claude';

const NOW = Date.parse('2026-12-21T10:00:00.000Z');
const LOGIN_URL = 'https://claude.ai/oauth/authorize?code=true&client_id=prova&state=st1';
const AUTH_URL =
  'https://claude.ai/api/organizations/org-12345678/mcp/start-auth/mcpsrv_abc123XYZ?product_surface=cli';

const v = (over: Partial<ClaudeLoginView> = {}): ClaudeLoginView => ({
  id: '11111111-2222-4333-8444-555555555555',
  phase: 'attesa_browser',
  loginUrl: LOGIN_URL,
  needsCode: false,
  codePending: false,
  message: null,
  createdAt: new Date(NOW - 30_000).toISOString(),
  expiresAt: new Date(NOW + 9 * 60_000).toISOString(),
  finishedAt: null,
  ...over,
});
const progress = (over: Partial<ClaudeLoginView> = {}) =>
  renderToStaticMarkup(
    <ClaudeLoginProgress
      view={v(over)}
      nowMs={NOW}
      busy={false}
      onSubmitCode={() => {}}
      onCancel={() => {}}
    />,
  );

describe('cambio account Claude: avanzamento', () => {
  it('in attesa della persona: link di accesso, avvisi, Annulla, senza campo del codice', () => {
    const html = progress();
    expect(html).toContain('Si è aperta la pagina di claude.ai sul PC');
    expect(html).toContain(`href="${LOGIN_URL.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('Apri la pagina di accesso');
    expect(html).toContain('stesso account');
    expect(html).toContain('Annulla');
    expect(html).not.toContain('codice-claude');
  });

  it('un indirizzo che non è di claude.ai non diventa un link', () => {
    const html = progress({ loginUrl: 'https://evil.example/oauth/authorize?x=1' });
    expect(html).not.toContain('evil.example');
    expect(html).not.toContain('Apri la pagina di accesso');
  });

  it('serve il codice: il campo e «Invia il codice»; codice già inviato: pulsante spento', () => {
    const html = progress({ phase: 'attesa_codice', needsCode: true });
    expect(html).toContain('id="codice-claude"');
    expect(html).toContain('Invia il codice');
    const sent = progress({ phase: 'attesa_codice', needsCode: true, codePending: true });
    expect(sent).toContain('il computer lo sta usando');
    expect(sent).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it('fatto, annullato, errore: niente Annulla, il messaggio giusto', () => {
    const done = progress({
      phase: 'fatto',
      message: 'Ora gli agenti usano ada@studio.example · Max.',
      finishedAt: new Date(NOW).toISOString(),
    });
    expect(done).toContain('Ora gli agenti usano ada@studio.example');
    expect(done).not.toContain('Annulla');
    const cancelled = progress({ phase: 'annullato', finishedAt: new Date(NOW).toISOString() });
    expect(cancelled).toContain('resta con l\u2019account di prima');
    const err = progress({
      phase: 'errore',
      message: 'Sono passati 10 minuti',
      finishedAt: new Date(NOW).toISOString(),
    });
    expect(err).toContain('Sono passati 10 minuti');
  });

  it('in coda da tanto: dice che il computer è probabilmente spento', () => {
    const html = progress({
      phase: 'in_coda',
      loginUrl: null,
      createdAt: new Date(NOW - 60_000).toISOString(),
    });
    expect(html).toContain('probabilmente è spento');
  });
});

describe('«Autorizza» sui connettori', () => {
  const render = (links: { serverName: string; connectorId: string | null; url: string | null }[]) =>
    renderToStaticMarkup(
      <AuthorizeConnector
        name="Gmail"
        serverName="claude.ai Gmail"
        connectorId="gmail"
        email="ada@studio.example"
        links={links}
        onRecheck={() => {}}
      />,
    );
  it('con l\u2019indirizzo del computer: un link a claude.ai in una nuova scheda', () => {
    const html = render([{ serverName: 'claude.ai Gmail', connectorId: 'gmail', url: AUTH_URL }]);
    expect(html).toContain(`href="${AUTH_URL}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('Autorizza Gmail');
  });
  it('senza indirizzo (o con uno strano): pulsante che apre le istruzioni, nessun link inventato', () => {
    for (const links of [
      [],
      [{ serverName: 'claude.ai Gmail', connectorId: 'gmail', url: 'https://evil.example/x' }],
    ]) {
      const html = render(links);
      expect(html).toContain('Autorizza Gmail');
      expect(html).not.toContain('evil.example');
      expect(html).not.toContain('start-auth');
    }
  });
});
