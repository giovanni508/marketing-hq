import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { buildCollegaScript } from './collega-script';

const TRAY_PATH = new URL('../../../../scripts/windows/hq-tray.ps1', import.meta.url);
const tray = readFileSync(TRAY_PATH, 'utf8');
const ICO_PATH = new URL('../../../../scripts/windows/hq-lab.ico', import.meta.url);

const powershellAvailable = (() => {
  if (process.platform !== 'win32') return false;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'exit 0'], { timeout: 20000 });
  return r.status === 0;
})();

/** Errori di sintassi trovati dal parser di Windows PowerShell (lo stesso di chi lancia lo script). */
function parseErrors(source: string): string[] {
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$src = [Console]::In.ReadToEnd(); $t = $null; $e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$t, [ref]$e); $e | ForEach-Object { $_.Message + ' (riga ' + $_.Extent.StartLineNumber + ')' }",
    ],
    { input: source, encoding: 'utf8', timeout: 60000 },
  );
  expect(r.status).toBe(0);
  return r.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Esegue `code` con le funzioni vere dello script, prese dal file senza accendere l'icona. */
function withTrayFunctions(code: string, options: { cwd?: string; stdio?: 'ignore' } = {}): string {
  const r = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ast = [System.Management.Automation.Language.Parser]::ParseFile('${fileURLToPath(TRAY_PATH).replace(/'/g, "''")}', [ref]$null, [ref]$null);
       foreach ($fn in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and @('Get-Descendants', 'Test-SameProcess', 'Stop-Same', 'Stop-HqComputer') -contains $n.Name }, $true)) { . ([scriptblock]::Create($fn.Extent.Text)) };
       ${code}`,
    ],
    { encoding: 'utf8', timeout: 30000, ...options },
  );
  expect(r.status).toBe(0);
  expect(r.stderr ?? '').toBe('');
  return (r.stdout ?? '').trim();
}

/** I discendenti di un processo in una tabella finta: [numero, padre, nascita]. */
function descendants(root: [number, string], table: [number, number, string][], until?: string): number[] {
  const at = (time: string) => `[datetime]'2026-12-22T${time}'`;
  const rows = table.map(
    ([id, parent, born]) =>
      `[pscustomobject]@{ ProcessId = ${id}; ParentProcessId = ${parent}; CreationDate = ${at(born)} }`,
  );
  const out = withTrayFunctions(
    `function Get-CimInstance { ${rows.join('; ')} };
     $of = @([pscustomobject]@{ Id = ${root[0]}; Born = ${at(root[1])} });
     @(Get-Descendants -Of $of ${until ? `-Until (${at(until)})` : ''}) | ForEach-Object { $_.Id }`,
  );
  return out.split(/\s+/).filter(Boolean).map(Number).sort();
}

describe('scripts/windows/hq-tray.ps1', () => {
  it.runIf(powershellAvailable)('non ha errori di sintassi per il parser di PowerShell', () => {
    expect(parseErrors(tray.replace(/^\uFEFF/, ''))).toEqual([]);
  });
  it.runIf(powershellAvailable)('lo script generato da /collega.ps1 non ha errori di sintassi', () => {
    const generated = buildCollegaScript({
      supabaseUrl: 'https://abcdefgh.supabase.co',
      anonKey: 'sb_publishable_AbCdEf123456',
      appUrl: 'https://hq.example.it',
      agenzia: 'giovanni',
    });
    expect(parseErrors(generated)).toEqual([]);
  });

  it('è salvato in UTF-8 con BOM (PowerShell 5.1 legge così le lettere accentate) e con fine riga LF', () => {
    const bytes = readFileSync(TRAY_PATH);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(tray).not.toContain('\r');
  });
  it("un'icona sola: mutex con nome, e la seconda istanza esce senza fare niente", () => {
    expect(tray).toMatch(/New-Object System\.Threading\.Mutex\(\$true, \$MutexName, \[ref\]\$createdNew\)/);
    expect(tray).toContain("[string]$MutexName = 'Local\\HqLabComputerTray'");
    expect(tray).toMatch(/if \(-not \$createdNew\) \{[^}]*return/);
  });
  it("Esci e la chiusura fermano tutto l'albero dei processi, senza taskkill /T che segue i numeri riusati", () => {
    expect(tray).not.toMatch(/^[^#\n]*taskkill/m);
    expect(tray).toMatch(/function Exit-Tray[\s\S]*Stop-HqComputer[\s\S]*ExitThread/);
    // anche se qualcosa va storto, il computer non resta acceso senza icona
    expect(tray).toMatch(/\} finally \{[\s\S]*Stop-HqComputer/);
  });
  it.runIf(powershellAvailable)(
    'Riavvia non chiude la finestra di Claude Code se Windows riusa un numero',
    () => {
      const table: [number, number, string][] = [
        [100, 1, '10:00:00'], // il computer
        [101, 100, '10:00:01'],
        [102, 101, '10:00:02'],
        // la finestra: il cmd che l'ha aperta (300) è morto, e 300 è diventato il numero di un processo del computer
        [500, 300, '10:05:00'],
        [501, 500, '10:05:01'],
        [300, 102, '11:00:00'],
        [301, 300, '11:00:01'],
      ];
      expect(descendants([100, '10:00:00'], table)).toEqual([101, 102, 300, 301]);
      // secondo giro, a computer già chiuso: conta solo chi è nato prima della chiusura
      const after: typeof table = [
        [103, 100, '11:59:59'],
        [104, 100, '12:00:05'],
      ];
      expect(descendants([100, '10:00:00'], after, '12:00:00')).toEqual([103]);
    },
    30_000,
  );
  it.runIf(powershellAvailable)(
    'ferma davvero tutto ciò che il computer ha acceso, ma non la finestra di Claude Code',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'hq-tray-'));
      const pid = (name: string) => Number(readFileSync(join(dir, name), 'utf8'));
      const alive = (id: number) => {
        try {
          return process.kill(id, 0);
        } catch {
          return false;
        }
      };
      try {
        // ognuno scrive il suo numero e resta acceso; la finestra si apre con «start», come fa il computer vero
        writeFileSync(
          join(dir, 'acceso.cjs'),
          `const { spawn } = require('node:child_process');
           const { renameSync, writeFileSync } = require('node:fs');
           const name = process.argv[2];
           writeFileSync(name + '.tmp', String(process.pid));
           renameSync(name + '.tmp', name);
           if (name === 'computer') {
             spawn(process.execPath, ['acceso.cjs', 'figlio'], { stdio: 'ignore' });
             spawn('cmd.exe', ['/d', '/s', '/c', '"start "" /b node acceso.cjs finestra"'], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
           }
           setTimeout(() => {}, 90000);`,
        );
        // niente uscita da leggere: la terrebbe aperta anche la finestra, che resta accesa
        withTrayFunctions(
          `$psi = New-Object System.Diagnostics.ProcessStartInfo;
           $psi.FileName = $env:ComSpec;
           $psi.Arguments = '/d /s /c "node acceso.cjs computer >> "computer.log" 2>&1"';
           $psi.WorkingDirectory = (Get-Location).Path;
           $psi.UseShellExecute = $false;
           $psi.CreateNoWindow = $true;
           $script:Proc = [System.Diagnostics.Process]::Start($psi);
           $end = (Get-Date).AddSeconds(20);
           while ((Get-Date) -lt $end -and @('computer', 'figlio', 'finestra' | Where-Object { Test-Path $_ }).Count -lt 3) { Start-Sleep -Milliseconds 100 };
           Stop-HqComputer;
           if (-not $script:Proc.HasExited) { exit 1 }`,
          { cwd: dir, stdio: 'ignore' },
        );
        expect([alive(pid('computer')), alive(pid('figlio')), alive(pid('finestra'))]).toEqual([
          false,
          false,
          true,
        ]);
      } finally {
        // finché è accesa la cartella è in uso, e Windows non la lascia togliere
        if (existsSync(join(dir, 'finestra')) && alive(pid('finestra'))) process.kill(pid('finestra'));
        await vi.waitUntil(() => !['computer', 'figlio', 'finestra'].some((n) => alive(pid(n))));
        // appena chiusi, Windows la libera con un attimo di ritardo
        rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      }
    },
    40_000,
  );
  it('il codice 3 (account senza agenzie) non fa riavviare in loop e dice cosa fare', () => {
    expect(tray).toContain('$NoAgencyExit = 3');
    const exit = tray.slice(tray.indexOf('function Register-Exit'), tray.indexOf('function Restart-ByHand'));
    expect(exit).toMatch(/if \(\$Code -eq \$NoAgencyExit\) \{[\s\S]*?senzaagenzie[\s\S]*?return\s*\}/);
    expect(tray).toContain("Entra con l'account giusto: rifai il comando Collega Claude");
  });
  it('riavvia con attese crescenti e un numero massimo di tentativi, poi resta fermo con un avviso', () => {
    expect(tray).toContain('$Delays = @(5, 15, 30, 60, 120)');
    expect(tray).toMatch(/\$script:Attempts -gt \$Delays\.Count[\s\S]*State = 'fermo'[\s\S]*ShowBalloonTip/);
  });
  it('il menu ha le voci richieste', () => {
    for (const voce of [
      'Apri HQ Lab',
      'Apri il registro',
      'Aggiorna i connettori',
      'Riavvia',
      "Avvia all'accensione del PC",
      'Esci',
    ])
      expect(tray).toContain(voce);
    expect(tray).toContain('$script:MiStatus.Enabled = $false');
    expect(tray).toContain('ShowBalloonTip(4000');
  });
  it('legge il computer.log e riconosce «Computer acceso per N agenzia/e»', () => {
    expect(tray).toContain("'Computer acceso per (\\d+) agenzia'");
    expect(tray).toContain("'agenzia (.+?): computer pronto \\('");
    // le righe vere del computer (cli.ts/computer.ts) corrispondono ai due pattern
    const cli = readFileSync(
      new URL('../../../../packages/runtime/src/computer/cli.ts', import.meta.url),
      'utf8',
    );
    expect(cli).toContain('Computer acceso per $' + '{computer.agencies.length} agenzia/e');
    expect(cli).toContain('const NO_AGENCY_EXIT = 3');
    const computer = readFileSync(
      new URL('../../../../packages/runtime/src/computer/computer.ts', import.meta.url),
      'utf8',
    );
    expect(computer).toContain('agenzia $' + '{w.name}: computer pronto ($' + '{w.role})');
  });
  it('avvia il computer nascosto, nella cartella del repository, con il registro e la rotazione', () => {
    expect(tray).toContain("$CliRel = 'packages\\runtime\\src\\computer\\cli.ts'");
    expect(tray).toContain('$psi.CreateNoWindow = $true');
    expect(tray).toContain('$psi.WorkingDirectory = $Repo');
    expect(tray).toContain("$DataDir = Join-Path $env:LOCALAPPDATA 'hq-lab'");
    expect(tray).toContain("'computer.log'");
    expect(tray).toContain("($LogPath + '.old')");
  });
  it('il collegamento in Esecuzione automatica ha gli stessi argomenti dello script Collega Claude', () => {
    expect(tray).toContain(
      "'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $TrayPs1 + '\"'",
    );
    expect(tray).toContain("'HQ Lab - computer.lnk'");
  });
  it('non legge né stampa token o chiavi: da .env.local prende solo HQ_APP_URL', () => {
    expect(tray).not.toMatch(
      /SUPABASE_ANON_KEY|SERVICE_ROLE|ANON|Write-Host|\.credentials|credentials\.json|\.claude\\/i,
    );
    // le sole altre variabili sono percorsi di file (non segreti): segnale «Aggiorna i connettori» e riga dell'account
    const allowed = ['HQ_APP_URL', 'HQ_REFRESH_SIGNAL_FILE', 'HQ_ACCOUNT_STATE_FILE'];
    expect(tray.match(/HQ_[A-Z_]+/g)?.filter((v) => !allowed.includes(v))).toEqual([]);
  });
  it('«Aggiorna i connettori»: voce di menu che crea il file segnale letto dal computer, con il fumetto', () => {
    expect(tray).toContain("ToolStripMenuItem('Aggiorna i connettori')");
    expect(tray).toContain("$SignalPath = Join-Path $DataDir 'aggiorna-connettori'");
    // il file segnale è vuoto: nessun dato passa da lì
    expect(tray).toMatch(/WriteAllText\(\$SignalPath, ''/);
    expect(tray).toContain("'Controllo dei connettori avviato'");
    // il computer sa dove guardare anche con un -DataDir diverso
    expect(tray).toContain("$psi.EnvironmentVariables['HQ_REFRESH_SIGNAL_FILE'] = $SignalPath");
    expect(tray).toMatch(/\$script:MiRefresh\.Add_Click\(\{[^\n]*Request-ConnectorRefresh/);
    // a computer non ancora acceso non crea il file: lo dice
    const fn = tray.slice(
      tray.indexOf('function Request-ConnectorRefresh'),
      tray.indexOf('# ---------------------------------------------------------------- avvio automatico'),
    );
    expect(fn).toMatch(
      /\$script:State -ne 'acceso'[\s\S]*non è ancora acceso[\s\S]*return[\s\S]*WriteAllText/,
    );
    // lo stesso nome e la stessa variabile li usa il computer (refresh-signal.ts)
    const sig = readFileSync(
      new URL('../../../../packages/runtime/src/computer/refresh-signal.ts', import.meta.url),
      'utf8',
    );
    expect(sig).toContain("REFRESH_SIGNAL_NAME = 'aggiorna-connettori'");
    expect(sig).toContain('HQ_REFRESH_SIGNAL_FILE');
    expect(sig).toContain("'hq-lab'");
  });
  it('account Claude del PC nel menu e «Cambia account Claude…» che apre la pagina Collega Claude (decisione 407)', () => {
    expect(tray).toContain("$AccountPath = Join-Path $DataDir 'claude-account.txt'");
    // il computer scrive la riga dove l'icona la cerca, anche con un -DataDir diverso
    expect(tray).toContain("$psi.EnvironmentVariables['HQ_ACCOUNT_STATE_FILE'] = $AccountPath");
    expect(tray).toContain("ToolStripMenuItem('Cambia account Claude...')");
    expect(tray).toMatch(/\$script:MiSwitch\.Add_Click\(\{[\s\S]*?'\/collega-claude'/);
    // si accetta solo una riga che comincia con "Claude:", senza caratteri di controllo
    const fn = tray.slice(
      tray.indexOf('function Get-ClaudeAccountLine'),
      tray.indexOf('function Limit-Text'),
    );
    expect(fn).toContain("StartsWith('Claude:')");
    expect(fn).toMatch(/-replace '\[\\x00-\\x1f\\x7f\]\+'/);
    const st = readFileSync(
      new URL('../../../../packages/runtime/src/computer/account-state.ts', import.meta.url),
      'utf8',
    );
    expect(st).toContain("ACCOUNT_STATE_NAME = 'claude-account.txt'");
    expect(st).toContain('HQ_ACCOUNT_STATE_FILE');
  });
  it("l'icona del repository esiste ed è un vero .ico", () => {
    const ico = readFileSync(ICO_PATH);
    expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
    expect(ico.readUInt16LE(4)).toBeGreaterThanOrEqual(3);
  });
});
