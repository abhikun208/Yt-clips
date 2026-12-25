# yt-clips: ONE command for a brand-new Windows PC (nothing installed yet).
#   PowerShell:  irm https://raw.githubusercontent.com/abhikun208/Yt-clips/main/install.ps1 | iex
# Installs (only what is missing, via winget): Git, Node.js LTS, FFmpeg, Python 3, yt-dlp. Then clones the repo to %USERPROFILE%\Yt-clips,
# creates .env if missing and starts the server. Re-runnable. Never touches an existing data\ folder.
# NOT TESTED on a real Windows PC by the author (written in a Linux sandbox) - if a step fails it prints what to install by hand.
$ErrorActionPreference = 'Continue'
function Have($c) { return [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }
function Winget-Install($id) { winget install -e --id $id --silent --accept-package-agreements --accept-source-agreements | Out-Null }
function Node-Ok { if (-not (Have node)) { return $false }; $v = (node -v).TrimStart('v').Split('.'); return ([int]$v[0] -gt 22) -or ([int]$v[0] -eq 22 -and [int]$v[1] -ge 18) }

if (-not (Have winget)) { Write-Host 'FAIL winget nahi mila (Windows 10 1809+ / 11 chahiye). Manual: git, nodejs.org LTS (>=22.18), ffmpeg install karo.'; return }
Write-Host '== base tools'
if (-not (Have git))    { Winget-Install 'Git.Git' }
if (-not (Node-Ok))     { Winget-Install 'OpenJS.NodeJS.LTS' }
Refresh-Path
if (-not (Have ffmpeg)) { Winget-Install 'Gyan.FFmpeg' }
if (-not (Have python) -and -not (Have py)) { Winget-Install 'Python.Python.3.12' }
if (-not (Have yt-dlp)) { Winget-Install 'yt-dlp.yt-dlp' }
Refresh-Path
if (-not (Have git))  { Write-Host 'FAIL git install nahi hua. Naya PowerShell kholo aur dobara chalao.'; return }
if (-not (Node-Ok))   { Write-Host "FAIL Node >= 22.18 chahiye (abhi: $(if (Have node) { node -v } else { 'none' })). nodejs.org se LTS install karo, naya PowerShell kholo."; return }

$dir = if ($env:YT_CLIPS_DIR) { $env:YT_CLIPS_DIR } else { Join-Path $env:USERPROFILE 'Yt-clips' }
if (Test-Path (Join-Path $dir '.git')) { Write-Host "== update $dir"; git -C $dir pull --ff-only } else { Write-Host "== clone -> $dir"; git clone https://github.com/abhikun208/Yt-clips $dir }
Set-Location $dir
if (-not (Test-Path .env)) {
  $tok = -join ((48..57) + (97..102) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
  Set-Content -Path .env -Value "YT_CLIPS_TOKEN=$tok`nAUTO_UPDATE=1" -Encoding ascii
  Write-Host 'created .env (login token ban gaya)'
}
if (-not (Have ffmpeg)) { Write-Host 'WARN ffmpeg PATH me nahi: naya PowerShell kholo (ya: winget install Gyan.FFmpeg).' }
Write-Host '== start (band karne ke liye Ctrl+C). Browser me http://127.0.0.1:8080 ya terminal me dikha link kholo.'
npm start
