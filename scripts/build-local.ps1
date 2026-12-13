param([switch]$VerifyRust, [switch]$Installer, [switch]$TestProfile)
# Build the local executable with the user-scoped toolchain on this PC.
$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $env:LOCALAPPDATA 'DashboardBuildTools'
$sdk = Join-Path $toolsRoot 'winsdk'
$llvm = Join-Path $toolsRoot 'llvm/llvm-mingw-20261104-ucrt-x86_64/bin'
$node = Join-Path $toolsRoot 'node/node-v24.22.1-win-x64'
$cargo = Join-Path $env:USERPROFILE '.cargo/bin'
$tauri = Join-Path $projectRoot 'node_modules/.bin/tauri.cmd'

foreach ($required in @("$node/npm.cmd", "$cargo/rustc.exe", "$llvm/clang-23.exe",
    "$llvm/llvm-rc.exe", "$llvm/llvm-lib.exe", "$sdk/sdk/lib/um/x86_64/kernel32.lib")) {
    if (!(Test-Path -LiteralPath $required -PathType Leaf)) {
        throw "Local build dependency missing: $required"
    }
}

$systemRoot = (& "$cargo/rustc.exe" --print sysroot).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not find the Rust toolchain.' }
$linker = Join-Path $llvm 'lld-link.exe'
Copy-Item -LiteralPath "$systemRoot/lib/rustlib/x86_64-pc-windows-msvc/bin/rust-lld.exe" -Destination $linker -Force
$clangCl = Join-Path $llvm 'clang-cl.exe'
if (!(Test-Path -LiteralPath $clangCl)) {
    Copy-Item -LiteralPath "$llvm/clang-23.exe" -Destination $clangCl
}
$resourceCompiler = Join-Path $llvm 'dashboard-rc-utf8.cmd'
# LLVM needs the explicit UTF-8 code page for the Korean product name in VERSIONINFO.
@('@echo off', '"%~dp0llvm-rc.exe" /C 65001 %*') | Set-Content -LiteralPath $resourceCompiler -Encoding ascii

$buildEnvironment = @{
    Path = "$node;$cargo;$llvm;$env:Path"
    CC_x86_64_pc_windows_msvc = $clangCl
    CXX_x86_64_pc_windows_msvc = $clangCl
    AR_x86_64_pc_windows_msvc = "$llvm/llvm-lib.exe"
    RC_x86_64_pc_windows_msvc = $resourceCompiler
    CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = $linker
    INCLUDE = "$sdk/crt/include;$sdk/sdk/include/ucrt;$sdk/sdk/include/um;$sdk/sdk/include/shared;$sdk/sdk/include/winrt;$sdk/sdk/include/cppwinrt"
    LIB = "$sdk/crt/lib/x86_64;$sdk/sdk/lib/ucrt/x86_64;$sdk/sdk/lib/um/x86_64"
}

$previousEnvironment = @{}
Push-Location -LiteralPath $projectRoot
try {
    foreach ($name in $buildEnvironment.Keys) {
        $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $buildEnvironment[$name], 'Process')
    }
    if (!(Test-Path -LiteralPath $tauri -PathType Leaf) -or !(Test-Path -LiteralPath 'node_modules/pdfjs-dist/legacy/build/pdf.min.mjs' -PathType Leaf)) {
        # The frontend fonts are already in src/fonts.
        & "$node/npm.cmd" ci --ignore-scripts --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed ($LASTEXITCODE)." }
    }
    # Ship the browser-only document readers within frontendDist.
    New-Item -ItemType Directory -Force 'src/vendor' | Out-Null
    Copy-Item -LiteralPath 'node_modules/mammoth/mammoth.browser.min.js','node_modules/xlsx/xlsx.mjs',
        'node_modules/pdfjs-dist/legacy/build/pdf.min.mjs','node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs' -Destination 'src/vendor'
    foreach ($folder in @('cmaps','standard_fonts')) {
        New-Item -ItemType Directory -Force "src/vendor/$folder" | Out-Null
        Copy-Item -Path "node_modules/pdfjs-dist/$folder/*" -Destination "src/vendor/$folder" -Force
    }
    foreach ($reader in @('mammoth','xlsx','pdfjs-dist')) {
        Copy-Item -LiteralPath "node_modules/$reader/LICENSE" -Destination "src/vendor/$reader-LICENSE.txt"
    }
    if ($TestProfile) {
        if ($Installer) {throw 'A QA profile must not be distributed.'}
        $stage = & "$projectRoot/scripts/prepare-qa.ps1" -ProjectRoot $projectRoot
        $previousEnvironment['CARGO_TARGET_DIR'] = $env:CARGO_TARGET_DIR
        $env:CARGO_TARGET_DIR = Join-Path $projectRoot 'src-tauri/target'
        Set-Location -LiteralPath $stage
    }
    if ($VerifyRust) {
        & "$cargo/cargo.exe" check --manifest-path src-tauri/Cargo.toml --locked --release
        if ($LASTEXITCODE -ne 0) { throw 'cargo check failed' }
        & "$cargo/cargo.exe" test --manifest-path src-tauri/Cargo.toml --locked --release
        if ($LASTEXITCODE -ne 0) { throw 'cargo test failed' }
    }
    if ($Installer) {
        if (!$env:TAURI_SIGNING_PRIVATE_KEY) {
            $sealedKey = Join-Path $toolsRoot 'Signing/dashboard-v2.dpapi'
            if (!(Test-Path -LiteralPath $sealedKey)) { throw 'The current Windows user needs the dashboard release signing key.' }
            $signingBytes = [System.Security.Cryptography.ProtectedData]::Unprotect(
                [IO.File]::ReadAllBytes($sealedKey), $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
            $previousEnvironment['TAURI_SIGNING_PRIVATE_KEY'] = $null
            $env:TAURI_SIGNING_PRIVATE_KEY = [Text.Encoding]::UTF8.GetString($signingBytes)
            [Array]::Clear($signingBytes, 0, $signingBytes.Length)
        }
        & $tauri build --bundles nsis --ci -- --locked
    } else {
        & $tauri build --no-bundle --ci -- --locked
    }
    if ($LASTEXITCODE -ne 0) { throw "Tauri build failed ($LASTEXITCODE)." }
} finally {
    foreach ($name in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
    Pop-Location
}
