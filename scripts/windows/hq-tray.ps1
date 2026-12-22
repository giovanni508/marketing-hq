# =====================================================================
# HQ Lab: il computer di HQ Lab con un'icona in basso a destra (area di notifica di Windows).
#
# Fa partire il computer (node packages\runtime\src\computer\cli.ts, nella cartella del repository), senza finestra,
# con l'output nel registro %LOCALAPPDATA%\hq-lab\computer.log; lo tiene d'occhio e, se si ferma da solo, lo riavvia
# con attese crescenti (5, 15, 30, 60, 120 secondi; poi resta fermo e te lo dice). Dall'icona lo chiudi quando vuoi:
# clic destro, Esci (ferma il computer e tutti i suoi processi e toglie l'icona).
#
# Lo lancia il comando Collega Claude (e il collegamento in Esecuzione automatica) cosi':
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<repository>\scripts\windows\hq-tray.ps1"
# Sta nel repository: si aggiorna con git pull. Solo Windows PowerShell 5.1, senza installare niente e senza amministratore.
#
# "Aggiorna i connettori" (menu): l'icona non parla con il database. Crea il file %LOCALAPPDATA%\hq-lab\aggiorna-connettori
# (vuoto) e il computer, che lo guarda ogni 10 secondi, lo cancella e rifa' subito il controllo dei connettori in tutte
# le agenzie attive. Il percorso arriva al computer con la variabile HQ_REFRESH_SIGNAL_FILE (nessun dato, nessun segreto).
#
# Non legge e non stampa token o chiavi (dal file .env.local legge solo HQ_APP_URL, per aprire l'app) e non tocca le
# credenziali di Claude. Il file e' salvato in UTF-8 con BOM: serve a PowerShell 5.1 per leggere le lettere accentate.
#
# Parametri (tutti facoltativi; i primi tre servono a provare lo script senza toccare il PC vero):
#   -Repo <cartella>        cartella del repository (di default quella che contiene scripts\windows)
#   -DataDir <cartella>     dove stanno registro e file di lavoro (di default %LOCALAPPDATA%\hq-lab)
#   -StartupDir <cartella>  cartella Esecuzione automatica (di default quella vera dell'utente)
#   -MutexName <nome>       nome del mutex che garantisce un'icona sola (di default Local\HqLabComputerTray)
#   -Command <comando>      SOLO PER PROVA: lancia questo comando (via cmd /c) al posto del computer di HQ Lab
#   -ProvaEsciDopo <sec>    SOLO PER PROVA: dopo tanti secondi preme da solo la voce Esci del menu
#   -ProvaStatoFile <file>  SOLO PER PROVA: scrive in questo file lo stato corrente (una riga, aggiornata ogni 2 secondi)
#   -ProvaAzioni <elenco>   SOLO PER PROVA: preme da solo le voci del menu, es. "riavvia@8;ferma@16;avvia@24;esci@32"
#                           (voce@secondi dall'avvio; voci: riavvia, ferma, avvia, aggiorna, esci)
#
# Menu: Ferma (spegne il computer, l'icona resta grigia e NON riparte da sola), Avvia (lo riaccende), Riavvia
# (ferma tutto l'albero dei processi, aspetta che sia davvero chiuso e riparte), Esci (chiude anche l'icona).
# =====================================================================
param(
  [string]$Repo = '',
  [string]$DataDir = '',
  [string]$StartupDir = '',
  [string]$MutexName = 'Local\HqLabComputerTray',
  [string]$Command = '',
  [int]$ProvaEsciDopo = 0,
  [string]$ProvaStatoFile = '',
  [string]$ProvaAzioni = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# ---------------------------------------------------------------- un'icona sola
$createdNew = $false
$script:Mutex = New-Object System.Threading.Mutex($true, $MutexName, [ref]$createdNew)
if (-not $createdNew) {
  $script:Mutex.Dispose()
  return
}

# ---------------------------------------------------------------- percorsi
if (-not $Repo) { $Repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path }
if (-not $DataDir) { $DataDir = Join-Path $env:LOCALAPPDATA 'hq-lab' }
if (-not $StartupDir) { $StartupDir = [Environment]::GetFolderPath('Startup') }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$LogPath = Join-Path $DataDir 'computer.log'
$SignalPath = Join-Path $DataDir 'aggiorna-connettori'
$TrayLogPath = Join-Path $DataDir 'icona.log'
$AccountPath = Join-Path $DataDir 'claude-account.txt'
$LnkPath = Join-Path $StartupDir 'HQ Lab - computer.lnk'
$TrayPs1 = Join-Path $PSScriptRoot 'hq-tray.ps1'
$PowerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$CliRel = 'packages\runtime\src\computer\cli.ts'
$NoAgencyExit = 3
$MaxLogBytes = 5000000
$Delays = @(5, 15, 30, 60, 120)

# ---------------------------------------------------------------- icone (una per stato, fatte una volta sola)
$IcoPath = $null
foreach ($c in @((Join-Path $PSScriptRoot 'hq-lab.ico'), (Join-Path $Repo 'apps\computer\build\icon.ico'), (Join-Path $Repo 'apps\computer\resources\icon.ico'))) {
  if (-not $IcoPath -and (Test-Path -LiteralPath $c)) { $IcoPath = $c }
}

function New-StateIcon {
  param($Color)
  $size = [System.Windows.Forms.SystemInformation]::SmallIconSize
  $w = $size.Width
  $h = $size.Height
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $drawn = $false
  if ($IcoPath) {
    try {
      $base = New-Object System.Drawing.Icon($IcoPath, $size)
      $g.DrawIcon($base, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)))
      $drawn = $true
    } catch { $drawn = $false }
  }
  if (-not $drawn) {
    $g.FillRectangle((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(241, 184, 85))), 1, 1, $w - 2, $h - 2)
  }
  $d = [int][Math]::Round($w * 0.5)
  $x = $w - $d
  $y = $h - $d
  $g.FillEllipse([System.Drawing.Brushes]::White, ($x - 1), ($y - 1), ($d + 1), ($d + 1))
  $g.FillEllipse((New-Object System.Drawing.SolidBrush($Color)), $x, $y, ($d - 1), ($d - 1))
  $g.Dispose()
  # l'icona creata dall'handle resta viva per tutta la durata del programma: sono 4 in tutto
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

