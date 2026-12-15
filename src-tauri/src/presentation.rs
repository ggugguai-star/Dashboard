//! Preserve the user's file association. Only handle a missing PPT association on Windows.
use std::path::Path;

fn presentation_extension(path: &Path) -> Option<&'static str> {
    if !path.is_absolute() {
        return None;
    }
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "ppt" => Some(".ppt"),
        "pptx" => Some(".pptx"),
        _ => None,
    }
}

#[cfg(windows)]
fn needs_association(ext: &str) -> bool {
    #[link(name = "shlwapi")]
    extern "system" {
        fn AssocQueryStringW(
            flags: u32,
            kind: u32,
            ext: *const u16,
            verb: *const u16,
            result: *mut u16,
            size: *mut u32,
        ) -> i32;
    }
    let extension: Vec<u16> = ext.encode_utf16().chain([0]).collect();
    let verb: Vec<u16> = "open".encode_utf16().chain([0]).collect();
    let mut buffer = vec![0u16; 32768];
    let mut size = buffer.len() as u32;
    // ASSOCSTR_EXECUTABLE. Inputs are nul-terminated and size is the buffer length in WCHARs.
    let status = unsafe {
        AssocQueryStringW(
            0,
            2,
            extension.as_ptr(),
            verb.as_ptr(),
            buffer.as_mut_ptr(),
            &mut size,
        )
    };
    if status != 0 {
        return status as u32 == 0x80070483;
    } // ERROR_NO_ASSOCIATION
    let value = String::from_utf16_lossy(buffer.split(|c| *c == 0).next().unwrap_or_default());
    Path::new(&value)
        .file_name()
        .is_some_and(|s| s.eq_ignore_ascii_case("OpenWith.exe"))
}

#[tauri::command]
pub fn try_open_presentation(window: tauri::WebviewWindow, path: String) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("대시보드에서만 열 수 있습니다.".into());
    }
    #[cfg(windows)]
    {
        let file = Path::new(&path);
        let Some(ext) = presentation_extension(file) else {
            return Ok(false);
        };
        if !needs_association(ext) || !file.is_file() {
            return Ok(false);
        }
        for key in ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"] {
            let Some(root) = std::env::var_os(key) else {
                continue;
            };
            let exe = Path::new(&root).join("Microsoft Office/root/Office16/POWERPNT.EXE");
            if exe.is_absolute() && exe.is_file() {
                return std::process::Command::new(exe)
                    .arg(file)
                    .spawn()
                    .map(|_| true)
                    .map_err(|_| "PowerPoint로 파일을 열지 못했습니다.".into());
            }
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_absolute_ppt_documents() {
        let root = std::env::temp_dir();
        assert_eq!(
            presentation_extension(&root.join("업무 자료.PPTX")),
            Some(".pptx")
        );
        assert_eq!(presentation_extension(&root.join("자료.ppt")), Some(".ppt"));
        for name in ["file.pptx.exe", "example.lnk", "slides.pptm", "test.pdf"] {
            assert!(presentation_extension(&root.join(name)).is_none());
        }
        assert!(presentation_extension(Path::new("relative.ppt")).is_none());
    }
}
