//! 资源管理器右键 `.bin`：独立悬浮窗烧录到地址 0，不打开主窗口。

use std::env;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

pub const WINDOW_LABEL: &str = "quick-flash";
const CLI_FLAG: &str = "--flash-bin";
const IMPORT_FLAG: &str = "--import-flash";
const FLASHER_ARGS_NAME: &str = "flasher_args.json";

static FLASH_ONLY: AtomicBool = AtomicBool::new(false);
static MAIN_SHOWN: AtomicBool = AtomicBool::new(false);
static PENDING_BIN: Mutex<Option<String>> = Mutex::new(None);
static PENDING_IMPORT: Mutex<Option<String>> = Mutex::new(None);

fn pending_bin() -> std::sync::MutexGuard<'static, Option<String>> {
    PENDING_BIN
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn pending_import() -> std::sync::MutexGuard<'static, Option<String>> {
    PENDING_IMPORT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub fn mark_main_shown() {
    MAIN_SHOWN.store(true, Ordering::SeqCst);
}

pub fn is_flash_only() -> bool {
    FLASH_ONLY.load(Ordering::SeqCst)
}

pub fn main_was_shown() -> bool {
    MAIN_SHOWN.load(Ordering::SeqCst)
}

/// 解析启动参数：`--flash-bin <path>`，或单独传入的 `.bin` 路径。
pub fn parse_flash_bin_args<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args
        .into_iter()
        .map(|s| s.as_ref().trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg == CLI_FLAG {
            if let Some(path) = args.get(i + 1) {
                return Some(
                    normalize_bin_path(path).unwrap_or_else(|| simplify_windows_path(path)),
                );
            }
        }
        if let Some(rest) = arg.strip_prefix("--flash-bin=") {
            return Some(normalize_bin_path(rest).unwrap_or_else(|| simplify_windows_path(rest)));
        }
        i += 1;
    }

    args.iter()
        .skip(1)
        .find_map(|arg| normalize_bin_path(arg))
}

/// 把 Windows verbatim 路径还原成普通路径。
/// `\\?\C:\a.bin` → `C:\a.bin`
/// `\\?\UNC\wsl.localhost\Ubuntu\a.bin` → `\\wsl.localhost\Ubuntu\a.bin`
/// 旧逻辑只剥 `\\?\`，会留下无效的 `UNC\wsl.localhost\...`。
pub fn simplify_windows_path(path: &str) -> String {
    let p = path.trim().trim_matches('"');
    if let Some(rest) = p.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = p.strip_prefix("//?/UNC/") {
        return format!("//{rest}");
    }
    if let Some(rest) = p.strip_prefix(r"\\?\") {
        return rest.to_string();
    }
    // 修复已经被错误剥过前缀的路径
    if p.starts_with(r"UNC\") || p.starts_with("UNC/") {
        return format!(r"\\{}", &p[4..]);
    }
    p.to_string()
}

fn path_to_user_string(path: &Path) -> String {
    simplify_windows_path(&path.to_string_lossy())
}

fn resolve_existing_bin(raw: &str) -> Option<PathBuf> {
    let simplified = simplify_windows_path(raw);
    let candidates = [
        PathBuf::from(raw.trim().trim_matches('"')),
        PathBuf::from(&simplified),
    ];
    for candidate in candidates {
        if candidate
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("bin"))
            && candidate.is_file()
        {
            return Some(candidate);
        }
    }
    None
}

fn normalize_bin_path(raw: &str) -> Option<String> {
    let path = resolve_existing_bin(raw)?;
    let canonical = path.canonicalize().unwrap_or_else(|_| path.clone());
    let usable = PathBuf::from(path_to_user_string(&canonical));
    if usable.is_file() {
        Some(path_to_user_string(&usable))
    } else {
        Some(path_to_user_string(&path))
    }
}

pub fn launched_with_flash_flag() -> bool {
    env::args().any(|arg| {
        arg == CLI_FLAG
            || arg.starts_with("--flash-bin=")
            || arg == IMPORT_FLAG
            || arg.starts_with("--import-flash=")
    })
}

fn file_name_eq(path: &Path, expected: &str) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.eq_ignore_ascii_case(expected))
}