$Icons = @{
  acceso       = New-StateIcon ([System.Drawing.Color]::FromArgb(46, 160, 67))
  riavvio      = New-StateIcon ([System.Drawing.Color]::FromArgb(240, 150, 0))
  fermo        = New-StateIcon ([System.Drawing.Color]::FromArgb(140, 140, 140))
  senzaagenzie = New-StateIcon ([System.Drawing.Color]::FromArgb(214, 48, 49))
}
$Icons['spento'] = $Icons['fermo']

# ---------------------------------------------------------------- stato
$script:State = 'riavvio'        # acceso | riavvio | fermo | senzaagenzie | spento (fermato da te dal menu)
$script:Phase = 'avvio'          # avvio (il computer sta partendo) | pronto
$script:Proc = $null
$script:Stopping = $false
$script:Attempts = 0
$script:NextStart = [DateTime]::MinValue
$script:StartedAt = [DateTime]::MinValue
$script:LogOffset = 0
$script:AgencyCount = -1
$script:AgencyNames = New-Object System.Collections.Generic.List[string]
$script:LastShown = ''
$script:StopReason = ''

# ---------------------------------------------------------------- registro
function Write-Log {
  param([string]$Text)
  try {
    $line = '[' + (Get-Date -Format 'dd/MM/yyyy HH:mm:ss') + '] ' + $Text + [Environment]::NewLine
    # il computer acceso tiene aperto il registro (redirezione di cmd): si scrive condividendo il file, altrimenti
    # le righe dell'icona andrebbero perse mentre il computer gira
    $bytes = (New-Object System.Text.UTF8Encoding $false).GetBytes($line)
    # sempre nel registro dell'icona (nessuno lo tiene aperto); nel registro del computer quando si può
    foreach ($target in @($TrayLogPath, $LogPath)) {
      try {
        $fs = New-Object System.IO.FileStream($target, [System.IO.FileMode]::Append, [System.IO.FileAccess]::Write, [System.IO.FileShare]::ReadWrite)
        try { $fs.Write($bytes, 0, $bytes.Length) } finally { $fs.Dispose() }
      } catch { }
    }
  } catch { }
}

function Rotate-Log {
  try {
    if ((Test-Path -LiteralPath $LogPath) -and ((Get-Item -LiteralPath $LogPath).Length -gt $MaxLogBytes)) {
      Move-Item -LiteralPath $LogPath -Destination ($LogPath + '.old') -Force
    }
  } catch { }
}

