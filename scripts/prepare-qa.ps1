# Build a fresh, test-only app ID, profile and credential namespace.
# Share the Cargo cache, never an installed application's data or executable.
param([Parameter(Mandatory)][string]$ProjectRoot)
$ErrorActionPreference='Stop'
$qaRoot = Join-Path $ProjectRoot 'Context/qa-380'
$stage = New-Item -ItemType Directory -Path (Join-Path $qaRoot ('qa-project-' + [guid]::NewGuid().ToString('N')))
$tauriDir = New-Item -ItemType Directory -Path (Join-Path $stage.FullName 'src-tauri')
Copy-Item -LiteralPath "$ProjectRoot/src","$ProjectRoot/package.json" -Recurse -Destination $stage
foreach ($part in 'src','icons','capabilities','build.rs','Cargo.toml','Cargo.lock','tauri.conf.json') {
    Copy-Item -LiteralPath (Join-Path "$ProjectRoot/src-tauri" $part) -Recurse -Destination $tauriDir
}
function Set-DashboardTestValue([string]$Relative,[string]$Original,[string]$Replacement) {
    $file=Join-Path $stage.FullName $Relative
    $old=[IO.File]::ReadAllText($file)
    if (!$old.Contains($Original)) { throw "Missing QA isolation boundary in $Relative" }
    [IO.File]::WriteAllText($file,$old.Replace($Original,$Replacement),[Text.UTF8Encoding]::new($false))
}
Set-DashboardTestValue 'src-tauri/tauri.conf.json' '"com.work.dashboard"' '"com.work.dashboard.quality"'
Set-DashboardTestValue 'src-tauri/tauri.conf.json' '"productName": "업무 대시보드"' '"productName": "Dashboard QA"'
Set-DashboardTestValue 'src-tauri/src/token_secure.rs' 'KEYRING_SERVICE: &str = "com.work.dashboard"' 'KEYRING_SERVICE: &str = "com.work.dashboard.quality"'
Set-DashboardTestValue 'src-tauri/src/token_secure.rs' 'APP_DIR_NAME: &str = "업무 대시보드"' 'APP_DIR_NAME: &str = "Dashboard QA"'
Set-DashboardTestValue 'src/token-store.js' "TOKEN_DIR_NAME = '업무 대시보드'" "TOKEN_DIR_NAME = 'Dashboard QA'"
Set-DashboardTestValue 'src/store.js' 'AppData: 4' 'AppData: 14'
Set-DashboardTestValue 'src/js/account.js' 'const APP_DATA = 4;' 'const APP_DATA = 14;'
Set-DashboardTestValue 'src-tauri/Cargo.toml' 'name        = "work-dashboard"' 'name        = "work-dashboard-qa"'
Set-DashboardTestValue 'src-tauri/Cargo.lock' 'name = "work-dashboard"' 'name = "work-dashboard-qa"'
return $stage.FullName
