import { describe, expect, it } from 'vitest';
import { inspectToolResult } from '../src/index.ts';

/**
 * Forme dei risultati dei connettori noti. Le fonti sono `docs/CONNETTORI.md` e la skill `ghl-builder`:
 * GHL (`execute_operation`: `dryRun`, `requiresApproval`, "Needs authentication"), Meta Ads
 * (`meta_ads_write` "con conferma", "Not available yet", errori della Graph API). Un errore con `is_error`
 * assente dentro il testo non deve passare per un successo.
 */
describe('esito dentro il testo dei tool_result', () => {
  const ok = (content: string, isError = false) => inspectToolResult(content, isError).kind;

  it('successi: JSON e testo senza segnali di errore, anche se il contenuto citato contiene la parola errore', () => {
    expect(ok('{"ok":true,"id":"ghl_1"}')).toBe('ok');
    expect(ok('{"success":true,"data":{"replyId":"r1"}}')).toBe('ok');
    expect(ok('{"id":"123_456","post_id":"123_456"}')).toBe('ok');
    expect(ok('Post pubblicato: https://facebook.com/123/posts/456')).toBe('ok');
    expect(ok('{"id":"p1","message":"Nessun errore: grazie del feedback","errors":[]}')).toBe('ok');
    expect(ok('')).toBe('ok');
  });

  it('GHL: errore in JSON senza is_error', () => {
    expect(inspectToolResult('{"success":false,"message":"Invalid locationId"}', false)).toMatchObject({
      kind: 'error',
      definite: true,
    });
    expect(ok('{"statusCode":401,"message":"Unauthorized"}')).toBe('error');
    expect(ok('{"error":"Forbidden","statusCode":403}')).toBe('error');
    expect(ok('{"errors":[{"message":"bad request"}]}')).toBe('error');
    expect(ok('{"status":"error","message":"x"}')).toBe('error');
    expect(ok('{"result":{"success":false,"error":"scope mancante"}}')).toBe('error');
    expect(ok('{"content":[{"type":"text","text":"{\\"ok\\":false}"}]}')).toBe('error');
  });

  it('GHL: connettore non autenticato, 5xx e timeout sono errori; i 5xx e i timeout sono ambigui', () => {
    expect(inspectToolResult('Needs authentication', false)).toMatchObject({ kind: 'error', definite: true });
    expect(inspectToolResult('{"statusCode":502,"message":"Bad Gateway"}', false)).toMatchObject({
      kind: 'error',
      definite: false,
    });
    expect(inspectToolResult('Request timed out after 30000ms', false)).toMatchObject({
      kind: 'error',
      definite: false,
    });
    expect(inspectToolResult('{"statusCode":429,"message":"Too Many Requests"}', false)).toMatchObject({
      kind: 'error',
      definite: false,
    });
  });

  it('GHL: anteprima (dryRun) e approvazione richiesta non sono esecuzioni', () => {
    expect(inspectToolResult('{"dryRun":true,"wouldExecute":{"method":"POST"}}', false).kind).toBe(
      'not_executed',
    );
    expect(inspectToolResult('{"requiresApproval":true,"message":"in attesa"}', false).kind).toBe(
      'not_executed',
    );
    expect(inspectToolResult('{"status":"pending_approval"}', false).kind).toBe('not_executed');
  });

  it('Meta: errore della Graph API, funzione non disponibile e conferma in attesa', () => {
    expect(
      inspectToolResult(
        '{"error":{"message":"(#200) Requires pages_manage_posts permission","type":"OAuthException","code":200}}',
        false,
      ),
    ).toMatchObject({ kind: 'error', definite: true });
    expect(
      inspectToolResult('{"error":{"message":"Service temporarily unavailable","code":2}}', false),
    ).toMatchObject({ kind: 'error', definite: false });
    expect(inspectToolResult('Error: (#100) Invalid parameter', false)).toMatchObject({
      kind: 'error',
      definite: true,
    });
    expect(inspectToolResult('Not available yet: comments, reply, hide', false).kind).toBe('error');
    expect(inspectToolResult('Conferma richiesta: rispondi "sì" per procedere', false).kind).toBe(
      'not_executed',
    );
    expect(inspectToolResult('{"requires_confirmation":true,"preview":{"message":"x"}}', false).kind).toBe(
      'not_executed',
    );
    expect(inspectToolResult('{"status":"awaiting_confirmation"}', false).kind).toBe('not_executed');
  });

  it('is_error del client resta un errore: definito solo se il testo lo dice', () => {
    expect(inspectToolResult('qualcosa è andato storto', true)).toMatchObject({
      kind: 'error',
      definite: false,
    });
    expect(inspectToolResult('(#100) Invalid parameter', true)).toMatchObject({
      kind: 'error',
      definite: true,
    });
    expect(inspectToolResult('{"ok":true}', true).kind).toBe('error');
  });
});