function Get-LogLength {
  try { if (Test-Path -LiteralPath $LogPath) { return (Get-Item -LiteralPath $LogPath).Length } } catch { }
  return 0
}

# Legge dal registro solo quello che il computer ha scritto dopo l'ultimo avvio.
function Read-NewLog {
  $text = ''
  try {
    $fs = New-Object System.IO.FileStream($LogPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
      $len = $fs.Length
      if ($len -lt $script:LogOffset) { $script:LogOffset = 0 }
      $from = [Math]::Max($script:LogOffset, $len - 65536)
      [void]$fs.Seek($from, [System.IO.SeekOrigin]::Begin)
      $sr = New-Object System.IO.StreamReader($fs, (New-Object System.Text.UTF8Encoding $false))
      $text = $sr.ReadToEnd()
    } finally { $fs.Dispose() }
  } catch { }
  return $text
}

function Update-FromLog {
  $text = Read-NewLog
  if (-not $text) { return }
  $m = [regex]::Match($text, 'Computer acceso per (\d+) agenzia')
  if ($m.Success) {
    $script:AgencyCount = [int]$m.Groups[1].Value
    $script:Phase = 'pronto'
  }
  foreach ($a in [regex]::Matches($text, 'agenzia (.+?): computer pronto \(')) {
    $name = $a.Groups[1].Value.Trim()
    if ($name -and -not $script:AgencyNames.Contains($name)) { $script:AgencyNames.Add($name) }
  }
}

# ---------------------------------------------------------------- il computer di HQ Lab
function Get-NodePath {
  $n = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($n) { return $n.Source }
  return $null
}

function Invoke-Taskkill {
  param([int]$ProcessId)
  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = (Join-Path $env:SystemRoot 'System32\taskkill.exe')
    $psi.Arguments = '/PID ' + $ProcessId + ' /T /F'
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    [void]$p.StandardOutput.ReadToEnd()
    [void]$p.StandardError.ReadToEnd()
    [void]$p.WaitForExit(15000)
  } catch { }
}

# Tutti i discendenti di un processo (figli, nipoti...), letti PRIMA di fermarlo: se taskkill /T non li prende tutti,
# si fermano uno per uno (altrimenti un node rimasto vivo tiene occupato il registro e il riavvio non riparte).
# Windows ridà presto i numeri dei processi chiusi, quindi un figlio vale solo se è nato dopo il padre. Senza questo
# controllo Riavvia potrebbe chiudere la finestra di "Passa a Claude Code": il cmd che l'ha aperta è già chiuso, e il
# suo numero può essere passato a un processo del computer.
function Get-Descendants {
  param([int]$RootId)
  $all = @()
  try { $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate -ErrorAction Stop) } catch { return @() }
  $born = @{}
  foreach ($p in $all) { $born[[int]$p.ProcessId] = $p.CreationDate }
  $out = New-Object System.Collections.Generic.List[object]
  $seen = New-Object System.Collections.Generic.HashSet[int]
  [void]$seen.Add($RootId)
  $queue = New-Object System.Collections.Generic.Queue[int]
  $queue.Enqueue($RootId)
  while ($queue.Count -gt 0) {
    $cur = $queue.Dequeue()
    foreach ($p in $all) {
      if ([int]$p.ParentProcessId -eq $cur -and $p.CreationDate -ge $born[$cur] -and $seen.Add([int]$p.ProcessId)) {
        $out.Add([pscustomobject]@{ Id = [int]$p.ProcessId; Born = $p.CreationDate })
        $queue.Enqueue([int]$p.ProcessId)
      }
    }
  }
  return $out.ToArray()
}

# Ancora lo stesso processo, non un altro a cui Windows ha ridato il numero.
function Test-SameProcess {
  param($Kid)
  $p = Get-Process -Id $Kid.Id -ErrorAction SilentlyContinue
  if (-not $p) { return $false }
  try { return [Math]::Abs(($p.StartTime - $Kid.Born).TotalSeconds) -lt 1 } catch { return $false }
}

