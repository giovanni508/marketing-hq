import { describe, expect, it } from 'vitest';
import {
  assessWrite,
  connectorIsIdempotent,
  type GuardLogEntry,
  type ToolResultVerdict,
} from '../src/index.ts';

const allow: GuardLogEntry = {
  at: 't',
  event: 'pre_tool_use',
  toolUseId: 'w1',
  tool: 'mcp__x__write',
  decision: 'allow',
  kind: 'write',
};
const post = (matches = true): GuardLogEntry => ({
  at: 't',
  event: 'post_tool_use',
  toolUseId: 'w1',
  kind: 'write',
  matches,
  ...(matches ? {} : { reason: 'input eseguito diverso da quello autorizzato: "text" diverso' }),
});
const v = (x: ToolResultVerdict) => new Map<string, ToolResultVerdict>([['w1', x]]);
const OK: ToolResultVerdict = { kind: 'ok' };

describe('esito della chiamata di scrittura', () => {
  it('provata: autorizzata, riuscita e input eseguito identico', () => {
    expect(assessWrite({ log: [allow, post()], verdicts: v(OK), idempotent: false })).toMatchObject({
      proven: true,
      unverified: false,
      toolUseId: 'w1',
    });
  });

  it('nessuna autorizzazione della guardia: nessuna scrittura, ritentabile', () => {
    expect(assessWrite({ log: [], verdicts: v(OK), idempotent: false })).toMatchObject({
      proven: false,
      authorized: false,
      unverified: false,
    });
  });

  it('senza idempotenza (Meta): nessun risultato, errore ambiguo o input non verificabile = da verificare', () => {
    const none = assessWrite({ log: [allow], verdicts: new Map(), idempotent: false });
    expect(none).toMatchObject({ proven: false, authorized: true, unverified: true });
    expect(none.note).toMatch(/nessun risultato/);
    const timeout = assessWrite({
      log: [allow],
      verdicts: v({ kind: 'error', definite: false, reason: 'timeout' }),
      idempotent: false,
    });
    expect(timeout.unverified).toBe(true);
    const nopost = assessWrite({ log: [allow], verdicts: v(OK), idempotent: false });
    expect(nopost).toMatchObject({ proven: false, unverified: true });
    expect(nopost.note).toMatch(/PostToolUse/);
  });

  it('con idempotenza (GHL) gli stessi casi restano ritentabili con la stessa chiave', () => {
    expect(assessWrite({ log: [allow], verdicts: new Map(), idempotent: true })).toMatchObject({
      proven: false,
      unverified: false,
    });
    expect(
      assessWrite({
        log: [allow],
        verdicts: v({ kind: 'error', definite: false, reason: '502' }),
        idempotent: true,
      }).unverified,
    ).toBe(false);
  });

  it('rifiuto certo del servizio o anteprima: non è avvenuta, ritentabile anche senza idempotenza', () => {
    for (const verdict of [
      { kind: 'error', definite: true, reason: 'Needs authentication' },
      { kind: 'not_executed', reason: 'dryRun' },
    ] as ToolResultVerdict[]) {
      const a = assessWrite({ log: [allow], verdicts: v(verdict), idempotent: false });
      expect(a).toMatchObject({ proven: false, authorized: true, unverified: false });
      expect(a.note).toBeTruthy();
    }
  });

  it("input eseguito diverso da quello autorizzato (un altro hook l'ha modificato): sempre da verificare", () => {
    const a = assessWrite({ log: [allow, post(false)], verdicts: v(OK), idempotent: true });
    expect(a).toMatchObject({ proven: false, unverified: true });
    expect(a.note).toMatch(/diverso/);
  });

  it('solo GHL è idempotente; un connettore ignoto o assente no', () => {
    expect(connectorIsIdempotent('ghl')).toBe(true);
    expect(connectorIsIdempotent('meta-ads')).toBe(false);
    expect(connectorIsIdempotent(undefined)).toBe(false);
  });
});

describe('chiamate che preparano e basta (i file prima del post, decisione 562)', () => {
  const step = (id: string): GuardLogEntry[] => [
    { ...allow, toolUseId: id },
    { ...post(), toolUseId: id },
  ];
  const run = (log: GuardLogEntry[], verdicts: Record<string, ToolResultVerdict>) =>
    assessWrite({
      log,
      verdicts: new Map(Object.entries(verdicts)),
      idempotent: false,
      expected: 3,
      preparatory: 2,
    });

  it('caricati i file, il post non è mai partito: non è avvenuto niente, si può ritentare', () => {
    expect(run([...step('a'), ...step('b')], { a: OK, b: OK })).toMatchObject({
      proven: false,
      authorized: true,
      unverified: false,
    });
  });

  it('il post rifiutato in modo certo si può ritentare; senza risposta lo controlla una persona', () => {
    const files = [...step('a'), ...step('b')];
    const refused = run([...files, ...step('c')], {
      a: OK,
      b: OK,
      c: { kind: 'error', definite: true, reason: '422 la data è passata' },
    });
    expect(refused).toMatchObject({ proven: false, unverified: false });
    expect(refused.note).toContain('422');
    expect(run([...files, { ...allow, toolUseId: 'c' }], { a: OK, b: OK }).unverified).toBe(true);
    expect(run([...files, ...step('c')], { a: OK, b: OK, c: OK }).proven).toBe(true);
  });
});
