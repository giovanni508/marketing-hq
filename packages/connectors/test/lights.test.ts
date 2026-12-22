import { describe, expect, it } from 'vitest';
import {
  accountMatches,
  type ConnectorObservation,
  evaluateConnector,
  getConnector,
  parseMcpListLine,
  SLOW_LATENCY_MS,
} from '../src/index.ts';

const spec = (id: string) => getConnector(id) as NonNullable<ReturnType<typeof getConnector>>;
/** Lo stesso connettore come se fosse dell'agenzia: oggi nessuno lo è (decisione 410), il controllo resta generico. */
const agencySpec = (id: string) => ({ ...spec(id), ownership: 'agency' as const });
const srv = (line: string) => parseMcpListLine(line);
const OK = srv('claude.ai hf: https://x - ✔ Connected');
const expected = { label: 'Sales Process', email: 'agenzia@salesprocess.it' };

describe('spie dei connettori', () => {
  it('server collegato = verde', () => {
    expect(evaluateConnector(spec('higgsfield'), { server: OK })).toMatchObject({
      light: 'green',
      reason: 'ok',
      blocksRuns: false,
    });
  });

  it('assente = grigio, e blocca il Lancia', () => {
    expect(evaluateConnector(spec('ghl'), { server: null })).toMatchObject({
      light: 'grey',
      reason: 'missing',
      blocksRuns: true,
    });
  });

  it('da riautenticare = giallo, ma blocca (non può funzionare)', () => {
    const r = evaluateConnector(spec('ghl'), {
      server: srv('claude.ai CRM: https://x - ! Needs authentication'),
    });
    expect(r).toMatchObject({ light: 'yellow', reason: 'needs_auth', blocksRuns: true });
  });

  it('errore di connessione o test fallito = rosso', () => {
    expect(
      evaluateConnector(spec('ghl'), { server: srv('CRM: https://x - ✗ Failed to connect') }),
    ).toMatchObject({ light: 'red', reason: 'failed', blocksRuns: true });
    const r = evaluateConnector(spec('hq-memory'), {
      server: srv('hq-memory: node x - ✔ Connected'),
      probe: { ok: false, latencyMs: 10, error: 'timeout' },
    });
    expect(r).toMatchObject({ light: 'red' });
    expect(r.detail).toContain('timeout');
  });

  it('lento = giallo, non bloccante, con la latenza', () => {
    const r = evaluateConnector(spec('ghl'), {
      server: srv('CRM: https://x - ✔ Connected'),
      probe: { ok: true, latencyMs: SLOW_LATENCY_MS + 1 },
    });
    expect(r).toMatchObject({
      light: 'yellow',
      reason: 'slow',
      blocksRuns: false,
      latencyMs: SLOW_LATENCY_MS + 1,
    });
    expect(
      evaluateConnector(spec('ghl'), {
        server: srv('CRM: https://x - ✔ Connected'),
        probe: { ok: true, latencyMs: SLOW_LATENCY_MS },
      }).light,
    ).toBe('green');
  });

  it("Higgsfield, MuAPI ed ElevenLabs sono personali: l'account di chi li collega va bene, qualunque sia", () => {
    for (const id of ['higgsfield', 'muapi', 'elevenlabs']) {
      const r = evaluateConnector(
        spec(id),
        { server: OK, probe: { ok: true, latencyMs: 200, account: 'giovanni@gmail.com' } },
        { expectedAccount: expected },
      );
      expect(r).toMatchObject({ light: 'green', reason: 'ok', accountLabel: 'giovanni@gmail.com' });
      expect(r.detail).not.toContain('non verificabile');
    }
  });

  describe("servizi dell'agenzia (controllo generico, oggi nessun connettore lo è)", () => {
    const base = (account: string | null): ConnectorObservation => ({
      server: OK,
      probe: { ok: true, latencyMs: 200, account },
    });

    it('account diverso da quello atteso = giallo, con i due nomi nel messaggio, non bloccante', () => {
      const r = evaluateConnector(agencySpec('higgsfield'), base('giovanni@gmail.com'), {
        expectedAccount: expected,
      });
      expect(r).toMatchObject({
        light: 'yellow',
        reason: 'account_mismatch',
        blocksRuns: false,
        accountLabel: 'giovanni@gmail.com',
      });
      expect(r.detail).toContain('giovanni@gmail.com');
      expect(r.detail).toContain('Sales Process');
    });

    it('account atteso (per nome o e-mail, senza badare alle maiuscole) = verde', () => {
      expect(
        evaluateConnector(agencySpec('higgsfield'), base('sales process'), { expectedAccount: expected })
          .light,
      ).toBe('green');
      expect(
        evaluateConnector(
          agencySpec('elevenlabs'),
          {
            server: srv('ElevenLabs: https://x - ✔ Connected'),
            probe: { ok: true, latencyMs: 1, account: 'AGENZIA@salesprocess.it' },
          },
          { expectedAccount: expected },
        ).light,
      ).toBe('green');
    });

    it('nessun account atteso impostato: nessun controllo; account non rilevabile: verde ma annotato', () => {
      expect(evaluateConnector(agencySpec('higgsfield'), base('chiunque')).light).toBe('green');
      const r = evaluateConnector(agencySpec('higgsfield'), base(null), { expectedAccount: expected });
      expect(r.light).toBe('green');
      expect(r.detail).toContain('non verificabile');
    });

    it("per i servizi personali (Meta Ads, GHL) l'account diverso non conta", () => {
      const r = evaluateConnector(
        spec('meta-ads'),
        {
          server: srv('claude.ai Meta Ads: https://x - ✔ Connected'),
          probe: { ok: true, latencyMs: 1, account: 'altro' },
        },
        { expectedAccount: expected },
      );
      expect(r.light).toBe('green');
    });

    it("la mancata riautenticazione ha la precedenza sull'account", () => {
      expect(
        evaluateConnector(
          agencySpec('muapi'),
          { server: srv('muapi: https://x - ! Needs authentication'), probe: null },
          { expectedAccount: expected },
        ).reason,
      ).toBe('needs_auth');
    });
  });

  it("Claude Code: assente = grigio, senza account = rosso, pronto = verde con l'account", () => {
    expect(evaluateConnector(spec('claude'), { claude: { installed: false, loggedIn: false } }).light).toBe(
      'grey',
    );
    expect(evaluateConnector(spec('claude'), { claude: { installed: true, loggedIn: false } })).toMatchObject(
      {
        light: 'red',
        blocksRuns: true,
        detail: 'Claude Code non è collegato a nessun account',
      },
    );
    expect(evaluateConnector(spec('claude'), { claude: { installed: true, loggedIn: true } }).light).toBe(
      'green',
    );
    expect(
      evaluateConnector(spec('claude'), {
        claude: { installed: true, loggedIn: true, accountLabel: 'ada@example.com · Pro · Studio Ada' },
      }),
    ).toMatchObject({ light: 'green', accountLabel: 'ada@example.com · Pro · Studio Ada' });
  });

  it('Memoria HQ: conta la prova locale, mai `claude mcp list`', () => {
    const mem = spec('hq-memory');
    // anche con un server "hq-memory" connesso in claude mcp list, senza prova non si dice verde
    expect(evaluateConnector(mem, { server: srv('hq-memory: node mcp.js - ✔ Connected') })).toMatchObject({
      light: 'grey',
      reason: 'not_checked',
    });
    expect(evaluateConnector(mem, { probe: { ok: true, latencyMs: 4200 } })).toMatchObject({
      light: 'green',
      latencyMs: 4200,
    });
    expect(
      evaluateConnector(mem, { probe: { ok: false, latencyMs: null, error: 'il server non parte' } }),
    ).toMatchObject({ light: 'red', reason: 'failed', detail: 'Memoria HQ: il server non parte' });
    // senza server in claude mcp list ma con la prova riuscita: verde (non dice più "non è collegato in Claude Code")
    expect(evaluateConnector(mem, { server: null, probe: { ok: true, latencyMs: 10 } }).detail).not.toMatch(
      /Claude Code/,
    );
  });

  it("Google Drive: il Capo non ha configurato il client dell'agenzia = grigio, con la frase giusta e senza valori", () => {
    expect(evaluateConnector(spec('google-drive'), { appAuth: 'not_configured' })).toMatchObject({
      light: 'grey',
      reason: 'missing',
      detail: "Il Capo deve configurare Google Drive dell'agenzia nella pagina Team",
      blocksRuns: true,
    });
  });

  it("Google Drive (OAuth dell'app): mancante grigio, scaduto giallo, ok verde", () => {
    expect(evaluateConnector(spec('google-drive'), { appAuth: 'missing' }).light).toBe('grey');
    expect(evaluateConnector(spec('google-drive'), { appAuth: 'needs_auth' }).light).toBe('yellow');
    expect(
      evaluateConnector(spec('google-drive'), { appAuth: 'connected', account: 'g@x.it' }),
    ).toMatchObject({ light: 'green', accountLabel: 'g@x.it' });
    expect(
      evaluateConnector(spec('google-drive'), {
        appAuth: 'connected',
        probe: { ok: false, latencyMs: null, error: 'rete' },
      }).light,
    ).toBe('red');
  });

  it('Supabase (senza MCP): ping', () => {
    expect(evaluateConnector(spec('supabase'), {}).light).toBe('grey');
    expect(evaluateConnector(spec('supabase'), { probe: { ok: true, latencyMs: 80 } }).light).toBe('green');
    expect(
      evaluateConnector(spec('supabase'), { probe: { ok: false, latencyMs: null, error: 'giù' } }).light,
    ).toBe('red');
    expect(evaluateConnector(spec('supabase'), { probe: { ok: true, latencyMs: 9000 } }).light).toBe(
      'yellow',
    );
  });

  it('accountMatches', () => {
    expect(accountMatches(' Sales PROCESS ', expected)).toBe(true);
    expect(accountMatches('altro', expected)).toBe(false);
    expect(accountMatches('agenzia@salesprocess.it', { label: 'X' })).toBe(false);
  });
});
