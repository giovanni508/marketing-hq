import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/collega.ps1/route';
import { buildCollegaScript, collegaScriptResponse, psQuote } from './collega-script';

const URL_OK = 'https://abcdefgh.supabase.co';
const KEY_OK = 'sb_publishable_AbCdEf123456';
const APP_OK = 'https://hq.example.it';
const jwt = (role: string) =>
  `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.firma123`;
const env = (over: Record<string, string | undefined> = {}) => ({
  NEXT_PUBLIC_SUPABASE_URL: URL_OK,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: KEY_OK,
  HQ_APP_URL: APP_OK,
  ...over,
});
const script = (over: Partial<Parameters<typeof buildCollegaScript>[0]> = {}) =>
  buildCollegaScript({ supabaseUrl: URL_OK, anonKey: KEY_OK, appUrl: APP_OK, agenzia: 'giovanni', ...over });

describe('psQuote', () => {
  it('mette tra apici singoli e raddoppia ogni apice, anche quelli tipografici', () => {
    expect(psQuote('abc')).toBe("'abc'");
    expect(psQuote("a'b")).toBe("'a''b'");
    expect(psQuote('a\u2019b\u2018c\u201Ad\u201Be')).toBe(
      "'a\u2019\u2019b\u2018\u2018c\u201A\u201Ad\u201B\u201Be'",
    );
    expect(psQuote("'; Write-Host pwned; '")).toBe("'''; Write-Host pwned; '''");
  });
  it('rifiuta a capo e caratteri di controllo', () => {
    for (const bad of ['a\nb', 'a\rb', 'a\u0000b', 'a\u2028b']) expect(() => psQuote(bad)).toThrow();
  });
});

describe('script generato', () => {
  it('contiene i valori pubblici e lo slug, e nessun segreto', () => {
    const s = script();
    expect(s).toContain(`$HqSupabaseUrl = '${URL_OK}'`);
    expect(s).toContain(`$HqAnonKey = '${KEY_OK}'`);
    expect(s).toContain(`$HqAppUrl = '${APP_OK}'`);
    expect(s).toContain("$HqAgenzia = 'giovanni'");
    expect(s).toContain("$RepoUrl = 'https://github.com/giovanni508/marketing-hq'");
    expect(s).not.toMatch(/sb_secret_|service_role/i);
    // non chiede mai segreti: l'unica domanda e' il S/N su Google Drive (vedi i test di Drive piu' sotto)
    expect(s).not.toMatch(/-AsSecureString/);
    expect(s.match(/Read-Host/g)).toHaveLength(1);
  });
  it('senza agenzia lascia vuoto lo slug; con uno slug storto non si genera', () => {
    expect(script({ agenzia: null })).toContain("$HqAgenzia = ''");
    for (const bad of ["x'; calc; '", 'Gio vanni', 'a\nb']) expect(() => script({ agenzia: bad })).toThrow();
  });
  it('ogni valore entra solo in una stringa a quote singole ben chiusa (niente iniezione)', () => {
    const evil = "x'; Write-Host pwned; $x = '";
    const s = script({ supabaseUrl: evil, anonKey: `${evil}\u2019`, appUrl: evil });
    const q = "['\\u2018\\u2019\\u201A\\u201B]";
    for (const name of ['HqSupabaseUrl', 'HqAnonKey', 'HqAppUrl']) {
      const line = s.split('\n').find((l) => l.trim().startsWith(`$${name} = `));
      expect(line, name).toBeDefined();
      // dopo "= " c'è UNA sola stringa a quote singole (apici interni sempre raddoppiati) e nient'altro
      const re = new RegExp(`^\\$${name} = '(?:[^'\\u2018\\u2019\\u201A\\u201B]|(${q})\\1)*'$`);
      expect(line?.trim()).toMatch(re);
    }
  });
  it('è scritto per PowerShell 5.1: niente backtick, ${, exit, trattini o virgolette tipografiche', () => {
    const s = script();
    expect(s).not.toContain('`');
    expect(s).not.toContain('${');
    expect(s).not.toMatch(/^\s*exit\b/m);
    expect(s).not.toMatch(/[\u2013\u2014\u2018\u2019\u201C\u201D]/);
    // solo ASCII e lettere accentate italiane
    expect(s).not.toMatch(
      /[^\t\n\u0020-\u007e\u00c0\u00c8\u00c9\u00cc\u00d2\u00d9\u00e0\u00e8\u00e9\u00ec\u00f2\u00f9]/,
    );
  });
  it('fa i passi promessi, nell’ordine, senza amministratore e senza installare da soli', () => {
    const s = script();
    const order = [
      'Get-Command claude',
      "'auth', 'status'",
      'corepack',
      'winget install OpenJS.NodeJS.LTS',
      'winget install Git.Git',
      'pull --ff-only',
      'clone --depth 1',
      '.env.local',
      'install --frozen-lockfile',
      'hq:computer login --agenzia',
      "GetFolderPath('Startup')",
      'Start-Sleep',
    ];
    let at = -1;
    for (const needle of order) {
      const i = s.indexOf(needle, at + 1);
      expect(i, needle).toBeGreaterThan(at);
      at = i;
    }
    expect(s).toContain('https://docs.claude.com/en/docs/claude-code/setup');
    expect(s).toContain('IsInRole');
    // i comandi winget sono solo suggeriti (stampati), mai eseguiti
    expect(s).not.toMatch(/&\s*winget|Start-Process[^\n]*winget/);
    // non tocca le credenziali di Claude
    expect(s).not.toMatch(/\.claude\\|\.credentials|credentials\.json/i);
  });
});