# Ferma il computer e tutto l'albero dei suoi processi (cmd, node, claude...) e aspetta che siano davvero chiusi.
function Stop-HqComputer {
  if (-not $script:Proc) { return }
  $id = $script:Proc.Id
  $kids = @(Get-Descendants -RootId $id)
  Invoke-Taskkill -ProcessId $id
  try { [void]$script:Proc.WaitForExit(5000) } catch { }
  foreach ($k in $kids) {
    if (Test-SameProcess $k) { Stop-Process -Id $k.Id -Force -ErrorAction SilentlyContinue }
  }
  $until = (Get-Date).AddSeconds(10)
  while ((Get-Date) -lt $until) {
    $alive = @($kids | Where-Object { Test-SameProcess $_ })
    if ($alive.Count -eq 0) { break }
    Start-Sleep -Milliseconds 250
  }
}

function Start-HqComputer {
  $script:Phase = 'avvio'
  $script:AgencyCount = -1
  $script:AgencyNames.Clear()
  Rotate-Log
  if ($Command) {
    $inner = $Command
  } else {
    $node = Get-NodePath
    if (-not $node) {
      Write-Log '[tray] Node.js non trovato: il computer non può partire. Rilancia il comando Collega Claude.'
      $script:State = 'fermo'
      $script:StopReason = 'Node.js non trovato: rifai il comando Collega Claude'
      return
    }
    if (-not (Test-Path -LiteralPath (Join-Path $Repo $CliRel))) {
      Write-Log '[tray] il programma del computer non si trova nella cartella di HQ Lab.'
      $script:State = 'fermo'
      $script:StopReason = 'Programma non trovato: rifai il comando Collega Claude'
      return
    }
    $inner = '"' + $node + '" ' + $CliRel
  }
  Write-Log '[tray] avvio del computer'
  $script:LogOffset = Get-LogLength
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $env:ComSpec
  $psi.Arguments = '/d /s /c "' + $inner + ' >> "' + $LogPath + '" 2>&1"'
  $psi.WorkingDirectory = $Repo
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.EnvironmentVariables['Path'] = (Join-Path $DataDir 'bin') + ';' + $env:Path
  $psi.EnvironmentVariables['HQ_REFRESH_SIGNAL_FILE'] = $SignalPath
  $psi.EnvironmentVariables['HQ_ACCOUNT_STATE_FILE'] = $AccountPath
  try {
    $script:Proc = [System.Diagnostics.Process]::Start($psi)
    $script:StartedAt = Get-Date
    $script:State = 'acceso'
  } catch {
    Write-Log ('[tray] non riesco ad avviare il computer: ' + $_.Exception.Message)
    $script:Proc = $null
    Register-Exit -Code 1
  }
}

# Il computer si e' fermato da solo: riavvio con attese crescenti, a meno che manchi l'agenzia (codice 3).
function Register-Exit {
  param([int]$Code)
  Write-Log ('[tray] computer fermo (codice ' + $Code + ')')
  $script:Proc = $null
  if ($Code -eq $NoAgencyExit) {
    $script:State = 'senzaagenzie'
    $script:Notify.ShowBalloonTip(8000, 'HQ Lab', "Entra con l'account giusto: rifai il comando Collega Claude.", [System.Windows.Forms.ToolTipIcon]::Warning)
    return
  }
  if (((Get-Date) - $script:StartedAt).TotalSeconds -gt 120) { $script:Attempts = 0 }
  $script:Attempts++
  if ($script:Attempts -gt $Delays.Count) {
    $script:State = 'fermo'
    $script:StopReason = 'Si è fermato più volte: guarda il registro'
    $script:Notify.ShowBalloonTip(8000, 'HQ Lab', "Il computer di HQ Lab si è fermato e non riparte. Apri il registro dall'icona per vedere perché.", [System.Windows.Forms.ToolTipIcon]::Warning)
    return
  }
  $script:State = 'riavvio'
  $script:NextStart = (Get-Date).AddSeconds($Delays[$script:Attempts - 1])
}

function Restart-ByHand {
  Write-Log '[tray] riavvio richiesto dal menu'
  $script:Stopping = $true
  try { Stop-HqComputer } finally { $script:Stopping = $false }
  $script:Proc = $null
  $script:Attempts = 0
  $script:StopReason = ''
  Start-HqComputer
  Update-Ui
  $script:Notify.ShowBalloonTip(3000, 'HQ Lab', 'Riavvio del computer di HQ Lab', [System.Windows.Forms.ToolTipIcon]::Info)
}

