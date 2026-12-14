# Generates the OpenMeet PWA icons with System.Drawing (no external tools).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icons.ps1

param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\icons')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-RoundedPath {
  param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$R)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = 2 * $R
  $path.AddArc($X, $Y, $d, $d, 180, 90)
  $path.AddArc(($X + $W - $d), $Y, $d, $d, 270, 90)
  $path.AddArc(($X + $W - $d), ($Y + $H - $d), $d, $d, 0, 90)
  $path.AddArc($X, ($Y + $H - $d), $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function New-OpenMeetIcon {
  param([int]$Size, [string]$File, [bool]$Maskable = $false)

  $bitmap = New-Object System.Drawing.Bitmap($Size, $Size)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  $graphics.Clear([System.Drawing.Color]::FromArgb(255, 5, 6, 11))

  $pad = if ($Maskable) { [float]($Size * 0.14) } else { [float]($Size * 0.03) }
  $box = [float]($Size - ($pad * 2))
  $radius = [float]($box * 0.24)
  $bg = New-RoundedPath $pad $pad $box $box $radius
  $rect = New-Object System.Drawing.Rectangle([int]$pad, [int]$pad, [int]$box, [int]$box)
  $gradient = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    [System.Drawing.Color]::FromArgb(255, 139, 123, 255),
    [System.Drawing.Color]::FromArgb(255, 78, 230, 210),
    45.0
  )
  $graphics.FillPath($gradient, $bg)

  $white = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 250, 251, 255))
  $u = [float]$box
  $o = [float]$pad

  # Camera body
  $bodyW = [float]($u * 0.40)
  $bodyH = [float]($u * 0.34)
  $bodyX = [float]($o + ($u * 0.16))
  $bodyY = [float]($o + ($u * 0.33))
  $body = New-RoundedPath $bodyX $bodyY $bodyW $bodyH ([float]($u * 0.075))
  $graphics.FillPath($white, $body)

  # Lens wedge
  $points = @(
    (New-Object System.Drawing.PointF([float]($bodyX + $bodyW - ($u * 0.01)), [float]($bodyY + ($u * 0.05)))),
    (New-Object System.Drawing.PointF([float]($o + ($u * 0.80)), [float]($o + ($u * 0.25)))),
    (New-Object System.Drawing.PointF([float]($o + ($u * 0.80)), [float]($o + ($u * 0.75)))),
    (New-Object System.Drawing.PointF([float]($bodyX + $bodyW - ($u * 0.01)), [float]($bodyY + $bodyH - ($u * 0.05))))
  )
  $wedge = New-Object System.Drawing.Drawing2D.GraphicsPath
  $wedge.AddPolygon($points)
  $graphics.FillPath($white, $wedge)

  # Subtle shine
  $shine = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(38, 255, 255, 255))
  $shinePath = New-RoundedPath ($o + ($u * 0.12)) ($o + ($u * 0.10)) ($u * 0.76) ($u * 0.16) ([float]($u * 0.08))
  $graphics.FillPath($shine, $shinePath)

  $path = Join-Path $OutDir $File
  $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)

  $graphics.Dispose()
  $bitmap.Dispose()
  $gradient.Dispose()
  $white.Dispose()
  $shine.Dispose()
  $bg.Dispose()
  $body.Dispose()
  $wedge.Dispose()
  $shinePath.Dispose()

  Write-Host "wrote $path"
}

if (-not (Test-Path $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir | Out-Null
}

New-OpenMeetIcon -Size 192 -File 'icon-192.png'
New-OpenMeetIcon -Size 512 -File 'icon-512.png'
New-OpenMeetIcon -Size 512 -File 'icon-maskable-512.png' -Maskable $true
New-OpenMeetIcon -Size 180 -File 'apple-touch-icon.png'
New-OpenMeetIcon -Size 32 -File 'favicon-32.png'

Write-Host 'OpenMeet icons generated.'
