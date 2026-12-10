# Cross-Device Local HTTP Server for BumCraft (PC + Wi-Fi Smartphones & Tablets)
param(
  [int]$Port = 8080,
  [switch]$NoBrowser
)

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$LocalUrl = "http://localhost:$Port/"

# Detect active Wi-Fi / LAN IPv4 so phones & tablets on the same network can load the game directly
$LanIp = (
  Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.IPAddress -notlike '127.*' -and
      $_.IPAddress -notlike '169.254.*' -and
      $_.PrefixOrigin -ne 'WellKnown'
    } |
    Select-Object -ExpandProperty IPAddress -First 1
)

$PythonCmd = Get-Command python -ErrorAction SilentlyContinue
if ($PythonCmd) {
  Write-Host "=================================================" -ForegroundColor Yellow
  Write-Host "  BumCraft Cross-Platform Server Running!" -ForegroundColor Green
  Write-Host "  PC Browser:     $LocalUrl" -ForegroundColor Cyan
  if ($LanIp) {
    Write-Host "  Phone / Tablet: http://$($LanIp):$Port/  (same Wi-Fi)" -ForegroundColor Magenta
  }
  Write-Host "  Press Ctrl+C to stop server." -ForegroundColor Gray
  Write-Host "=================================================" -ForegroundColor Yellow

  if (-not $NoBrowser) {
    Start-Process $LocalUrl
  }

  $PyScript = @"
import http.server, mimetypes, os
os.chdir(r'''$Root''')
mimetypes.add_type('application/javascript', '.js')
mimetypes.add_type('text/css', '.css')
mimetypes.add_type('image/svg+xml', '.svg')
class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()
    def log_message(self, fmt, *args): pass
http.server.ThreadingHTTPServer(('0.0.0.0', $Port), Handler).serve_forever()
"@
  & $PythonCmd.Source -c $PyScript
  exit $LASTEXITCODE
}

$Prefix = $LocalUrl

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".ico"  = "image/x-icon"
  ".mp3"  = "audio/mpeg"
  ".wav"  = "audio/wav"
  ".ogg"  = "audio/ogg"
}

$Listener = New-Object System.Net.HttpListener
$Listener.Prefixes.Add($Prefix)
$Listener.Start()

Write-Host "=========================================" -ForegroundColor Yellow
Write-Host "  BumCraft 3D RTS running at $Prefix" -ForegroundColor Green
Write-Host "  Press Ctrl+C to stop server." -ForegroundColor Gray
Write-Host "=========================================" -ForegroundColor Yellow

if (-not $NoBrowser) {
  Start-Process $Prefix
}

try {
  while ($Listener.IsListening) {
    $Context = $Listener.GetContext()
    $ReqPath = $Context.Request.Url.AbsolutePath.TrimStart('/')
    if ([string]::IsNullOrWhiteSpace($ReqPath)) { $ReqPath = "index.html" }

    $SafePath = [System.IO.Path]::GetFullPath((Join-Path $Root $ReqPath))
    if ($SafePath.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path $SafePath -PathType Leaf)) {
      $Ext = [System.IO.Path]::GetExtension($SafePath).ToLower()
      $Context.Response.ContentType = if ($MimeTypes.ContainsKey($Ext)) { $MimeTypes[$Ext] } else { "application/octet-stream" }
      $Bytes = [System.IO.File]::ReadAllBytes($SafePath)
      $Context.Response.ContentLength64 = $Bytes.Length
      $Context.Response.OutputStream.Write($Bytes, 0, $Bytes.Length)
      $Context.Response.StatusCode = 200
    } else {
      $Context.Response.StatusCode = 404
    }
    $Context.Response.OutputStream.Close()
  }
} finally {
  $Listener.Stop()
}