# Ferma dal menu: il computer si spegne, l'icona resta (grigia) e non riparte da sola finché non premi Avvia.
function Stop-ByHand {
  Write-Log '[tray] fermato dal menu (Ferma)'
  $script:Stopping = $true
  try { Stop-HqComputer } finally { $script:Stopping = $false }
  $script:Proc = $null
  $script:Attempts = 0
  $script:StopReason = ''
  $script:State = 'spento'
  Update-Ui
  $script:Notify.ShowBalloonTip(3000, 'HQ Lab', 'Computer di HQ Lab fermato: gli agenti non lavorano su questo PC. Avvia per riaccenderlo.', [System.Windows.Forms.ToolTipIcon]::Info)
}

function Start-ByHand {
  if ($script:Proc -and -not $script:Proc.HasExited) { return }
  Write-Log '[tray] avvio richiesto dal menu (Avvia)'
  $script:Proc = $null
  $script:Attempts = 0
  $script:StopReason = ''
  Start-HqComputer
  Update-Ui
}

# Chiede al computer di rifare subito il controllo dei connettori: crea il file segnale, lo cancella il computer.
function Request-ConnectorRefresh {
  if ($script:State -ne 'acceso' -or $script:Phase -ne 'pronto') {
    Write-Log '[tray] aggiornamento dei connettori non richiesto: il computer non è ancora acceso'
    $script:Notify.ShowBalloonTip(4000, 'HQ Lab', 'Il computer di HQ Lab non è ancora acceso: riprova tra qualche secondo.', [System.Windows.Forms.ToolTipIcon]::Warning)
    return
  }
  [System.IO.File]::WriteAllText($SignalPath, '', (New-Object System.Text.UTF8Encoding $false))
  Write-Log '[tray] aggiornamento dei connettori richiesto dal menu'
  $script:Notify.ShowBalloonTip(4000, 'HQ Lab', 'Controllo dei connettori avviato', [System.Windows.Forms.ToolTipIcon]::Info)
}

# ---------------------------------------------------------------- avvio automatico
function Test-Autostart { return (Test-Path -LiteralPath $LnkPath) }

function Set-Autostart {
  param([bool]$On)
  if ($On) {
    New-Item -ItemType Directory -Force -Path $StartupDir | Out-Null
    $sh = New-Object -ComObject WScript.Shell
    $l = $sh.CreateShortcut($LnkPath)
    $l.TargetPath = $PowerShellExe
    $l.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $TrayPs1 + '"'
    $l.WorkingDirectory = $Repo
    $l.WindowStyle = 7
    if ($IcoPath) { $l.IconLocation = $IcoPath }
    $l.Description = 'Avvia HQ Lab (icona in basso a destra).'
    $l.Save()
  } else {
    Remove-Item -LiteralPath $LnkPath -Force -ErrorAction SilentlyContinue
  }
}

# ---------------------------------------------------------------- app
function Get-AppUrl {
  $envFile = Join-Path $Repo '.env.local'
  if (-not (Test-Path -LiteralPath $envFile)) { return $null }
  foreach ($line in (Get-Content -LiteralPath $envFile -Encoding UTF8)) {
    $m = [regex]::Match($line, '^\s*(?:export\s+)?HQ_APP_URL\s*=\s*(.*?)\s*$')
    if ($m.Success) {
      $v = $m.Groups[1].Value.Trim().Trim('"').Trim("'")
      if ($v -match '^https?://[^\s"<>]+$') { return $v }
    }
  }
  return $null
}

# Account Claude di questo PC (decisione 407): una riga che scrive il computer a ogni controllo dei connettori, per
# esempio "Claude: ada@studio.example (Pro)". Solo e-mail e piano: mai token. Se manca, la voce non si mostra.
function Get-ClaudeAccountLine {
  try {
    if (-not (Test-Path -LiteralPath $AccountPath)) { return '' }
    $line = [System.IO.File]::ReadAllText($AccountPath, (New-Object System.Text.UTF8Encoding $false))
    $line = ($line -replace '[\x00-\x1f\x7f]+', ' ').Trim()
    if (-not $line.StartsWith('Claude:')) { return '' }
    return (Limit-Text $line 90)
  } catch { return '' }
}

