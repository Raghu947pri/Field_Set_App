<#
.SYNOPSIS
    Copies the Unified_National_Technology_Ecosystem folder to your Windows Desktop.

.DESCRIPTION
    Downloads the branch archive from GitHub, extracts this folder, copies it to the Desktop
    (or to -Destination) and verifies the SHA-256 manifests of the two preserved original plans.

    It never deletes or overwrites your files. If the folder already exists at the destination,
    the script stops without changing anything, unless you pass -Backup: then the existing folder
    is first renamed to "<name>.backup-<timestamp>" and kept.

    Only its own temporary download folder is removed at the end.

.PARAMETER Repository
    GitHub repository as owner/name. Default: Raghu947pri/Field_Set_App

.PARAMETER Branch
    Branch to download. Default: claude/fervent-lovelace-tl0sf7 (use "main" after the pull request is merged).

.PARAMETER Destination
    Folder to copy into. Default: your Desktop (OneDrive-redirected Desktops are handled).

.PARAMETER Backup
    Rename an existing copy instead of stopping.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\Install-To-Desktop.ps1
#>
[CmdletBinding()]
param(
    [string]$Repository = 'Raghu947pri/Field_Set_App',
    [string]$Branch = 'claude/fervent-lovelace-tl0sf7',
    [string]$Destination = [Environment]::GetFolderPath('Desktop'),
    [switch]$Backup
)

$ErrorActionPreference = 'Stop'
$FolderName = 'Unified_National_Technology_Ecosystem'

if (-not $Destination) { throw 'Could not determine the Desktop folder. Pass -Destination.' }
if (-not (Test-Path -LiteralPath $Destination)) { throw "Destination does not exist: $Destination" }
$Target = Join-Path $Destination $FolderName

if (Test-Path -LiteralPath $Target) {
    if (-not $Backup) {
        Write-Host "A folder already exists at $Target" -ForegroundColor Yellow
        Write-Host 'Nothing was changed. Re-run with -Backup to keep it under a new name and install a fresh copy.' -ForegroundColor Yellow
        exit 1
    }
    $renamed = "$FolderName.backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
    Rename-Item -LiteralPath $Target -NewName $renamed
    Write-Host "Existing folder kept as $(Join-Path $Destination $renamed)"
}

$work = Join-Path ([IO.Path]::GetTempPath()) ('unte-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $zip = Join-Path $work 'branch.zip'
    $url = "https://github.com/$Repository/archive/refs/heads/$Branch.zip"
    Write-Host "Downloading $url"
    if ($PSVersionTable.PSVersion.Major -lt 6) {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    }
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing

    $extract = Join-Path $work 'x'
    Expand-Archive -LiteralPath $zip -DestinationPath $extract
    $source = Get-ChildItem -LiteralPath $extract -Directory |
        ForEach-Object { Join-Path $_.FullName $FolderName } |
        Where-Object { Test-Path -LiteralPath $_ } |
        Select-Object -First 1
    if (-not $source) { throw "The downloaded archive does not contain $FolderName." }

    Copy-Item -LiteralPath $source -Destination $Destination -Recurse
    Write-Host "Installed: $Target" -ForegroundColor Green

    # Verify that the preserved original plans are byte-identical to the snapshot.
    $bad = 0
    foreach ($plan in @('02_Original_ORBITAL_Plan', '03_Original_Semiconductor_Plan')) {
        $dir = Join-Path $Target $plan
        $checked = 0
        foreach ($line in Get-Content -LiteralPath (Join-Path $dir 'SOURCE_MANIFEST.sha256')) {
            if (-not $line.Trim()) { continue }
            $hash, $relative = $line -split '\s+', 2
            $file = Join-Path $dir $relative
            $checked++
            if (-not (Test-Path -LiteralPath $file) -or
                (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant() -ne $hash) {
                Write-Host "CHANGED OR MISSING: $plan/$relative" -ForegroundColor Red
                $bad++
            }
        }
        Write-Host "$plan : $checked files checked"
    }
    if ($bad -eq 0) {
        Write-Host 'All preserved original files match their SHA-256 manifests.' -ForegroundColor Green
    } else {
        Write-Host "$bad file(s) differ from the manifests." -ForegroundColor Red
    }
    Write-Host "Start with: $(Join-Path $Target 'MASTER_PROJECT_INDEX.md')"
}
finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
