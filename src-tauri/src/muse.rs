//! Isolated UI-thread WebView2 surface. No Tauri bridge is installed in this view.
use std::{cell::RefCell, sync::mpsc, time::Duration};
use tauri::{Emitter, Manager, WebviewWindow};
use wry::{
    dpi::{PhysicalPosition, PhysicalSize},
    NewWindowResponse, Rect, WebContext, WebView, WebViewBuilder,
};

const HOME: &str = "https://muse.ai/";
const GEMINI: &str = "https://gemini.google.com/app?hl=ko";
type Panel = RefCell<Option<(WebView, WebContext)>>;
thread_local! {
    static MUSE_PANEL: Panel = const { RefCell::new(None) };
    static GEMINI_PANEL: Panel = const { RefCell::new(None) };
}

#[derive(Clone, Copy, serde::Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Muse,
    Personal,
}

impl Provider {
    fn home(self) -> &'static str {
        match self {
            Self::Muse => HOME,
            Self::Personal => GEMINI,
        }
    }
    fn profile(self) -> &'static str {
        match self {
            Self::Muse => "MuseWeb",
            Self::Personal => "GeminiWeb",
        }
    }
}

fn allowed(provider: Provider, value: &str) -> bool {
    navigation(provider, value, false)
}

fn navigation(provider: Provider, value: &str, popup: bool) -> bool {
    let Ok(url) = tauri::Url::parse(value) else {
        return false;
    };
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            if provider == Provider::Personal {
                return (popup
                    && matches!(
                        host,
                        "docs.google.com"
                            | "drive.google.com"
                            | "calendar.google.com"
                            | "tasks.google.com"
                            | "sheets.google.com"
                            | "slides.google.com"
                    ))
                    || matches!(
                        host,
                        "gemini.google.com"
                            | "accounts.google.com"
                            | "myaccount.google.com"
                            | "consent.google.com"
                    );
            }
            [
                "muse.ai",
                "meta.com",
                "facebook.com",
                "instagram.com",
                "meta.ai",
            ]
            .iter()
            .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
        })
}

// This command never accepts a path, browser argument or target URL from the page.
fn open_gemini_chrome() -> Result<(), String> {
    for base in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        let Some(dir) = std::env::var_os(base) else {
            continue;
        };
        let path = std::path::PathBuf::from(dir).join("Google/Chrome/Application/chrome.exe");
        if path.is_absolute()
            && path.is_file()
            && std::process::Command::new(path)
                .arg(format!("--app={GEMINI}"))
                .spawn()
                .is_ok()
        {
            return Ok(());
        }
    }
    Err("Chrome을 열지 못했습니다. 기본 브라우저를 사용하세요.".into())
}

#[derive(serde::Deserialize)]
pub struct Area {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}
impl Area {
    fn rect(self) -> Result<Rect, String> {
        if self.x < 0
            || self.y < 0
            || self.x > 32768
            || self.y > 32768
            || !(1..=32768).contains(&self.width)
            || !(1..=32768).contains(&self.height)
        {
            return Err("창 크기를 확인하세요.".into());
        }
        Ok(Rect {
            position: PhysicalPosition::new(self.x, self.y).into(),
            size: PhysicalSize::new(self.width, self.height).into(),
        })
    }
}

