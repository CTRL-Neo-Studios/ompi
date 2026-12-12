//! What omp's computer use needs from macOS (plans/W36-computer-use.md §3.5, W36.D6): Screen
//! Recording to see windows and Accessibility to act in them. macOS charges both to the app that
//! started omp, which for ompi's sessions is ompi. They are checked, never asked for: asking
//! shows the system's prompt, which only the user's own click should bring up.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    /// `macos`, `windows` or `linux`: only macOS has these switches.
    platform: &'static str,
    /// Whether ompi may record the screen; `None` off macOS.
    screen: Option<bool>,
    /// Whether ompi may control the computer (accessibility); `None` off macOS.
    accessibility: Option<bool>,
}

#[cfg(target_os = "macos")]
mod mac {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        pub fn CGPreflightScreenCaptureAccess() -> bool;
    }
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        pub fn AXIsProcessTrusted() -> u8;
    }
}

#[tauri::command]
pub fn computer_permissions() -> Permissions {
    #[cfg(target_os = "macos")]
    {
        // SAFETY: both only read this process's standing in the privacy database.
        let (screen, accessibility) = unsafe { (mac::CGPreflightScreenCaptureAccess(), mac::AXIsProcessTrusted() != 0) };
        Permissions { platform: "macos", screen: Some(screen), accessibility: Some(accessibility) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        Permissions { platform: if cfg!(windows) { "windows" } else { "linux" }, screen: None, accessibility: None }
    }
}

/// Open System Settings at the pane that grants `pane` (`screen` or `accessibility`).
#[tauri::command]
pub fn computer_open_pane(pane: String) -> Result<(), String> {
    let anchor = match pane.as_str() {
        "screen" => "Privacy_ScreenCapture",
        "accessibility" => "Privacy_Accessibility",
        _ => return Err(format!("no such settings pane: {pane}")),
    };
    if !cfg!(target_os = "macos") {
        return Err("only macOS has this setting".into());
    }
    std::process::Command::new("open")
        .arg(format!("x-apple.systempreferences:com.apple.preference.security?{anchor}"))
        .status()
        .map_err(|e| e.to_string())
        .and_then(|s| if s.success() { Ok(()) } else { Err("System Settings didn't open".into()) })
}
