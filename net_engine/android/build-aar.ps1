param(
    [switch]$Tidy,
    [int]$AndroidApi = 22,
    [string]$Target = "android/arm64",
    [string]$Output = "..\..\android\app\libs\edca-tsnet.aar"
)

$ErrorActionPreference = "Stop"

# Configure existing D-drive toolchain paths for this process only
$GoBin = "D:\EDCA-GoTools\go\bin"
if (Test-Path $GoBin) {
    $env:PATH = "$GoBin;$env:PATH"
}
$env:GOPATH = "D:\EDCA-GoTools\workspace"
$env:GOCACHE = "D:\EDCA-GoTools\cache"
$env:PATH = "$env:GOPATH\bin;$env:PATH"

if (-not $env:JAVA_HOME -and (Test-Path "D:\Android\jdk17")) {
    $env:JAVA_HOME = "D:\Android\jdk17"
    $env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
}
if (-not $env:ANDROID_HOME -and (Test-Path "D:\Android\Sdk")) {
    $env:ANDROID_HOME = "D:\Android\Sdk"
    $env:ANDROID_SDK_ROOT = "D:\Android\Sdk"
}

$tools = "D:\EDCA-GoTools\edca-mobile-local"
$env:PATH = "$tools\bin;$env:JAVA_HOME\bin;$env:PATH"
if (-not $env:ANDROID_NDK_HOME) {
    $localNdk = "$tools\ndk\28.2.13676358"
    if (Test-Path "$localNdk\source.properties") { $env:ANDROID_NDK_HOME = $localNdk }
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Push-Location $scriptDir
try {
    $goCmd = Get-Command go -ErrorAction SilentlyContinue
    if (-not $goCmd) {
        Write-Error "Go toolchain not found. Expected D:\EDCA-GoTools\go\bin\go.exe."
        exit 1
    }
    Write-Host "Go version: $(& go version)"

    if ($Tidy -or -not (Test-Path "go.sum")) {
        Write-Host "Running go mod tidy..."
        & go mod tidy
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    Write-Host "Running Go unit tests for mobile engine..."
    & go test -v ./...
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    # Check Android NDK & gomobile (required to build AAR; do not install silently)
    $ndkRoot = Join-Path $env:ANDROID_HOME "ndk"
    $hasNdk = (Test-Path $ndkRoot) -and ((Get-ChildItem $ndkRoot -Directory -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0)
    if (-not $hasNdk -and -not $env:ANDROID_NDK_HOME) {
        Write-Error "Android NDK is missing under $ndkRoot. Install NDK (e.g. via Android Studio SDK Manager or sdkmanager 'ndk;26.3.11579264') and re-run."
        exit 2
    }

    $gomobileCmd = Get-Command gomobile -ErrorAction SilentlyContinue
    if (-not $gomobileCmd) {
        Write-Error "gomobile is missing. Run 'go install golang.org/x/mobile/cmd/gomobile@v0.0.0-20261210021432-8278c22f72ca golang.org/x/mobile/cmd/gobind@v0.0.0-20261210021432-8278c22f72ca' and 'gomobile init' (user approval required before global/tool download)."
        exit 3
    }

    $outPath = [System.IO.Path]::GetFullPath((Join-Path $scriptDir $Output))
    $outDir = Split-Path -Parent $outPath
    if (-not (Test-Path $outDir)) {
        New-Item -ItemType Directory -Path $outDir -Force | Out-Null
    }

    Write-Host "Binding Android AAR to $outPath (androidapi=$AndroidApi) ..."
    & gomobile bind -target=$Target -androidapi=$AndroidApi -o $outPath .
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "AAR build succeeded: $outPath"
}
finally {
    Pop-Location
}