# ---------------------------------------------------------------- icona e menu
function Limit-Text {
  param([string]$Text, [int]$Max)
  if ($Text.Length -le $Max) { return $Text }
  return $Text.Substring(0, $Max - 3) + '...'
}

function Get-StatusTexts {
  # restituisce testo del menu, tooltip (al massimo 63 caratteri) e riga con le agenzie
  $names = ''
  if ($script:AgencyNames.Count -gt 0) { $names = ($script:AgencyNames -join ', ') }
  switch ($script:State) {
    'acceso' {
      if ($script:Phase -eq 'avvio') {
        return @{ Menu = 'HQ Lab: sto partendo...'; Tip = 'HQ Lab: sto partendo...'; Agencies = '' }
      }
      $n = $script:AgencyCount
      $what = 'acceso'
      if ($n -ge 0) { $what = 'acceso per ' + $n + ' ' + $(if ($n -eq 1) { 'agenzia' } else { 'agenzie' }) }
      $tip = 'HQ Lab: ' + $what
      if ($names -and $n -ne 0) { $tip = $tip + ': ' + $names }
      return @{ Menu = 'HQ Lab: ' + $what; Tip = (Limit-Text $tip 63); Agencies = $names }
    }
    'riavvio' {
      $sec = [int][Math]::Max(0, [Math]::Ceiling(($script:NextStart - (Get-Date)).TotalSeconds))
      $t = 'HQ Lab: si è fermato, riparto tra ' + $sec + ' s (tentativo ' + $script:Attempts + ' di ' + $Delays.Count + ')'
      return @{ Menu = $t; Tip = (Limit-Text ('HQ Lab: riavvio tra ' + $sec + ' s') 63); Agencies = '' }
    }
    'spento' {
      return @{ Menu = 'HQ Lab: fermato da te (Avvia per riaccenderlo)'; Tip = 'HQ Lab: fermato (Avvia dal menu per riaccenderlo)'; Agencies = '' }
    }
    'senzaagenzie' {
      return @{ Menu = "Entra con l'account giusto: rifai il comando Collega Claude"; Tip = (Limit-Text "HQ Lab: entra con l'account giusto (Collega Claude)" 63); Agencies = '' }
    }
    default {
      $why = 'fermo'
      if ($script:StopReason) { $why = 'fermo. ' + $script:StopReason }
      return @{ Menu = 'HQ Lab: ' + $why; Tip = (Limit-Text 'HQ Lab: fermo (apri il registro dal menu)' 63); Agencies = '' }
    }
  }
}

function Update-Ui {
  $t = Get-StatusTexts
  $key = $script:State + '|' + $t.Menu + '|' + $t.Tip + '|' + $t.Agencies
  if ($key -ne $script:LastShown) {
    $script:LastShown = $key
    $script:Notify.Icon = $Icons[$script:State]
    $script:Notify.Text = $t.Tip
    $script:MiStatus.Text = $t.Menu
    $script:MiAgencies.Text = 'Agenzie: ' + $t.Agencies
    $script:MiAgencies.Visible = [bool]$t.Agencies
  }
  if ($ProvaStatoFile) {
    try {
      $pidText = ''
      if ($script:Proc) { $pidText = [string]$script:Proc.Id }
      $line = $script:State + '|' + $t.Tip + '|visibile=' + $script:Notify.Visible + '|pid=' + $pidText + '|avvioauto=' + (Test-Autostart) + '|ora=' + (Get-Date -Format 'HH:mm:ss')
      [System.IO.File]::WriteAllText($ProvaStatoFile, $line, (New-Object System.Text.UTF8Encoding $false))
    } catch { }
  }
}

function Invoke-Tick {
  try {
    if ($script:Stopping) { return }
    if ($script:Proc) {
      if ($script:Proc.HasExited) {
        Register-Exit -Code $script:Proc.ExitCode
      } else {
        Update-FromLog
        if ($script:Attempts -gt 0 -and ((Get-Date) - $script:StartedAt).TotalSeconds -gt 120) { $script:Attempts = 0 }
      }
    } elseif ($script:State -eq 'riavvio' -and (Get-Date) -ge $script:NextStart) {
      Start-HqComputer
    }
    Update-Ui
  } catch {
    Write-Log ('[tray] errore: ' + $_.Exception.Message)
  }
}