fn resolve_existing_flasher_args(raw: &str) -> Option<PathBuf> {
    let simplified = simplify_windows_path(raw);
    let candidates = [
        PathBuf::from(raw.trim().trim_matches('"')),
        PathBuf::from(&simplified),
    ];
    for candidate in candidates {
        if file_name_eq(&candidate, FLASHER_ARGS_NAME) && candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn normalize_flasher_args_path(raw: &str) -> Option<String> {
    let path = resolve_existing_flasher_args(raw)?;
    let canonical = path.canonicalize().unwrap_or_else(|_| path.clone());
    let usable = PathBuf::from(path_to_user_string(&canonical));
    if usable.is_file() {
        Some(path_to_user_string(&usable))
    } else {
        Some(path_to_user_string(&path))
    }
}

/// 解析 `--import-flash <flasher_args.json>`。
pub fn parse_import_flash_args<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args
        .into_iter()
        .map(|s| s.as_ref().trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg == IMPORT_FLAG {
            if let Some(path) = args.get(i + 1) {
                return Some(
                    normalize_flasher_args_path(path)
                        .unwrap_or_else(|| simplify_windows_path(path)),
                );
            }
        }
        if let Some(rest) = arg.strip_prefix("--import-flash=") {
            return Some(
                normalize_flasher_args_path(rest).unwrap_or_else(|| simplify_windows_path(rest)),
            );
        }
        i += 1;
    }
    None
}

pub fn set_pending_import(path: String) {
    *pending_import() = Some(path);
}

pub fn init_import_from_env() -> Option<String> {
    let path = parse_import_flash_args(env::args())?;
    set_pending_import(path.clone());
    Some(path)
}

#[tauri::command]
pub fn shell_take_pending_import() -> Option<String> {
    pending_import().take()
}

pub fn open_import(app: &AppHandle, path: String) {
    FLASH_ONLY.store(false, Ordering::SeqCst);
    set_pending_import(path.clone());
    crate::window_state::show_main(app);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit("import-flash-config", &path);
    }
}

/// 右键启动时立刻藏掉 debug 控制台，避免闪一下命令行窗口。
pub fn hide_console_for_flash_launch() {
    if !launched_with_flash_flag() {
        return;
    }
    #[cfg(windows)]
    hide_attached_console();
}

#[cfg(windows)]
fn hide_attached_console() {
    use windows::Win32::System::Console::{FreeConsole, GetConsoleWindow};
    use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};

    unsafe {
        let hwnd = GetConsoleWindow();
        if !hwnd.is_invalid() {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
        let _ = FreeConsole();
    }
}

pub fn init_from_env() -> Option<String> {
    let path = parse_flash_bin_args(env::args())?;
    FLASH_ONLY.store(true, Ordering::SeqCst);
    *pending_bin() = Some(path.clone());
    Some(path)
}

pub fn current_bin() -> Option<String> {
    pending_bin().clone()
}

fn set_bin(path: String) {
    *pending_bin() = Some(path);
}

#[tauri::command]
pub fn quick_flash_get_bin() -> Option<String> {
    current_bin()
}

#[tauri::command]
pub fn quick_flash_close(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 打开（或复用）悬浮烧录窗；按需保持主窗口隐藏。
pub fn open_window(app: &AppHandle, path: String) -> Result<(), String> {
    set_bin(path.clone());

    if is_flash_only() && !main_was_shown() {
        if let Some(main) = app.get_webview_window("main") {
            let _ = main.hide();
        }
    }

    if let Some(existing) = app.get_webview_window(WINDOW_LABEL) {
        let _ = existing.emit("quick-flash-bin", &path);
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("quick-flash.html".into()),
    )
    .title("烧录 BIN")
    .inner_size(420.0, 540.0)
    .min_inner_size(360.0, 420.0)
    .resizable(true)
    .always_on_top(true)
    .center()
    .visible(true)
    .focused(true)
    .build()
    .map_err(|e| format!("创建烧录窗口失败: {e}"))?;

    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            if is_flash_only() && !main_was_shown() {
                handle.exit(0);
            }
        }
    });

    Ok(())
}

