// oauth.rs — OAuth 콜백 로컬 서버
//
// 동작 흐름:
//   1. start() 호출 → 백그라운드 스레드에서 127.0.0.1:59123 리슨
//   2. 브라우저에서 /?code=XXXX&... 요청 수신
//   3. 브라우저에 "인증 완료" HTML 응답
//   4. code 값을 Tauri 이벤트 "auth-code" 로 프론트엔드에 emit
//   5. 서버 종료 (단발성 — 1회 요청 처리 후 스레드 종료)
//
// ⚠ 절대 금지: 이 파일에서 Google API 토큰 교환 시도 금지
//   (토큰 교환은 3단계에서 JS fetch 로 수행)

use std::time::Duration;
use tauri::Emitter;
use tiny_http::{Header, Response, Server};

/// OAuth 콜백 서버가 리슨할 포트 (Google Cloud Console 리디렉션 URI 와 일치해야 함)
const CALLBACK_PORT: u16 = 59123;

/// 콜백 대기 최대 시간 (초) — 사용자가 브라우저에서 인증을 완료할 때까지
const TIMEOUT_SECS: u64 = 120;

/// 바인딩에 성공한 뒤에만 브라우저 로그인을 허용한다.
pub fn start(app: tauri::AppHandle, state: String) -> Result<(), String> {
    if state.len() != 64 || !state.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("Google 로그인 요청 형식이 올바르지 않습니다".into());
    }
    let server = Server::http(("127.0.0.1", CALLBACK_PORT))
        .map_err(|_| "Google 로그인 대기 포트를 열 수 없습니다")?;
    std::thread::Builder::new()
        .spawn(move || run_server(app, server, &state))
        .map_err(|_| "Google 로그인 대기를 시작하지 못했습니다")?;
    Ok(())
}

fn callback_code(url: &str, state: &str) -> Option<String> {
    if extract_query_param(url, "state").as_deref() != Some(state) {
        return None;
    }
    extract_query_param(url, "code").filter(|code| !code.is_empty())
}

fn run_server(app: tauri::AppHandle, server: Server, state: &str) {
    match server.recv_timeout(Duration::from_secs(TIMEOUT_SECS)) {
        Ok(Some(request)) => {
            if let Some(code) = callback_code(request.url(), state) {
                let mut response = Response::from_string(success_html());
                if let Ok(header) = Header::from_bytes(b"Content-Type", b"text/html; charset=utf-8") {
                    response.add_header(header);
                }
                let _ = request.respond(response);
                let _ = app.emit("auth-code", code);
            } else {
                let _ = request.respond(Response::from_string("Login cancelled or invalid.").with_status_code(400));
                let _ = app.emit("auth-code-error", "invalid_callback");
            }
        }
        Ok(None) => { let _ = app.emit("auth-code-error", "timeout"); }
        Err(_) => { let _ = app.emit("auth-code-error", "recv_error"); }
    }
}

#[cfg(test)]
mod tests {
    use super::callback_code;

    #[test]
    fn oauth_callback_requires_matching_state_and_code() {
        assert_eq!(callback_code("/?code=x%2Fy&state=ok", "ok").as_deref(), Some("x/y"));
        assert!(callback_code("/?code=x&state=wrong", "ok").is_none());
        assert!(callback_code("/?code=x", "ok").is_none());
        assert!(callback_code("/?state=ok&error=cancelled", "ok").is_none());
    }
}

// ── 헬퍼 함수 ──────────────────────────────────────────────────────

/// URL(경로+쿼리) 에서 특정 파라미터 값을 추출한다.
///
/// - 입력 예: `"/?code=4%2F0AX4X&scope=..."` → `Some("4/0AX4X")`
/// - 매칭 실패 시 `None`
fn extract_query_param(url: &str, key: &str) -> Option<String> {
    // '?' 이후의 쿼리스트링만 처리
    let query = url.splitn(2, '?').nth(1)?;

    for pair in query.split('&') {
        let mut kv = pair.splitn(2, '=');
        if let (Some(k), Some(v)) = (kv.next(), kv.next()) {
            if k == key {
                return Some(url_decode(v));
            }
        }
    }
    None
}

/// 최소한의 URL 퍼센트 디코딩.
/// OAuth authorization code 는 base64url 문자만 사용하므로
/// %XX 시퀀스 처리와 '+' → ' ' 변환만 처리한다.
fn url_decode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                // 상위 니블
                let hi = (bytes[i + 1] as char).to_digit(16);
                // 하위 니블
                let lo = (bytes[i + 2] as char).to_digit(16);
                if let (Some(h), Some(l)) = (hi, lo) {
                    out.push(char::from((h * 16 + l) as u8));
                    i += 3;
                    continue;
                }
                // 잘못된 인코딩이면 그대로 통과
                out.push('%');
            }
            b'+' => {
                out.push(' ');
            }
            b => {
                out.push(b as char);
            }
        }
        i += 1;
    }
    out
}

/// 인증 완료 후 브라우저에 표시할 HTML (디자인 가이드 준수)
fn success_html() -> String {
    r#"<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>인증 완료 — 업무 대시보드</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Pretendard', 'Noto Sans KR', sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      background: linear-gradient(135deg, #faf5ff 0%, #f0f9ff 50%, #fff7ed 100%);
    }
    .card {
      background: rgba(255, 255, 255, 0.90);
      border: 1px solid #f1f5f9;
      border-radius: 16px;
      padding: 48px 56px;
      text-align: center;
      box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.10),
                  0 2px 4px -2px rgb(0 0 0 / 0.10);
      max-width: 420px;
      width: 90%;
    }
    .icon   { font-size: 48px; margin-bottom: 20px; }
    h2      { color: #1e293b; font-size: 20px; font-weight: 700; margin-bottom: 12px; }
    p       { color: #64748b; font-size: 14px; line-height: 1.6; }
    .badge  {
      display: inline-block;
      margin-top: 20px;
      padding: 4px 12px;
      background: #d1fae5;
      color: #059669;
      border: 1px solid #a7f3d0;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 600;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✅</div>
    <h2>Google 인증 응답을 받았습니다</h2>
    <p>이 창을 닫고 대시보드에서 연결 결과를 확인하세요.</p>
  </div>
</body>
</html>"#
    .to_string()
}
