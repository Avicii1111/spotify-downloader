param([string]$Python = 'python.exe')

$ErrorActionPreference = 'Stop'

function Invoke-Checked {
    param([string]$Executable, [string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Executable failed (exit code $LASTEXITCODE)."
    }
}

foreach ($command in @($Python, 'node.exe', 'spicetify.exe', 'ffmpeg.exe', 'ffprobe.exe')) {
    $null = Get-Command -Name $command -CommandType Application
}

$spotifyCli = Join-Path $env:APPDATA 'Spotify\spotify_cli.exe'
if (!(Test-Path -LiteralPath $spotifyCli -PathType Leaf)) {
    throw 'Install the Spotify desktop app from spotify.com first and sign in.'
}

$spicetify = (Get-Command spicetify.exe -CommandType Application -TotalCount 1).Source
$spicetifyDirectory = (Invoke-Checked $spicetify @('path', 'userdata') | Select-Object -Last 1).Trim()
if (!(Test-Path -LiteralPath $spicetifyDirectory -PathType Container)) {
    throw 'Run Spicetify once to initialize its configuration and try again.'
}

$venv = Join-Path $PSScriptRoot 'spotdl-venv'
$venvPython = Join-Path $venv 'Scripts\python.exe'
if (!(Test-Path -LiteralPath $venvPython -PathType Leaf)) {
    Invoke-Checked $Python @('-m', 'venv', $venv)
}
Invoke-Checked $venvPython @('-m', 'pip', 'install', '-r', (Join-Path $PSScriptRoot 'requirements.txt'))

$config = Join-Path $PSScriptRoot 'config.json'
if (!(Test-Path -LiteralPath $config)) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'config.example.json') -Destination $config
}
$null = New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot 'Private')

$extension = 'song-downloader-enhanced-artist.js'
$source = Join-Path $PSScriptRoot "Extensions\$extension"
$destinationDirectory = Join-Path $spicetifyDirectory 'Extensions'
$null = New-Item -ItemType Directory -Force -Path $destinationDirectory
$destination = Join-Path $destinationDirectory $extension
if ((Test-Path -LiteralPath $destination) -and (Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $destination).Hash) {
    $backup = Join-Path $PSScriptRoot ('Backups\spicetify-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    $null = New-Item -ItemType Directory -Path $backup
    Copy-Item -LiteralPath $destination -Destination $backup
    Write-Host "Previous extension backed up to $backup"
}
Copy-Item -LiteralPath $source -Destination $destination
Invoke-Checked $spicetify @('config', 'extensions', $extension)
Invoke-Checked $spicetify @('apply')
Write-Host 'Installed. Start with node .\Start-SpotifyDownloader.js'