fn panel_ui(
    parent: &WebviewWindow,
    provider: Provider,
    action: &str,
    area: Option<Area>,
) -> Result<(), String> {
    if action == "chrome" && provider == Provider::Personal {
        return open_gemini_chrome();
    }
    if action == "usage" && provider != Provider::Muse {
        return Err("뮤즈에서만 사용량을 확인할 수 있습니다.".into());
    }
    let (current, other) = match provider {
        Provider::Muse => (&MUSE_PANEL, &GEMINI_PANEL),
        Provider::Personal => (&GEMINI_PANEL, &MUSE_PANEL),
    };
    let bounds = area.map(Area::rect).transpose()?;
    if action != "usage" {
        other.with(|slot| -> Result<(), String> {
            let panel = slot.try_borrow().map_err(|_| "비서 전환 중입니다.")?;
            if let Some((view, _)) = panel.as_ref() {
                view.set_visible(false)
                    .map_err(|_| "이전 비서 창을 숨기지 못했습니다.")?;
            }
            Ok(())
        })?;
    }
    current.with(|slot| {
        let mut active = slot
            .try_borrow_mut()
            .map_err(|_| "업무비서 시작 중입니다.")?;
        if action == "usage" {
            if let Some((view, _)) = active.as_ref() {
                let url = view.url().map_err(|_| "주소를 확인할 수 없습니다.")?;
                if !allowed(provider, &url)
                    || !tauri::Url::parse(&url)
                        .ok()
                        .is_some_and(|u| matches!(u.host_str(), Some("muse.ai" | "www.muse.ai")))
                {
                    return Ok(());
                }
                let host = parent.clone();
                view.evaluate_script_with_callback(include_str!("read-usage.js"), move |json| {
                    if let Ok((value, reset)) = serde_json::from_str::<(f64, String)>(&json) {
                        if (0.0..=100.0).contains(&value)
                            && reset.chars().count() <= 110
                            && !reset.chars().any(char::is_control)
                        {
                            let _ = host.emit("muse-weekly", (value, reset));
                        }
                    }
                })
                .map_err(|_| "뮤즈 설정에서 주간 사용량을 확인하세요.")?;
            }
            return Ok(());
        }
        if action == "hide" {
            if let Some((view, _)) = active.as_ref() {
                view.set_visible(false)
                    .map_err(|_| "업무비서 창을 숨기지 못했습니다.")?;
            }
            return Ok(());
        }
        if !matches!(action, "show" | "reload" | "focus" | "home") {
            return Err("지원하지 않는 동작입니다.".into());
        }
        let rect = bounds.ok_or("업무비서 영역이 없습니다.")?;
        if active.is_none() {
            let data = parent
                .path()
                .app_local_data_dir()
                .map_err(|_| "프로필 위치를 확인하세요.")?;
            let mut context = WebContext::new(Some(data.join(provider.profile())));
            let nav = parent.clone();
            let popup = parent.clone();
            let builder = WebViewBuilder::new_with_web_context(&mut context)
                .with_url(provider.home())
                .with_bounds(rect)
                .with_focused(false)
                .with_devtools(false)
                .with_navigation_handler(move |url| {
                    if allowed(provider, &url) {
                        return true;
                    }
                    let _ = nav.emit("muse-blocked", ());
                    false
                })
                .with_new_window_req_handler(move |url, _| {
                    if navigation(provider, &url, true) {
                        NewWindowResponse::Allow
                    } else {
                        let _ = popup.emit("muse-blocked", ());
                        NewWindowResponse::Deny
                    }
                });
            // Keep Muse's download policy. Let WebView2 handle user downloads in Gemini.
            let builder = if provider == Provider::Muse {
                builder.with_download_started_handler(|_, _| false)
            } else {
                builder
            };
            let view = builder
                .build_as_child(parent)
                .map_err(|_| "업무비서 웹 화면을 열지 못했습니다.")?;
            *active = Some((view, context));
        }
        if let Some((view, _)) = active.as_ref() {
            view.set_bounds(rect)
                .map_err(|_| "창 크기를 바꾸지 못했습니다.")?;
            view.set_visible(true)
                .map_err(|_| "창을 표시하지 못했습니다.")?;
            match action {
                "reload" => view.reload(),
                "focus" => view.focus(),
                "home" => view.load_url(provider.home()),
                _ => Ok(()),
            }
            .map_err(|_| "업무비서를 다시 열어 주세요.")?;
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn muse_panel(
    window: WebviewWindow,
    provider: Provider,
    action: String,
    area: Option<Area>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("대시보드에서만 실행할 수 있습니다.".into());
    }
    let (send, recv) = mpsc::channel();
    let parent = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = send.send(panel_ui(&parent, provider, &action, area));
        })
        .map_err(|_| "창 요청을 전달하지 못했습니다.")?;
    tauri::async_runtime::spawn_blocking(move || recv.recv_timeout(Duration::from_secs(25)))
        .await
        .map_err(|_| "창 요청이 중단됐습니다.")?
        .map_err(|_| "창이 응답하지 않습니다. 다시 시도하세요.")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origin_scope() {
        assert!(allowed(Provider::Muse, HOME) && allowed(Provider::Muse, "https://auth.meta.com/"));
        for s in [
            "http://muse.ai",
            "https://muse.ai.example.org",
            "https://notmuse.ai",
            "https://muse.ai@other.example",
            "file:///C:/",
            "tauri://localhost",
            "https://muse.ai:9443",
        ] {
            assert!(!allowed(Provider::Muse, s));
        }
    }
    #[test]
    fn personal_profile_and_origins() {
        use Provider::{Muse, Personal};
        assert_ne!(Muse.profile(), Personal.profile());
        assert_eq!(Muse.profile(), "MuseWeb");
        assert!(allowed(Personal, Personal.home()));
        assert!(allowed(
            Personal,
            "https://accounts.google.com/ServiceLogin"
        ));
        assert!(!allowed(Muse, GEMINI));
        assert!(navigation(
            Personal,
            "https://docs.google.com/document/",
            true
        ));
        assert!(!navigation(
            Personal,
            "https://docs.google.com.other.example/",
            true
        ));
        for url in [
            HOME,
            "https://gemini.google.com.example.org",
            "https://gemini.google.com:8000",
            "https://other:secret@accounts.google.com",
            "http://gemini.google.com",
            "tauri://localhost",
            "https://generativelanguage.googleapis.com",
            "https://drive.google.com",
        ] {
            assert!(!allowed(Personal, url));
        }
        assert!(serde_json::from_str::<Provider>(r#""gemini""#).is_err());
        assert!(matches!(
            serde_json::from_str::<Provider>(r#""personal""#),
            Ok(Personal)
        ));
    }
    #[test]
    fn physical_widget_pixels() {
        assert!(Area {
            x: 40,
            y: 20,
            width: 400,
            height: 500
        }
        .rect()
        .is_ok());
        assert!(Area {
            x: 0,
            y: 0,
            width: 0,
            height: 300
        }
        .rect()
        .is_err());
    }
}
