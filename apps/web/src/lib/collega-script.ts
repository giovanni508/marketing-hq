/**
 * Lo script PowerShell di `/collega.ps1` (decisioni 358-363): collega il computer di una persona a HQ Lab con un
 * comando solo (`irm <app>/collega.ps1 | iex`). Contiene SOLO valori pubblici (indirizzo del progetto, chiave
 * publishable, indirizzo dell'app) e un eventuale slug di agenzia. Non chiede e non stampa token, password o chiavi;
 * non tocca le credenziali di Claude; non installa nulla da solo; non richiede amministratore.
 *
 * Regole di scrittura dello script (provate in `collega-script.test.ts`):
 * - solo caratteri ASCII e lettere accentate italiane (PowerShell 5.1 legge male virgolette e trattini tipografici,
 *   e PowerShell le tratta come apici: mai usarli);
 * - nessun backtick e nessun `${`: il testo sta in un template `String.raw` e i valori entrano solo da `psQuote`;
 * - tutti i valori dentro stringhe a quote singole, con ogni apice raddoppiato (anche quelli tipografici);
 * - niente `exit` (chiuderebbe la finestra di chi ha incollato il comando): si usa `throw` dentro un try/catch.
 */
import { looksLikeServiceRoleKey } from '../../build-checks.mjs';
import { CLAUDE_CODE_DOCS_URL } from './collega-claude.ts';
import { parseAgenziaSlug, safeOrigin } from './collega-comando.ts';

/** Repository pubblico da cui si scarica HQ Lab. */
export const COLLEGA_REPO_URL = 'https://github.com/giovanni508/marketing-hq';

/** Apici che PowerShell tratta come `'`: vanno raddoppiati tutti. */
const PS_QUOTES = /['\u2018\u2019\u201A\u201B]/g;

/** Un valore come stringa PowerShell a quote singole. Rifiuta a capo e caratteri di controllo. */
export function psQuote(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: serve proprio a rifiutarli
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(value)) throw new Error('valore non ammesso nello script');
  return `'${value.replace(PS_QUOTES, (m) => m + m)}'`;
}

export interface CollegaScriptInput {
  /** `https://<ref>.supabase.co` */
  supabaseUrl: string;
  /** Chiave PUBBLICA (publishable o anon). */
  anonKey: string;
  /** Indirizzo pubblico dell'app (`HQ_APP_URL`). */
  appUrl: string;
  /** Slug dell'agenzia da abilitare, già validato; null = la persona sceglie. */
  agenzia: string | null;
}

