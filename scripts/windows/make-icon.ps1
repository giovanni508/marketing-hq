# HQ Lab: rigenera hq-lab.ico (il disegno e' quello di apps/web/src/app/icon.svg). Serve solo a chi vuole cambiare l'icona:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\windows\make-icon.ps1
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot 'hq-lab.ico'
$sizes = @(16, 24, 32, 48, 64)
$amber = [System.Drawing.Color]::FromArgb(241, 184, 85)
$dark = [System.Drawing.Color]::FromArgb(4, 6, 10)
$pngs = @()
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $k = $s / 30.0
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $r = 3 * $k; $x = 1.5 * $k; $w = 27 * $k; $d = 2 * $r
  $path.AddArc($x, $x, $d, $d, 180, 90); $path.AddArc($x + $w - $d, $x, $d, $d, 270, 90)
  $path.AddArc($x + $w - $d, $x + $w - $d, $d, $d, 0, 90); $path.AddArc($x, $x + $w - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $g.FillPath((New-Object System.Drawing.SolidBrush($amber)), $path)
  $g.DrawPath((New-Object System.Drawing.Pen($dark, [single](3 * $k))), $path)
  $pen = New-Object System.Drawing.Pen($dark, [single](2.2 * $k))
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round; $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($pen, 5 * $k, 7 * $k, 15 * $k, 15 * $k); $g.DrawLine($pen, 5 * $k, 15 * $k, 15 * $k, 15 * $k); $g.DrawLine($pen, 5 * $k, 23 * $k, 15 * $k, 15 * $k)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush($dark)), 15.3 * $k, 10.8 * $k, 8.4 * $k, 8.4 * $k)
  $g.FillEllipse((New-Object System.Drawing.SolidBrush($amber)), 18 * $k, 13.5 * $k, 3 * $k, 3 * $k)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += , $ms.ToArray()
  $bmp.Dispose()
}
$fs = [System.IO.File]::Create($out)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]
  $bw.Write([byte]$s); $bw.Write([byte]$s); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
$bw.Close()
Write-Host ('Scritto ' + $out)