function Exit-Tray {
  $script:Stopping = $true
  try { $script:Timer.Stop() } catch { }
  Stop-HqComputer
  Write-Log '[tray] chiuso dal menu (Esci)'
  try { $script:Notify.Visible = $false; $script:Notify.Dispose() } catch { }
  [System.Windows.Forms.Application]::ExitThread()
}

[System.Windows.Forms.Application]::EnableVisualStyles()
$script:Notify = New-Object System.Windows.Forms.NotifyIcon
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$script:MiStatus = New-Object System.Windows.Forms.ToolStripMenuItem('HQ Lab')
$script:MiStatus.Enabled = $false
$script:MiAgencies = New-Object System.Windows.Forms.ToolStripMenuItem('Agenzie')
$script:MiAgencies.Enabled = $false
$script:MiAgencies.Visible = $false
$script:MiClaude = New-Object System.Windows.Forms.ToolStripMenuItem('Claude')
$script:MiClaude.Enabled = $false
$script:MiClaude.Visible = $false
$script:MiSwitch = New-Object System.Windows.Forms.ToolStripMenuItem('Cambia account Claude...')
$miApp = New-Object System.Windows.Forms.ToolStripMenuItem('Apri HQ Lab')
$miLog = New-Object System.Windows.Forms.ToolStripMenuItem('Apri il registro')
$script:MiRefresh = New-Object System.Windows.Forms.ToolStripMenuItem('Aggiorna i connettori')
$miRestart = New-Object System.Windows.Forms.ToolStripMenuItem('Riavvia')
$script:MiStop = New-Object System.Windows.Forms.ToolStripMenuItem('Ferma il computer')
$script:MiStart = New-Object System.Windows.Forms.ToolStripMenuItem('Avvia il computer')
$script:MiAuto = New-Object System.Windows.Forms.ToolStripMenuItem("Avvia all'accensione del PC")
$script:MiExit = New-Object System.Windows.Forms.ToolStripMenuItem('Esci')
[void]$menu.Items.Add($script:MiStatus)
[void]$menu.Items.Add($script:MiAgencies)
[void]$menu.Items.Add($script:MiClaude)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($miApp)
[void]$menu.Items.Add($miLog)
[void]$menu.Items.Add($script:MiRefresh)
[void]$menu.Items.Add($script:MiSwitch)
[void]$menu.Items.Add($script:MiStart)
[void]$menu.Items.Add($script:MiStop)
[void]$menu.Items.Add($miRestart)
[void]$menu.Items.Add($script:MiAuto)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($script:MiExit)

$menu.Add_Opening({
  try {
    $script:MiAuto.Checked = (Test-Autostart)
    $script:MiApp.Enabled = [bool](Get-AppUrl)
    $script:MiSwitch.Enabled = [bool](Get-AppUrl)
    $acc = Get-ClaudeAccountLine
    $script:MiClaude.Text = $acc
    $script:MiClaude.Visible = [bool]$acc
    $script:MiRefresh.Enabled = ($script:State -eq 'acceso' -and $script:Phase -eq 'pronto')
    $running = [bool]($script:Proc) -or $script:State -eq 'riavvio'
    $script:MiStop.Visible = $running
    $script:MiStart.Visible = -not $running
  } catch { }
})
$script:MiApp = $miApp
$miApp.Add_Click({
  try { $u = Get-AppUrl; if ($u) { Start-Process $u } } catch { Write-Log ('[tray] non riesco ad aprire HQ Lab: ' + $_.Exception.Message) }
})
$miLog.Add_Click({
  try {
    if (-not (Test-Path -LiteralPath $LogPath)) { [System.IO.File]::WriteAllText($LogPath, '', (New-Object System.Text.UTF8Encoding $false)) }
    Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\notepad.exe') -ArgumentList ('"' + $LogPath + '"')
  } catch { }
})
# "Cambia account Claude": si fa dall'app (pagina Collega Claude), che chiede al computer di aprire l'accesso a claude.ai
$script:MiSwitch.Add_Click({
  try { $u = Get-AppUrl; if ($u) { Start-Process ($u.TrimEnd('/') + '/collega-claude') } } catch { Write-Log ('[tray] non riesco ad aprire HQ Lab: ' + $_.Exception.Message) }
})
$script:MiRefresh.Add_Click({ try { Request-ConnectorRefresh } catch { Write-Log ('[tray] errore nell''aggiornamento dei connettori: ' + $_.Exception.Message) } })
$miRestart.Add_Click({ try { Restart-ByHand } catch { Write-Log ('[tray] errore nel riavvio: ' + $_.Exception.Message) } })
$script:MiStop.Add_Click({ try { Stop-ByHand } catch { Write-Log ('[tray] errore nel fermare il computer: ' + $_.Exception.Message) } })
$script:MiStart.Add_Click({ try { Start-ByHand } catch { Write-Log ('[tray] errore nell''avvio: ' + $_.Exception.Message) } })
$script:MiRestart = $miRestart
$script:MiAuto.Add_Click({
  try {
    $want = -not (Test-Autostart)
    Set-Autostart -On $want
    $script:MiAuto.Checked = (Test-Autostart)
    Write-Log ('[tray] avvio all''accensione del PC: ' + $(if ($want) { 'attivato' } else { 'tolto' }))
  } catch { Write-Log ('[tray] errore nell''avvio automatico: ' + $_.Exception.Message) }
})
$script:MiExit.Add_Click({ Exit-Tray })