export function buildCollegaScript(input: CollegaScriptInput): string {
  const q = psQuote;
  const agenzia = input.agenzia === null ? null : parseAgenziaSlug(input.agenzia);
  if (input.agenzia !== null && agenzia === null) throw new Error('slug di agenzia non valido');
  return String.raw`# =====================================================================
# HQ Lab: collega questo computer a HQ Lab con un comando solo.
#
# È testo semplice: puoi leggerlo prima di lanciarlo. Lo puoi rilanciare quando vuoi:
# aggiorna il programma e le impostazioni senza rifare da capo quello che c'è già.
#
# Cosa fa, in ordine:
#   1. controlla che Claude Code sia installato e collegato al tuo piano (se manca, ti dice dove prenderlo e si ferma)
#   2. controlla Node.js 24 o più recente, Git e pnpm (se manca qualcosa ti dice quale comando winget lanciare e
#      si ferma: non installa niente da solo)
#   3. scarica HQ Lab da ${COLLEGA_REPO_URL} nella cartella hq-lab del tuo utente (o la aggiorna)
#   4. scrive i valori PUBBLICI di collegamento in hq-lab\.env.local, lasciando le altre righe com'erano
#   5. installa le dipendenze del computer di HQ Lab (pnpm install --frozen-lockfile)
#   6. ti fa entrare con Google nel browser (pnpm hq:computer login) e, se il Capo ha configurato Google Drive per
#      la tua agenzia, ti chiede se vuoi collegarlo adesso (il client Google lo chiede il computer a HQ: non e' in
#      questo script)
#   7. fa partire il computer all'accensione di Windows con una piccola icona in basso a destra (scripts\windows\hq-tray.ps1
#      del repository, collegamento in Esecuzione automatica, nessuna finestra, registro in
#      %LOCALAPPDATA%\hq-lab\computer.log) e lo avvia subito; dall'icona lo chiudi quando vuoi (Esci)
#
# Non chiede e non stampa mai password, token o chiavi. Non tocca le credenziali di Claude.
# Non serve essere amministratore: anzi, in una finestra da amministratore si ferma.
# =====================================================================

& {
  $ErrorActionPreference = 'Stop'
  $HqSupabaseUrl = ${q(input.supabaseUrl)}
  $HqAnonKey = ${q(input.anonKey)}
  $HqAppUrl = ${q(input.appUrl)}
  $HqAgenzia = ${q(agenzia ?? '')}
  $RepoUrl = ${q(COLLEGA_REPO_URL)}
  $ClaudeDocs = ${q(CLAUDE_CODE_DOCS_URL)}

  $savedPath = $env:Path
  $savedGit = $env:GIT_TERMINAL_PROMPT
  $savedCorepack = $env:COREPACK_ENABLE_DOWNLOAD_PROMPT

  function Write-Step { param([string]$Text) Write-Host ''; Write-Host $Text -ForegroundColor Cyan }
  function Write-Ok { param([string]$Text) Write-Host ('  ok  ' + $Text) -ForegroundColor Green }
  function Write-Note { param([string]$Text) Write-Host ('  !   ' + $Text) -ForegroundColor Yellow }
  function Stop-Collega { param([string]$Text) throw $Text }

  # Esegue un programma e ne restituisce codice e testo (senza stamparli): per i controlli.
  function Get-NativeText {
    param([string]$File, [string[]]$Arguments)
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      $text = (& $File @Arguments 2>&1 | Out-String)
      return @{ Code = $LASTEXITCODE; Text = $text }
    } catch {
      return @{ Code = 1; Text = '' }
    } finally {
      $ErrorActionPreference = $old
    }
  }

  # Esegue un programma mostrando il suo output (e lasciandogli la tastiera): per i passi lunghi e interattivi.
  function Invoke-Visible {
    param([string]$File, [string]$ArgumentLine, [string]$WorkDir)
    $p = Start-Process -FilePath $File -ArgumentList $ArgumentLine -WorkingDirectory $WorkDir -NoNewWindow -Wait -PassThru
    $null = $p.Handle
    return $p.ExitCode
  }

  function Invoke-Pnpm {
    param([string]$ArgumentLine, [switch]$Quiet)
    $inner = '"' + $PnpmPath + '" ' + $ArgumentLine
    if ($Quiet) { $inner = $inner + ' >nul 2>&1' }
    return (Invoke-Visible -File $env:ComSpec -ArgumentLine ('/d /s /c "' + $inner + '"') -WorkDir $Repo)
  }

  function Set-EnvLines {
    param([string]$Path, $Values)
    $lines = @()
    if (Test-Path -LiteralPath $Path) { $lines = @(Get-Content -LiteralPath $Path -Encoding UTF8) }
    $done = @{}
    $out = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
      $m = [regex]::Match($line, '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=')
      if ($m.Success -and $Values.Contains($m.Groups[1].Value)) {
        $k = $m.Groups[1].Value
        if (-not $done.ContainsKey($k)) { $out.Add($k + '=' + $Values[$k]); $done[$k] = $true }
      } else {
        $out.Add([string]$line)
      }
    }
    foreach ($k in $Values.Keys) {
      if (-not $done.ContainsKey($k)) { $out.Add($k + '=' + $Values[$k]) }
    }
    $nl = [string][char]10
    [System.IO.File]::WriteAllText($Path, (($out -join $nl) + $nl), (New-Object System.Text.UTF8Encoding $false))
  }

  function Write-TextFile {
    param([string]$Path, [string]$Text, [bool]$Crlf)
    $t = $Text -replace "\r?\n", [string][char]10
    if ($Crlf) { $t = $t -replace "\n", ([string][char]13 + [string][char]10) }
    [System.IO.File]::WriteAllText($Path, $t, (New-Object System.Text.UTF8Encoding $false))
  }

  # Ferma il computer avviato da questo programma (l'icona di HQ Lab e il vecchio avvio con avvia-computer.cmd) con tutto
  # l'albero dei suoi processi. Non tocca un pnpm hq:computer lanciato a mano: cerca solo questi percorsi precisi.
  function Stop-HqComputer {
    param([string[]]$Patterns)
    $ErrorActionPreference = 'Continue'
    $found = @(Get-CimInstance Win32_Process | Where-Object {
      $cl = $_.CommandLine
      $hit = $false
      if ($cl -and ($_.ProcessId -ne $PID)) {
        foreach ($pat in $Patterns) { if ($cl.IndexOf($pat, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) { $hit = $true } }
      }
      $hit
    })
    foreach ($p in $found) { & taskkill /PID $p.ProcessId /T /F 2>&1 | Out-Null }
    return $found.Count
  }

  try {
    Write-Host ''
    Write-Host 'HQ Lab: collego questo computer' -ForegroundColor Cyan

    if ($env:OS -ne 'Windows_NT') { Stop-Collega 'Questo comando è per Windows.' }
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($isAdmin) {
      Stop-Collega 'Questa finestra di PowerShell è aperta come amministratore. Chiudila, apri PowerShell normale (menu Start, scrivi PowerShell, Invio) e incolla di nuovo il comando.'
    }

    # ---------------------------------------------------------------- 1. Claude Code
    Write-Step '1/7  Claude Code'
    $ClaudePath = $null
    $ClaudeInPath = $false
    $found = Get-Command claude -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) {
      $ClaudePath = $found.Source
      $ClaudeInPath = $true
    } else {
      $guesses = @(
        (Join-Path $env:USERPROFILE '.local\bin\claude.exe'),
        (Join-Path $env:APPDATA 'npm\claude.cmd'),
        (Join-Path $env:LOCALAPPDATA 'Programs\claude\claude.exe')
      )
      foreach ($g in $guesses) { if (-not $ClaudePath -and (Test-Path -LiteralPath $g)) { $ClaudePath = $g } }
    }
    $claudeVersion = $null
    if ($ClaudePath) { $claudeVersion = Get-NativeText $ClaudePath @('--version') }
    if (-not $ClaudePath -or $claudeVersion.Code -ne 0) {
      Write-Host ''
      Write-Host '  Claude Code non è installato su questo computer (o non risponde).' -ForegroundColor Yellow
      Write-Host '  Gli agenti di HQ Lab lavorano con il tuo Claude Code: installalo e collegalo al tuo piano da qui:'
      Write-Host ('  ' + $ClaudeDocs)
      Stop-Collega 'Dopo aver installato Claude Code e fatto l''accesso, incolla di nuovo lo stesso comando.'
    }
    $versionLine = ($claudeVersion.Text -split "\r?\n" | Where-Object { $_.Trim() } | Select-Object -First 1)
    Write-Ok ('Claude Code trovato: ' + ([string]$versionLine).Trim())
    $auth = Get-NativeText $ClaudePath @('auth', 'status')
    if ($auth.Text -match 'loggedIn"?\s*[:=]\s*true') {
      Write-Ok 'Claude Code è collegato al tuo piano.'
    } elseif ($auth.Text -match 'loggedIn"?\s*[:=]\s*false') {
      Stop-Collega 'Claude Code non è ancora collegato al tuo piano. Apri una finestra di PowerShell, scrivi claude, fai l''accesso, poi incolla di nuovo il comando.'
    } else {
      Write-Note 'Non riesco a controllare se Claude Code è collegato (versione vecchia?). Se non lo hai ancora fatto, scrivi claude e fai l''accesso.'
    }

    # ---------------------------------------------------------------- 2. Node, Git, pnpm
    Write-Step '2/7  Node.js, Git e pnpm'
    $nodeOk = $false
    $nodeInfo = Get-NativeText 'node' @('--version')
    if ($nodeInfo.Code -eq 0 -and $nodeInfo.Text -match 'v(\d+)\.') { $nodeOk = ([int]$Matches[1] -ge 24) }
    $gitInfo = Get-NativeText 'git' @('--version')
    $gitOk = ($gitInfo.Code -eq 0)
    $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
    $HqBin = Join-Path $env:LOCALAPPDATA 'hq-lab\bin'
    $pnpmCmd = Get-Command pnpm -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $pnpmCmd -and $nodeOk) {
      New-Item -ItemType Directory -Force -Path $HqBin | Out-Null
      $null = Get-NativeText 'corepack' @('enable', '--install-directory', $HqBin)
      $env:Path = $HqBin + ';' + $env:Path
      $pnpmCmd = Get-Command pnpm -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    }
    $missing = New-Object System.Collections.Generic.List[string]
    if (-not $nodeOk) { $missing.Add('Node.js 24 o più recente:   winget install OpenJS.NodeJS.LTS') }
    if (-not $gitOk) { $missing.Add('Git:                          winget install Git.Git') }
    if ($nodeOk -and -not $pnpmCmd) { $missing.Add('pnpm:                         winget install pnpm.pnpm') }
    if ($missing.Count -gt 0) {
      Write-Host ''
      Write-Host '  Prima di continuare serve installare:' -ForegroundColor Yellow
      foreach ($line in $missing) { Write-Host ('    ' + $line) }
      if (-not $nodeOk) { Write-Host '  (pnpm si attiva da solo con Node.js: non serve installarlo a parte.)' }
      Stop-Collega 'Installa quello che manca, chiudi e riapri PowerShell (normale, non amministratore) e incolla di nuovo lo stesso comando. Non ho installato niente da solo.'
    }
    $PnpmPath = $pnpmCmd.Source
    $GitPath = (Get-Command git -CommandType Application | Select-Object -First 1).Source
    Write-Ok ('Node.js ' + $nodeInfo.Text.Trim() + ', ' + $gitInfo.Text.Trim() + ', pnpm pronto.')

    # ---------------------------------------------------------------- 3. HQ Lab
    Write-Step '3/7  HQ Lab sul tuo computer'
    $Repo = Join-Path $env:USERPROFILE 'hq-lab'
    $env:GIT_TERMINAL_PROMPT = '0'
    if (Test-Path -LiteralPath $Repo) {
      $origin = Get-NativeText $GitPath @('-C', $Repo, 'remote', 'get-url', 'origin')
      $have = (($origin.Text.Trim()) -replace '\.git$', '').TrimEnd('/').ToLowerInvariant()
      $want = $RepoUrl.TrimEnd('/').ToLowerInvariant()
      if ($origin.Code -ne 0 -or $have -ne $want) {
        Stop-Collega ('La cartella ' + $Repo + ' esiste già e non è HQ Lab. Spostala o rinominala, poi incolla di nuovo il comando.')
      }
      $code = Invoke-Visible -File $GitPath -ArgumentLine ('-C "' + $Repo + '" pull --ff-only') -WorkDir $env:USERPROFILE
      if ($code -ne 0) {
        Stop-Collega ('Non riesco ad aggiornare ' + $Repo + ' (forse ci sono modifiche fatte a mano in quella cartella). Non ho cambiato niente.')
      }
      Write-Ok 'HQ Lab aggiornato.'
    } else {
      $code = Invoke-Visible -File $GitPath -ArgumentLine ('clone --depth 1 ' + $RepoUrl + ' "' + $Repo + '"') -WorkDir $env:USERPROFILE
      if ($code -ne 0) { Stop-Collega 'Non riesco a scaricare HQ Lab: controlla la connessione e incolla di nuovo il comando.' }
      Write-Ok ('HQ Lab scaricato in ' + $Repo)
    }

    # ---------------------------------------------------------------- 4. .env.local
    Write-Step '4/7  Impostazioni di collegamento'
    $values = [ordered]@{
      SUPABASE_URL      = $HqSupabaseUrl
      SUPABASE_ANON_KEY = $HqAnonKey
      HQ_APP_URL        = $HqAppUrl
    }
    if ($ClaudePath -and -not $ClaudeInPath -and -not $ClaudePath.Contains("'")) { $values['HQ_CLAUDE_BIN'] = "'" + $ClaudePath + "'" }
    Set-EnvLines -Path (Join-Path $Repo '.env.local') -Values $values
    Write-Ok ('Scritto ' + (Join-Path $Repo '.env.local') + ' (solo valori pubblici; le altre righe sono rimaste come prima).')

    # ---------------------------------------------------------------- 5. dipendenze
    Write-Step '5/7  Dipendenze del computer di HQ Lab (la prima volta ci vuole qualche minuto)'
    $code = Invoke-Pnpm 'install --frozen-lockfile --filter @hq/runtime...'
    if ($code -ne 0) { Stop-Collega 'pnpm install non è riuscito: leggi il messaggio qui sopra e incolla di nuovo il comando.' }
    Write-Ok 'Dipendenze installate.'

    # ---------------------------------------------------------------- 6. accesso con Google
    Write-Step '6/7  Accesso con Google'
    $alreadyIn = ((Invoke-Pnpm 'hq:computer status' -Quiet) -eq 0)
    if ($HqAgenzia -ne '') {
      if ($alreadyIn) {
        Write-Ok 'Questo computer è già collegato: abilito l''agenzia.'
        $code = Invoke-Pnpm ('hq:computer abilita ' + $HqAgenzia)
      } else {
        Write-Host '  Si apre il browser: entra con lo stesso account Google con cui entri in HQ Lab.'
        $code = Invoke-Pnpm ('hq:computer login --agenzia ' + $HqAgenzia)
      }
    } elseif ($alreadyIn) {
      Write-Ok 'Questo computer è già collegato. Queste sono le tue agenzie:'
      $code = Invoke-Pnpm 'hq:computer agenzie'
    } else {
      Write-Host '  Si apre il browser: entra con lo stesso account Google con cui entri in HQ Lab.'
      $code = Invoke-Pnpm 'hq:computer login'
    }
    if ($code -eq 3) {
      # account senza agenzie (di solito era aperto un altro account Google nel browser): si toglie la sessione,
      # così al prossimo tentativo Google mostra di nuovo la scelta dell'account
      [void](Invoke-Pnpm 'hq:computer logout' -Quiet)
      Stop-Collega 'L''account Google con cui sei entrato non è in nessuna agenzia di HQ Lab. Incolla di nuovo il comando e, quando Google chiede l''account, scegli quello con cui entri nell''app (o chiedi al Capo di invitare questo indirizzo).'
    }
    if ($code -ne 0) { Stop-Collega 'L''accesso non è andato a buon fine. Incolla di nuovo il comando per riprovare.' }

    # Google Drive: il client Google dell'agenzia lo configura il Capo in HQ e lo chiede il computer (non e' in questo script)
    Push-Location -LiteralPath $Repo
    try {
      $driveState = Get-NativeText 'node' @('packages/runtime/src/computer/cli.ts', 'drive', 'stato', '--per-script')
    } finally {
      Pop-Location
    }
    $driveLines = @($driveState.Text -split "\r?\n" | Where-Object { $_ -like 'hq-drive|*' })
    if ($driveState.Code -ne 0 -or $driveLines.Count -eq 0) {
      Write-Note 'Non riesco a controllare Google Drive adesso. Lo colleghi dopo con: pnpm hq:computer drive login --agenzia <agenzia> (dalla cartella hq-lab).'
    }
    foreach ($driveLine in $driveLines) {
      $f = $driveLine.Trim().Split('|')
      if ($f.Count -lt 5) { continue }
      $driveSlug = $f[1]
      $driveName = $f[2]
      if ($driveSlug -notmatch '^[a-z0-9-]{1,60}$') { continue }
      if ($f[4] -eq 'collegato') {
        Write-Ok ('Google Drive di ' + $driveName + ' è già collegato.')
      } elseif ($f[3] -ne 'si') {
        Write-Note ('Google Drive di ' + $driveName + ': il Capo non l''ha ancora configurato (Impostazioni in HQ Lab). Quando lo ha fatto: pnpm hq:computer drive login --agenzia ' + $driveSlug)
      } else {
        $answer = Read-Host ('Collegare Google Drive per ' + $driveName + ' adesso? (S/N)')
        if ($answer -match '^\s*[sSyY]') {
          Write-Host '  Si apre il browser: scegli l''account Google di QUELL''agenzia.'
          $driveCode = Invoke-Pnpm ('hq:computer drive login --agenzia ' + $driveSlug)
          if ($driveCode -eq 0) { Write-Ok ('Google Drive collegato per ' + $driveName + '.') }
          else { Write-Note ('Google Drive non è stato collegato. Riprova quando vuoi: pnpm hq:computer drive login --agenzia ' + $driveSlug) }
        } else {
          Write-Note ('Va bene. Quando vuoi: pnpm hq:computer drive login --agenzia ' + $driveSlug + ' (dalla cartella hq-lab).')
        }
      }
    }

    # ---------------------------------------------------------------- 7. partenza automatica
    Write-Step '7/7  Partenza automatica del computer, con l''icona in basso a destra'
    $Data = Join-Path $env:LOCALAPPDATA 'hq-lab'
    New-Item -ItemType Directory -Force -Path $Data | Out-Null
    $TrayPs1 = Join-Path $Repo 'scripts\windows\hq-tray.ps1'
    if (-not (Test-Path -LiteralPath $TrayPs1)) {
      Stop-Collega ('Non trovo ' + $TrayPs1 + ': il repository scaricato è troppo vecchio. Incolla di nuovo il comando.')
    }
    $PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $TrayArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $TrayPs1 + '"'
    $OldCmd = Join-Path $Data 'avvia-computer.cmd'
    $OldVbs = Join-Path $Data 'avvia-computer.vbs'
    $StopPs1 = Join-Path $Data 'ferma-computer.ps1'
    $StopCmd = Join-Path $Data 'ferma-computer.cmd'
    $LogPath = Join-Path $Data 'computer.log'

    $stopPs1Text = @'
# HQ Lab: chiude l'icona di HQ Lab e il computer (con tutti i suoi processi). Non tocca altre copie di HQ Lab.
$trayPs1 = Join-Path $env:USERPROFILE 'hq-lab\scripts\windows\hq-tray.ps1'
$oldCmd = Join-Path $PSScriptRoot 'avvia-computer.cmd'
$found = @(Get-CimInstance Win32_Process | Where-Object {
  $cl = $_.CommandLine
  $cl -and ($_.ProcessId -ne $PID) -and (($cl.IndexOf($trayPs1, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) -or ($cl.IndexOf($oldCmd, [System.StringComparison]::OrdinalIgnoreCase) -ge 0))
})
foreach ($p in $found) { & taskkill /PID $p.ProcessId /T /F 2>&1 | Out-Null }
if ($found.Count -gt 0) { Write-Host 'HQ Lab fermato. Riparte al prossimo avvio di Windows (o dal collegamento Esecuzione automatica).' } else { Write-Host 'HQ Lab non era acceso.' }
'@
    $stopCmdText = @'
@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ferma-computer.ps1"
pause
'@
    # prima di avviare il nuovo si ferma quello vecchio avviato da questo script (icona o vecchio avvio nascosto)
    $null = Stop-HqComputer -Patterns @($TrayPs1, $OldCmd)
    # i file del vecchio avvio non servono più: l'avvio passa tutto dall'icona (se non ci sono, nessun errore)
    Remove-Item -LiteralPath $OldCmd -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $OldVbs -Force -ErrorAction SilentlyContinue
    Write-TextFile -Path $StopPs1 -Text $stopPs1Text -Crlf $true
    Write-TextFile -Path $StopCmd -Text $stopCmdText -Crlf $true

    $startupDir = [Environment]::GetFolderPath('Startup')
    $LnkPath = Join-Path $startupDir 'HQ Lab - computer.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($LnkPath)
    $lnk.TargetPath = $PowerShellExe
    $lnk.Arguments = $TrayArgs
    $lnk.WorkingDirectory = $Repo
    $lnk.WindowStyle = 7
    $icoPath = Join-Path $Repo 'scripts\windows\hq-lab.ico'
    if (Test-Path -LiteralPath $icoPath) { $lnk.IconLocation = $icoPath }
    $lnk.Description = 'Avvia HQ Lab (icona in basso a destra).'
    $lnk.Save()
    Write-Ok ('Collegamento creato (o aggiornato) in Esecuzione automatica: ' + $LnkPath)

    Start-Process -FilePath $PowerShellExe -ArgumentList $TrayArgs -WindowStyle Hidden
    Start-Sleep -Seconds 6
    $running = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and ($_.CommandLine.IndexOf($TrayPs1, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) }).Count
    if ($running -gt 0) {
      Write-Ok 'HQ Lab è acceso: trovi l''icona in basso a destra (se non la vedi, clicca la freccia ^ accanto all''orologio).'
    } else {
      Write-Note ('Non vedo HQ Lab acceso: guarda il registro ' + $LogPath + ' per capire perché.')
    }

    # ---------------------------------------------------------------- riepilogo
    Write-Host ''
    Write-Host 'Fatto. Ecco cosa ho fatto sul tuo computer:' -ForegroundColor Green
    Write-Host ('  - HQ Lab è nella cartella ' + $Repo)
    Write-Host ('  - le impostazioni pubbliche sono in ' + (Join-Path $Repo '.env.local'))
    Write-Host '  - sei entrato con Google (la sessione sta nel portachiavi di Windows, non in un file)'
    Write-Host '  - Google Drive si collega per agenzia, solo se il Capo lo ha configurato; i token restano nel portachiavi di Windows'
    Write-Host ('  - il computer parte da solo quando accendi Windows, con una piccola icona in basso a destra; il registro è ' + $LogPath)
    Write-Host ''
    Write-Host 'Come fermarlo o toglierlo:' -ForegroundColor Cyan
    Write-Host '  - dall''icona in basso a destra: clic destro, Esci (ferma il computer e toglie l''icona)'
    Write-Host ('  - se non vedi l''icona: doppio clic su ' + $StopCmd)
    Write-Host '  - non farlo partire più all''accensione: dall''icona togli la spunta a "Avvia all''accensione del PC"'
    Write-Host ('  - uscire da HQ Lab su questo computer: dalla cartella ' + $Repo + ' lancia pnpm hq:computer logout')
    Write-Host '  - aggiornare: incolla di nuovo lo stesso comando'
    Write-Host ''
    Write-Host 'Trovi HQ Lab nell''icona in basso a destra; da lì puoi chiuderlo quando vuoi.'
    Write-Host 'Torna su HQ Lab: tra un minuto la pagina Collega Claude ti mostra il computer collegato.'
  } catch {
    Write-Host ''
    Write-Host ('Mi fermo qui: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Quando hai sistemato, incolla di nuovo lo stesso comando: riparte da dove serve.'
  } finally {
    $env:Path = $savedPath
    $env:GIT_TERMINAL_PROMPT = $savedGit
    $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = $savedCorepack
  }
}
`;
}