describe("avvio dall'icona (decisioni 372-375)", () => {
  const TRAY_ARGS = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "';
  it("l'avvio automatico e quello immediato passano da hq-tray.ps1, non più da .cmd/.vbs/wscript", () => {
    const s = script();
    expect(s).toContain("$TrayPs1 = Join-Path $Repo 'scripts\\windows\\hq-tray.ps1'");
    expect(s).toContain(`$TrayArgs = '${TRAY_ARGS}' + $TrayPs1 + '"'`);
    expect(s).toContain('$lnk.TargetPath = $PowerShellExe');
    expect(s).toContain('$lnk.Arguments = $TrayArgs');
    expect(s).toContain('Start-Process -FilePath $PowerShellExe -ArgumentList $TrayArgs -WindowStyle Hidden');
    expect(s).not.toMatch(/wscript\.exe|\.vbs.*Write-TextFile/i);
    expect(s).not.toContain('pnpm hq:computer >>');
    // i file vecchi non si scrivono più: si cancellano soltanto
    expect(s).not.toMatch(/Write-TextFile -Path \$(CmdPath|VbsPath|OldCmd|OldVbs)/);
    expect(s).toContain('Remove-Item -LiteralPath $OldCmd -Force -ErrorAction SilentlyContinue');
    expect(s).toContain('Remove-Item -LiteralPath $OldVbs -Force -ErrorAction SilentlyContinue');
  });
  it('è idempotente: ferma prima la vecchia istanza dello script (icona o vecchio avvio), mai un pnpm lanciato a mano', () => {
    const s = script();
    const stop = s.indexOf('$null = Stop-HqComputer -Patterns @($TrayPs1, $OldCmd)');
    expect(stop).toBeGreaterThan(0);
    expect(stop).toBeLessThan(s.indexOf('$lnk.Save()'));
    expect(s.indexOf('$lnk.Save()')).toBeLessThan(s.indexOf('Start-Process -FilePath $PowerShellExe'));
    // lo stop cerca solo i percorsi precisi dello script (e chiude l'albero), non "node" o "pnpm"
    expect(s).toContain('taskkill /PID $p.ProcessId /T /F');
    expect(s).not.toMatch(/Stop-Process\s+-Name|Get-Process\s+(node|pnpm)/i);
    // lo stesso collegamento (stesso nome) viene riscritto: nessun doppione e nessun vecchio collegamento a wscript
    expect(s.match(/HQ Lab - computer\.lnk/g)).toHaveLength(1);
  });
  it('ferma-computer.cmd resta e ferma anche il tray (albero intero)', () => {
    const s = script();
    expect(s).toContain("$stopCmdText = @'");
    expect(s).toContain('ferma-computer.ps1');
    const stopPs1 = s.slice(s.indexOf("$stopPs1Text = @'"), s.indexOf("$stopCmdText = @'"));
    expect(stopPs1).toContain('hq-lab\\scripts\\windows\\hq-tray.ps1');
    expect(stopPs1).toContain('taskkill /PID $p.ProcessId /T /F');
  });
  it("dice dove sta l'icona e come chiuderla", () => {
    const s = script();
    expect(s).toContain("Trovi HQ Lab nell''icona in basso a destra; da lì puoi chiuderlo quando vuoi.");
    expect(s).toContain('clic destro, Esci');
  });
  it('non mette segreti nel collegamento né nel comando di avvio', () => {
    const s = script();
    const step7 = s.slice(
      s.indexOf('7/7  Partenza automatica'),
      s.indexOf('# ---------------------------------------------------------------- riepilogo'),
    );
    expect(step7).not.toMatch(/ANON_KEY|HqAnonKey|SUPABASE|token|password/i);
  });
});

