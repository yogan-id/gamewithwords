# Рисует иконки приложения (линия метро с тремя станциями) в web/icons:
#   powershell -ExecutionPolicy Bypass -File tools/make-icons.ps1
Add-Type -AssemblyName System.Drawing
$out = Join-Path $PSScriptRoot "..\web\icons"
New-Item -ItemType Directory -Force $out | Out-Null

function Draw-Icon([int]$size, [string]$file, [double]$pad) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::FromArgb(255, 37, 99, 217))   # --l2
  $s = $size * (1 - 2 * $pad) / 512.0                             # рисуем в сетке 512, с полями для maskable
  $o = $size * $pad
  $P = { param($x, $y) New-Object System.Drawing.PointF ([float]($o + $x * $s)), ([float]($o + $y * $s)) }

  # линия: снизу слева → вверх → вправо
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), ([float](44 * $s))
  $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $pts = @((& $P 120 400), (& $P 120 250), (& $P 256 250), (& $P 256 120), (& $P 392 120))
  $g.DrawLines($pen, [System.Drawing.PointF[]]$pts)

  # станции: белые кольца с синей серединой, последняя — жёлтая (цель)
  $stations = @(@(120, 400, 0), @(256, 250, 0), @(392, 120, 1))
  foreach ($st in $stations) {
    $r = 52 * $s; $c = & $P $st[0] $st[1]
    $g.FillEllipse([System.Drawing.Brushes]::White, $c.X - $r, $c.Y - $r, 2 * $r, 2 * $r)
    $ri = 28 * $s
    $fill = if ($st[2]) { New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 242, 193, 78)) } else { New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 37, 99, 217)) }
    $g.FillEllipse($fill, $c.X - $ri, $c.Y - $ri, 2 * $ri, 2 * $ri)
  }
  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

Draw-Icon 180 "apple-touch-icon.png" 0.06
Draw-Icon 192 "icon-192.png" 0.06
Draw-Icon 512 "icon-512.png" 0.06
Draw-Icon 512 "icon-maskable-512.png" 0.16
Draw-Icon 32 "favicon-32.png" 0.04
"ok"