pub fn handle_second_instance(app: &AppHandle, argv: Vec<String>) {
    if let Some(path) = parse_flash_bin_args(&argv) {
        if let Err(e) = open_window(app, path) {
            eprintln!("[quick-flash] {e}");
        }
        return;
    }

    if let Some(path) = parse_import_flash_args(&argv) {
        open_import(app, path);
        return;
    }

    FLASH_ONLY.store(false, Ordering::SeqCst);
    crate::window_state::show_main(app);
}

/// 在 Windows 上为 `.bin` 注册当前用户右键菜单（无需管理员）。
pub fn register_context_menu() {
    #[cfg(windows)]
    {
        if let Err(e) = register_windows_bin_menu() {
            eprintln!("[quick-flash] 注册右键菜单失败: {e}");
        }
        if let Err(e) = register_windows_flasher_args_menu() {
            eprintln!("[quick-flash] 注册 flasher_args.json 右键菜单失败: {e}");
        }
    }
}

#[cfg(windows)]
fn register_windows_bin_menu() -> Result<(), String> {
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    let exe = env::current_exe().map_err(|e| format!("读取程序路径失败: {e}"))?;
    let exe = path_to_user_string(&exe.canonicalize().unwrap_or(exe));

    let menu_key = r"Software\Classes\SystemFileAssociations\.bin\shell\WheatESPTools.Flash";
    let command_key =
        r"Software\Classes\SystemFileAssociations\.bin\shell\WheatESPTools.Flash\command";
    let command = format!("\"{exe}\" {CLI_FLAG} \"%1\"");
    let icon = format!("\"{exe}\",0");

    set_hkcu_sz(menu_key, None, "快速烧录")?;
    set_hkcu_sz(menu_key, Some("Icon"), &icon)?;
    set_hkcu_sz(command_key, None, &command)?;

    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
    Ok(())
}

#[cfg(windows)]
fn register_windows_flasher_args_menu() -> Result<(), String> {
    use windows::Win32::UI::Shell::{SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST};

    let exe = env::current_exe().map_err(|e| format!("读取程序路径失败: {e}"))?;
    let exe = path_to_user_string(&exe.canonicalize().unwrap_or(exe));

    // 仅对文件名恰好为 flasher_args.json 的文件显示
    let menu_key = r"Software\Classes\*\shell\WheatESPTools.ImportFlasherArgs";
    let command_key = r"Software\Classes\*\shell\WheatESPTools.ImportFlasherArgs\command";
    let command = format!("\"{exe}\" {IMPORT_FLAG} \"%1\"");
    let icon = format!("\"{exe}\",0");

    set_hkcu_sz(menu_key, None, "导入到 Wheat ESP Tools")?;
    set_hkcu_sz(menu_key, Some("Icon"), &icon)?;
    set_hkcu_sz(
        menu_key,
        Some("AppliesTo"),
        "System.FileName:=\"flasher_args.json\"",
    )?;
    set_hkcu_sz(command_key, None, &command)?;

    unsafe {
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
    }
    Ok(())
}

#[cfg(windows)]
fn set_hkcu_sz(subkey: &str, value_name: Option<&str>, data: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::WIN32_ERROR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, REG_SZ,
    };

    let subkey_w = wide(subkey);
    let mut key = HKEY::default();
    let status: WIN32_ERROR = unsafe {
        RegCreateKeyW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey_w.as_ptr()),
            &mut key,
        )
    };
    if status.is_err() {
        return Err(format!("打开注册表失败: {subkey} ({status:?})"));
    }

    let data_w = wide(data);
    let name_w = value_name.map(wide);
    let name_ptr = name_w
        .as_ref()
        .map(|v| PCWSTR(v.as_ptr()))
        .unwrap_or(PCWSTR::null());
    let bytes =
        unsafe { std::slice::from_raw_parts(data_w.as_ptr() as *const u8, data_w.len() * 2) };
    let set_status = unsafe { RegSetValueExW(key, name_ptr, Some(0), REG_SZ, Some(bytes)) };
    unsafe {
        let _ = RegCloseKey(key);
    }
    if set_status.is_err() {
        return Err(format!("写入注册表失败: {subkey} ({set_status:?})"));
    }
    Ok(())
}

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}