$script:Notify.ContextMenuStrip = $menu
$script:Notify.Icon = $Icons['riavvio']
$script:Notify.Text = 'HQ Lab'
# clic sinistro: apre lo stesso menu (come fa il clic destro)
$script:Notify.Add_MouseClick({
  param($sender, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    try {
      $flags = [System.Reflection.BindingFlags]::Instance -bor [System.Reflection.BindingFlags]::NonPublic
      [System.Windows.Forms.NotifyIcon].GetMethod('ShowContextMenu', $flags).Invoke($script:Notify, $null)
    } catch { }
  }
})
$script:Notify.Add_DoubleClick({ try { $u = Get-AppUrl; if ($u) { Start-Process $u } } catch { } })
$script:Notify.Visible = $true

# ---------------------------------------------------------------- si parte
$script:Timer = New-Object System.Windows.Forms.Timer
$script:Timer.Interval = 2000
$script:Timer.Add_Tick({ Invoke-Tick })

$script:ProvaTimer = $null
try {
  Start-HqComputer
  Update-Ui
  $script:Notify.ShowBalloonTip(4000, 'HQ Lab', 'Il computer di HQ Lab è acceso. Lo trovi qui, in basso a destra: da qui lo chiudi quando vuoi.', [System.Windows.Forms.ToolTipIcon]::Info)
  $script:Timer.Start()
  if ($ProvaAzioni) {
    # SOLO PER PROVA: un timer per voce (voce nel Tag), che preme la voce del menu come un clic vero
    $script:ProvaTimers = New-Object System.Collections.Generic.List[object]
    foreach ($passo in ($ProvaAzioni -split ';')) {
      $parts = $passo.Trim() -split '@'
      if ($parts.Count -ne 2) { continue }
      $pt = New-Object System.Windows.Forms.Timer
      $pt.Interval = [Math]::Max(1, [int]$parts[1]) * 1000
      $pt.Tag = $parts[0].Trim()
      $pt.Add_Tick({
        param($sender, $e)
        $sender.Stop()
        $voce = [string]$sender.Tag
        Write-Log ('[tray] prova: ' + $voce)
        switch ($voce) {
          'riavvia' { $script:MiRestart.PerformClick() }
          'ferma' { $script:MiStop.PerformClick() }
          'avvia' { $script:MiStart.PerformClick() }
          'aggiorna' { $script:MiRefresh.PerformClick() }
          'esci' { $script:MiExit.PerformClick() }
        }
      })
      $script:ProvaTimers.Add($pt)
      $pt.Start()
    }
  }
  if ($ProvaEsciDopo -gt 0) {
    $script:ProvaTimer = New-Object System.Windows.Forms.Timer
    $script:ProvaTimer.Interval = $ProvaEsciDopo * 1000
    $script:ProvaTimer.Add_Tick({ $script:ProvaTimer.Stop(); $script:MiExit.PerformClick() })
    $script:ProvaTimer.Start()
  }
  [System.Windows.Forms.Application]::Run()
} finally {
  # qualunque cosa succeda, il computer non resta acceso senza icona
  $script:Stopping = $true
  Stop-HqComputer
  try { $script:Notify.Visible = $false; $script:Notify.Dispose() } catch { }
  try { $script:Mutex.ReleaseMutex() } catch { }
  try { $script:Mutex.Dispose() } catch { }
}
