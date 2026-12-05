param([string]$ExtensionId)
$ErrorActionPreference='Stop'
if (!$ExtensionId) { $ExtensionId=Read-Host 'Chrome extension ID' }
if ($ExtensionId -cnotmatch '^[a-p]{32}$') { throw 'Invalid extension ID' }
$privateDirectory = Join-Path $PSScriptRoot 'Private'
$null = New-Item -ItemType Directory -Force -Path $privateDirectory
$pairing = Join-Path $privateDirectory 'youtube-sync-pairing.json'
$token=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
@{extensionId=$ExtensionId;token=$token}|ConvertTo-Json|Set-Content -LiteralPath $pairing -Encoding utf8NoBOM
Set-Clipboard -Value $token
Write-Host 'Pairing key copied to clipboard. Paste it into the extension, then Save and Sync.'