describe('Google Drive nello script (decisioni 364-371)', () => {
  it('dopo il login chiede il S/N e lancia drive login --agenzia, prima della partenza automatica', () => {
    const s = script();
    const order = [
      'hq:computer login --agenzia',
      "'drive', 'stato', '--per-script'",
      "Read-Host ('Collegare Google Drive per ' + $driveName + ' adesso? (S/N)')",
      "'hq:computer drive login --agenzia ' + $driveSlug",
      '7/7  Partenza automatica',
    ];
    let at = -1;
    for (const needle of order) {
      const i = s.indexOf(needle, at + 1);
      expect(i, needle).toBeGreaterThan(at);
      at = i;
    }
  });
  it('se il Capo non ha configurato Drive lo dice e continua; se è già collegato non chiede niente', () => {
    const s = script();
    expect(s).toContain("il Capo non l''ha ancora configurato");
    expect(s).toContain("$f[4] -eq 'collegato'");
    expect(s).toContain("$f[3] -ne 'si'");
    // una risposta diversa da S/N, o un Drive che non parte, non ferma lo script (solo note, nessun throw)
    const block = s.slice(s.indexOf('# Google Drive:'), s.indexOf('7/7  Partenza automatica'));
    expect(block).not.toContain('Stop-Collega');
    expect(block).not.toMatch(/\bthrow\b/);
  });
  it('lo slug letto dal computer si controlla prima di usarlo, e lo script non contiene nessun client Google', () => {
    const s = script();
    expect(s).toContain("$driveSlug -notmatch '^[a-z0-9-]{1,60}$'");
    expect(s).not.toMatch(/GOCSPX|googleusercontent|HQ_GOOGLE_OAUTH|client_secret|clientSecret/i);
  });
  it('/collega.ps1 non serve mai le variabili del client Google, anche se ci fossero nell’ambiente', () => {
    const r = collegaScriptResponse(
      env({
        HQ_GOOGLE_OAUTH_CLIENT_ID: '1-abc.apps.googleusercontent.com',
        HQ_GOOGLE_OAUTH_CLIENT_SECRET: 'GOCSPX-' + 'nonDevoUscire1234',
      }),
      'giovanni',
    );
    expect(r.status).toBe(200);
    expect(r.body).not.toMatch(/GOCSPX|googleusercontent/);
  });
});

describe('risposta di /collega.ps1', () => {
  it('con la configurazione giusta serve lo script', () => {
    const r = collegaScriptResponse(env(), 'sales-process');
    expect(r.status).toBe(200);
    expect(r.body).toContain(`'${URL_OK}'`);
    expect(r.body).toContain("$HqAgenzia = 'sales-process'");
  });
  it('rifiuta una service role (JWT o sb_secret_) con 500 e senza mostrare la chiave', () => {
    for (const key of [jwt('service_role'), 'sb_secret_abcdefghijkl']) {
      const r = collegaScriptResponse(env({ NEXT_PUBLIC_SUPABASE_ANON_KEY: key }), null);
      expect(r.status).toBe(500);
      expect(r.body).toMatch(/segreta/);
      expect(r.body).not.toContain(key);
      expect(r.body).not.toContain(URL_OK);
      expect(
        r.body
          .split('\n')
          .filter(Boolean)
          .every((l) => l.startsWith('#')),
      ).toBe(true);
    }
  });
  it('una chiave anon (JWT) va bene', () => {
    expect(collegaScriptResponse(env({ NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt('anon') }), null).status).toBe(200);
  });
  it('configurazione incompleta o non valida: 500 con messaggio, mai i valori', () => {
    for (const over of [
      { HQ_APP_URL: undefined },
      { HQ_APP_URL: 'http://hq.example.it' },
      { NEXT_PUBLIC_SUPABASE_URL: 'non un indirizzo' },
      { NEXT_PUBLIC_SUPABASE_URL: undefined },
      { NEXT_PUBLIC_SUPABASE_ANON_KEY: "chiave con spazi e 'apici'" },
    ]) {
      const r = collegaScriptResponse(env(over), null);
      expect(r.status).toBe(500);
      expect(r.body).not.toContain(KEY_OK);
    }
  });
  it('in locale (nessun Supabase) risponde con uno script che spiega e non fa altro', () => {
    const r = collegaScriptResponse({}, 'giovanni');
    expect(r.status).toBe(200);
    expect(r.body).toMatch(/modalità prova/);
    expect(r.body).not.toMatch(/Invoke-|Start-Process|git /);
  });
});

describe('GET /collega.ps1', () => {
  afterEach(() => vi.unstubAllEnvs());
  const call = (qs = '') => GET(new Request(`https://hq.example.it/collega.ps1${qs}`));
  const stubProd = (key = KEY_OK) => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_OK);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', key);
    vi.stubEnv('HQ_APP_URL', APP_OK);
  };

  it('testo semplice, mai in cache, e usa lo slug valido', async () => {
    stubProd();
    const res = call('?agenzia=sales-process');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toContain("$HqAgenzia = 'sales-process'");
  });
  it('ignora uno slug storto (non lo ripara e non lo stampa)', async () => {
    stubProd();
    const text = await call(`?agenzia=${encodeURIComponent("x'; calc; '")}`).text();
    expect(text).toContain("$HqAgenzia = ''");
    expect(text).not.toContain('calc');
  });
  it('con una service role in configurazione: 500, nessun valore nel corpo', async () => {
    stubProd('sb_secret_abcdefghijkl');
    const res = call();
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).not.toContain('sb_secret_abcdefghijkl');
  });
});
