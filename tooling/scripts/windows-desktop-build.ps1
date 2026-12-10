param(
    [Parameter(Mandatory = $true)]
    [string]$SourceRoot,

    [Parameter(Mandatory = $true)]
    [string]$CargoTargetRoot,

    [Parameter(Mandatory = $true)]
    [string]$VsDevCmd,

    [Parameter(Mandatory = $true)]
    [string]$WindowsSdkRoot,

    [Parameter(Mandatory = $true)]
    [string]$WindowsSdkVersion,

    [Parameter(Mandatory = $true)]
    [string]$PerlPath,

    [Parameter(Mandatory = $true)]
    [string]$ProtocPath,

    [Parameter(Mandatory = $true)]
    [string]$PythonExecutable
)

$ErrorActionPreference = "Stop"

function Invoke-NativeCommand {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,

        [Parameter(Mandatory = $true)]
        [string[]]$ArgumentList
    )

    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) {
        throw "$FilePath failed with exit code $LASTEXITCODE"
    }
}

foreach ($path in @($SourceRoot, $VsDevCmd, $WindowsSdkRoot, $PerlPath, $ProtocPath)) {
    if (-not (Test-Path -LiteralPath $path)) {
        throw "Required Windows build path does not exist: $path"
    }
}

$developerEnvironment = & "$env:SystemRoot\System32\cmd.exe" /d /s /c (
    "call `"$VsDevCmd`" -arch=x64 >nul && set"
)
if ($LASTEXITCODE -ne 0) {
    throw "VsDevCmd failed with exit code $LASTEXITCODE"
}

foreach ($entry in $developerEnvironment) {
    $separator = $entry.IndexOf("=")
    if ($separator -le 0) {
        continue
    }
    $name = $entry.Substring(0, $separator)
    $value = $entry.Substring($separator + 1)
    [Environment]::SetEnvironmentVariable($name, $value, "Process")
}

$sdkInclude = @(
    "$WindowsSdkRoot/Include/$WindowsSdkVersion/ucrt"
    "$WindowsSdkRoot/Include/$WindowsSdkVersion/shared"
    "$WindowsSdkRoot/Include/$WindowsSdkVersion/um"
    "$WindowsSdkRoot/Include/$WindowsSdkVersion/winrt"
    "$WindowsSdkRoot/Include/$WindowsSdkVersion/cppwinrt"
)
$sdkLib = @(
    "$WindowsSdkRoot/Lib/$WindowsSdkVersion/ucrt/x64"
    "$WindowsSdkRoot/Lib/$WindowsSdkVersion/um/x64"
)

New-Item -ItemType Directory -Force -Path $CargoTargetRoot | Out-Null

$env:VSLANG = "1033"
$env:WindowsSdkDir = "$WindowsSdkRoot/"
$env:WindowsSDKVersion = "$WindowsSdkVersion/"
$env:INCLUDE = ($sdkInclude + $env:INCLUDE) -join ";"
$env:LIB = ($sdkLib + $env:LIB) -join ";"
$protocDirectory = Split-Path -Parent $ProtocPath
$env:PATH = (
    "$protocDirectory;$WindowsSdkRoot/bin/$WindowsSdkVersion/x64;$env:PATH"
)
$env:CARGO_TARGET_DIR = $CargoTargetRoot
$env:CARGO_HOME = Join-Path $CargoTargetRoot "cargo-home"
$env:OPENSSL_SRC_PERL = $PerlPath
$env:PROTOC = $ProtocPath

# Cargo cannot execute the repository's POSIX cache wrapper on Windows.
# One native configuration applies to both the official worker and Desktop.
$cargoConfiguration = Join-Path $CargoTargetRoot "native-cargo.toml"
[System.IO.File]::WriteAllText(
    $cargoConfiguration,
    "[build]`nrustc-wrapper = `"`"`n",
    [System.Text.UTF8Encoding]::new($false)
)

Push-Location -LiteralPath $SourceRoot
try {
    $env:VITE_ACCEPTANCE_HARNESS = "1"
    # Stage receipts live with the existing target, under the caller's lease.
    # The producer checks content/tools/output bytes, never HEAD or mtime alone.
    Invoke-NativeCommand $PythonExecutable @(
        "tooling/acceptance/provisioners/desktop_build_stages.py",
        "--source-root", $SourceRoot,
        "--cargo-target-root", $CargoTargetRoot,
        "--protoc", $ProtocPath
    )

    Invoke-NativeCommand $PythonExecutable @(
        "tooling/scripts/computer-use/prepare-driver.py",
        "--cargo-config",
        $cargoConfiguration
    )

    Set-Location -LiteralPath "apps/desktop/src-tauri"
    $env:TAURI_CONFIG = '{"app":{"withGlobalTauri":true}}'
    # Preserve the stable target and let Cargo relink current-source metadata
    # incrementally. Stage reuse does not attest the native executable.
    $nativeClock = [System.Diagnostics.Stopwatch]::StartNew()
    Write-Output '{"stage":"native","action":"RUN","reason":"incremental-cargo-current-source"}'
    Invoke-NativeCommand "cargo.exe" @(
        "--config",
        $cargoConfiguration,
        "build",
        "--locked",
        "--features",
        "acceptance-webdriver"
    )
    $nativeClock.Stop()
    Write-Output (
        @{stage="native"; action="BUILT"; reason="incremental-cargo-current-source";
          durationSeconds=$nativeClock.Elapsed.TotalSeconds} | ConvertTo-Json -Compress
    )
} finally {
    Pop-Location
}
