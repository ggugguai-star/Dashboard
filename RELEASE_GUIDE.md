# 업무 대시보드 Windows 빌드와 배포

## 새 PC에서 실행 파일 만들기

Windows x64, WebView2, Visual Studio Build Tools의 C++ 데스크톱 개발 도구와 Windows SDK, Rust stable MSVC x64, Node.js 24와 npm을 준비합니다. [Tauri 준비 안내](https://v2.tauri.app/start/prerequisites/)를 참고하세요. 저장소 루트에서 PowerShell로 실행합니다.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
New-Item -ItemType Directory -Force src/vendor | Out-Null
Copy-Item node_modules/mammoth/mammoth.browser.min.js,node_modules/xlsx/xlsx.mjs,node_modules/pdfjs-dist/legacy/build/pdf.min.mjs,node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs -Destination src/vendor
foreach ($folder in @("cmaps","standard_fonts")) {
    New-Item -ItemType Directory -Force "src/vendor/$folder" | Out-Null
    Copy-Item -Path "node_modules/pdfjs-dist/$folder/*" -Destination "src/vendor/$folder" -Force
}
foreach ($reader in @("mammoth","xlsx","pdfjs-dist")) {
    Copy-Item "node_modules/$reader/LICENSE" "src/vendor/$reader-LICENSE.txt"
}
node --test "src/*.test.mjs"
cargo check --manifest-path src-tauri/Cargo.toml --release --locked
cargo test --manifest-path src-tauri/Cargo.toml --release --locked
npm run tauri -- build --no-bundle --ci -- --locked
```

스티커 원본 `src/diary.svg`나 그림 목록을 수정하면 `node scripts/build-stickers.mjs`로 3배율 PNG를 다시 만들고 `node scripts/build-stickers.mjs --check`로 비교하세요.

각 단계가 성공했는지 확인하세요. 실행 파일은 `src-tauri/target/release/work-dashboard.exe`입니다. 실제 사용자 프로필을 사용하므로 테스트에는 별도 Windows 계정 또는 아래의 격리 빌드를 쓰세요. 일반 사용자에게는 GitHub Releases의 NSIS 설치 파일을 배포합니다.

## 전용 빌드 환경

`scripts/build-local.ps1`은 Windows 사용자별 DashboardBuildTools에 고정한 Node, LLVM, SDK 경로와 Rust를 사용합니다. 이 환경에서 PowerShell 7, Python 3, Chrome을 준비한 뒤 실행합니다. QA 빌드는 별도 앱 식별자·데이터 경로·자격 증명 이름을 사용합니다.

```powershell
py -3 -X utf8 scripts/check-desktop.py
node --test "src/*.test.mjs"
pwsh -NoProfile -File scripts/build-local.ps1 -TestProfile
node scripts/verify-chrome.mjs
node scripts/verify-chrome.mjs --cards
node scripts/verify-chrome.mjs --todo
node scripts/verify-assistant.mjs
node scripts/verify-google-sync.mjs
node scripts/verify-desktop.mjs
```

`config/regression.json`에 검사별 명령과 검증 대상을 기록합니다. 업무비서 및 동기화 Chrome 검사는 합성 자료와 모의 응답을 사용합니다. Windows 검사는 번들에 포함한 PDF와 HWPX 판독기를 전송 직전까지 확인합니다. 전환 측정값은 WebView2의 애니메이션 콜백 간격입니다. 실제 모니터 출력과는 차이가 날 수 있습니다.

## 서명된 설치 파일 배포

1. `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`의 앱 버전과 README 설치 링크를 함께 올립니다. 잠금 파일은 Cargo로 갱신합니다.
2. v3.8.0부터 `dashboard-v2.json`과 이에 대응하는 Tauri 서명 키를 유지합니다. 예전 `latest.json`은 보존합니다. [Tauri 업데이트 서명](https://v2.tauri.app/plugin/updater/#signing-updates)을 따릅니다. 개인키와 비밀번호는 Git에 넣지 마세요. Windows 사용자 보호 저장소 파일은 다른 사용자나 새 PC에서 바로 열 수 없으므로 별도의 안전한 키 백업이 필요합니다.
3. 전용 빌드 환경에서 아래 명령으로 설치 파일, 서명, SHA-256, 업데이트 JSON을 만듭니다. NSIS 내부 실행 파일과 로컬 빌드의 내용이 다르면 패키징을 중단합니다. 서명키는 현재 사용자 보호 저장소 또는 배포 전용 프로세스 환경에서만 읽습니다. 이 명령은 업로드하지 않습니다.

```powershell
pwsh -NoProfile -File scripts/build-local.ps1 -VerifyRust -Installer
node scripts/release.mjs "이번 버전의 주요 변경 사항"
node scripts/verify-update-release.mjs --local
```

4. 검사 성공 후 소스와 루트 `dashboard-v2.json`을 같은 커밋에 포함합니다. 태그 형식은 `v3.8.0`입니다. 그 태그로 GitHub의 초안 릴리스를 만들고 `Outputs/v버전/`의 설치 파일, `.exe.sig`, `SHA256SUMS.txt`, `dashboard-v2.json` 네 파일을 올립니다. 업로드한 파일을 확인한 뒤 정식 최신 릴리스로 게시합니다. 이미 배포한 파일은 교체하지 말고 버전을 올립니다.
5. `node scripts/verify-update-release.mjs`로 GitHub에서 다시 내려받아 파일명·크기 형식·서명·체크섬·최신 JSON 일치를 확인합니다. 업데이트 서명과 Windows Authenticode 인증서는 별개입니다. QA 실행 파일과 OAuth JSON, 사용자 백업, 빌드 로그는 배포하지 않습니다.
