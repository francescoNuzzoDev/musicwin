# Draws the MusicaWin icons (glassy rounded square with a note) into assets\ and build\
#   powershell -ExecutionPolicy Bypass -File build\make-icons.ps1
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot

function New-Icon([int]$size, [string]$path, [bool]$tray) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.Clear([System.Drawing.Color]::Transparent)
    $s = $size / 256.0

    if (-not $tray) {
        $r = 56 * $s
        $rect = New-Object System.Drawing.RectangleF (8 * $s), (8 * $s), (240 * $s), (240 * $s)
        $p = New-Object System.Drawing.Drawing2D.GraphicsPath
        $p.AddArc($rect.X, $rect.Y, $r * 2, $r * 2, 180, 90)
        $p.AddArc($rect.Right - $r * 2, $rect.Y, $r * 2, $r * 2, 270, 90)
        $p.AddArc($rect.Right - $r * 2, $rect.Bottom - $r * 2, $r * 2, $r * 2, 0, 90)
        $p.AddArc($rect.X, $rect.Bottom - $r * 2, $r * 2, $r * 2, 90, 90)
        $p.CloseFigure()
        $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 122, 150, 255)), ([System.Drawing.Color]::FromArgb(255, 240, 104, 150)), 45
        $g.FillPath($grad, $p)
        # glare
        $glareRect = New-Object System.Drawing.RectangleF (8 * $s), (8 * $s), (240 * $s), (120 * $s)
        $glare = New-Object System.Drawing.Drawing2D.LinearGradientBrush $glareRect, ([System.Drawing.Color]::FromArgb(110, 255, 255, 255)), ([System.Drawing.Color]::FromArgb(0, 255, 255, 255)), 90
        $g.SetClip($p)
        $g.FillRectangle($glare, $glareRect)
        $g.ResetClip()
        $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(150, 255, 255, 255)), ([Math]::Max(1, 4 * $s))
        $g.DrawPath($pen, $p)
    }

    # Note: two heads joined by a beam
    $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $k = if ($tray) { 1.18 } else { 1.0 }
    $o = if ($tray) { -22 } else { 0 }
    function P([double]$v) { return [single](($v * $k + $o) * $s) }
    $g.FillEllipse($white, (P 70), (P 150), (P 52) - (P 0), (P 40) - (P 0))
    $g.FillEllipse($white, (P 150), (P 130), (P 52) - (P 0), (P 40) - (P 0))
    $g.FillRectangle($white, (P 108), (P 70), (P 14) - (P 0), (P 100) - (P 0))
    $g.FillRectangle($white, (P 188), (P 52), (P 14) - (P 0), (P 98) - (P 0))
    $beam = New-Object System.Drawing.Drawing2D.GraphicsPath
    $beam.AddPolygon([System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF (P 108), (P 70)),
        (New-Object System.Drawing.PointF (P 202), (P 48)),
        (New-Object System.Drawing.PointF (P 202), (P 80)),
        (New-Object System.Drawing.PointF (P 108), (P 102))))
    $g.FillPath($white, $beam)

    $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

New-Icon 256 (Join-Path $root 'build\icon.png') $false
New-Icon 256 (Join-Path $root 'assets\icon.png') $false
New-Icon 16 (Join-Path $root 'assets\tray.png') $true
New-Icon 24 (Join-Path $root 'assets\tray@1.5x.png') $true
New-Icon 32 (Join-Path $root 'assets\tray@2x.png') $true
Write-Host 'icons ok'