// ------------------------------------------------------------------ risposta della route

export interface CollegaEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
  HQ_APP_URL?: string;
}

export interface CollegaResponse {
  status: number;
  body: string;
}

/** Corpo "innocuo": commenti per chi lo legge, e se qualcuno lo incolla comunque in PowerShell non fa niente. */
const notice = (lines: string[]): string => `${lines.map((l) => `# ${l}`).join('\n')}\n`;

/**
 * Cosa risponde `GET /collega.ps1`. Parte solo dai tre valori pubblici; una chiave segreta o una configurazione
 * incompleta danno 500 con un messaggio chiaro e MAI il valore. Senza Supabase (locale o simulazione) risponde 200
 * con uno script che spiega che serve l'indirizzo di produzione e non fa altro.
 */
export function collegaScriptResponse(env: CollegaEnv, agenziaParam: string | null): CollegaResponse {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url && !key) {
    return {
      status: 200,
      body: `# HQ Lab (prova)
# Questo HQ Lab gira in modalità prova, senza un progetto Supabase collegato: qui non c'è niente da collegare.
# Per collegare il tuo computer usa il comando che trovi nella pagina "Collega Claude" dell'indirizzo di produzione.
Write-Host 'HQ Lab è in modalità prova: usa il comando dell''indirizzo di produzione per collegare il tuo computer.'
`,
    };
  }
  if (!url || !key)
    return {
      status: 500,
      body: notice([
        'HQ Lab: configurazione incompleta.',
        'Servono sia NEXT_PUBLIC_SUPABASE_URL sia NEXT_PUBLIC_SUPABASE_ANON_KEY (chiave pubblica).',
        'Chi gestisce HQ Lab deve sistemare le variabili del progetto.',
      ]),
    };
  if (looksLikeServiceRoleKey(key))
    return {
      status: 500,
      body: notice([
        'HQ Lab: rifiutato.',
        'La chiave configurata come pubblica è in realtà una chiave segreta (service role o sb_secret_).',
        'Non la servo a nessuno. Chi gestisce HQ Lab deve mettere la chiave publishable e ruotare quella segreta.',
      ]),
    };
  const supabaseUrl = safeOrigin(url);
  const appUrl = safeOrigin(env.HQ_APP_URL);
  if (!supabaseUrl || !appUrl || !/^[A-Za-z0-9._-]{10,}$/.test(key))
    return {
      status: 500,
      body: notice([
        'HQ Lab: configurazione non valida.',
        'Servono NEXT_PUBLIC_SUPABASE_URL e HQ_APP_URL (https), e una chiave pubblica NEXT_PUBLIC_SUPABASE_ANON_KEY.',
        'Chi gestisce HQ Lab deve sistemare le variabili del progetto.',
      ]),
    };
  return {
    status: 200,
    body: buildCollegaScript({ supabaseUrl, anonKey: key, appUrl, agenzia: parseAgenziaSlug(agenziaParam) }),
  };
}
