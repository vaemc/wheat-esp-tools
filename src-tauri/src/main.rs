// Windows 下一律走 GUI 子系统，避免 debug / 右键启动时弹出命令行窗口。
#![cfg_attr(windows, windows_subsystem = "windows")]

use btleplug::api::Peripheral;
use btleplug::api::{Central, CentralEvent, Manager as _, ScanFilter};
use btleplug::platform::{Adapter, Manager, PeripheralId};
use esp_nvs_partition_tool::partition::{DataValue, EntryContent, NvsEntry};
use esp_nvs_partition_tool::NvsPartition;
use futures::stream::StreamExt;
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime};
use tauri::{Emitter, Listener, WebviewWindow};

static BLE_SCANNING: AtomicBool = AtomicBool::new(false);

struct BleScanFlagGuard;
impl Drop for BleScanFlagGuard {
    fn drop(&mut self) {
        BLE_SCANNING.store(false, Ordering::SeqCst);
    }
}

mod ble_gatt;
mod classic_bluetooth;
mod coredump;
mod espflash_ops;
mod font;
mod image;
mod mmap;
mod quick_flash;
mod serial;
mod window_state;

// Learn more about Tauri commands at https://tauri.app/v1/guides/features/command

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct BleDevice {
    pub address: String,
    pub local_name: String,
    pub rssi: i16,
    pub manufacturer_data: HashMap<u16, Vec<u8>>,
    pub services: Vec<String>,
    pub service_data: HashMap<String, Vec<u8>>,
    pub adv: Vec<u8>,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
struct NvsKeyValue {
    namespace: String,
    key: String,
    value_type: String,
    value: String,
    /// 是否为二进制类型（前端用于禁止内联编辑，避免乱码写回）
    is_binary: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
struct NvsEdit {
    /// "update" | "delete" | "add"
    op: String,
    namespace: String,
    key: String,
    /// 仅当 op = update | add 时使用；与 NvsKeyValue.value_type 同义
    value_type: Option<String>,
    /// 用户输入的字符串值（按 value_type 解析）
    value: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
struct NvsRebuildSummary {
    save_path: String,
    written_size: u64,
    entries: usize,
}

fn format_nvs_value(value: &DataValue) -> String {
    match value {
        DataValue::Binary(bytes) => {
            if bytes.iter().all(|b| b.is_ascii_graphic() || *b == b' ') {
                String::from_utf8_lossy(bytes).into_owned()
            } else {
                format!(
                    "0x{}",
                    bytes.iter().map(|b| format!("{b:02x}")).collect::<String>()
                )
            }
        }
        other => other.to_string(),
    }
}

fn entry_to_row(entry: &NvsEntry) -> Option<NvsKeyValue> {
    if entry.namespace.is_empty() || entry.key.is_empty() {
        return None;
    }
    match &entry.content {
        EntryContent::Data(value) => Some(NvsKeyValue {
            namespace: entry.namespace.clone(),
            key: entry.key.clone(),
            value_type: value.encoding_str().to_string(),
            value: format_nvs_value(value),
            is_binary: matches!(value, DataValue::Binary(_)),
        }),
        EntryContent::File { .. } => None,
    }
}

/// 将整数字符串（10 进制 / 0x.. / 0b..）解析为 i128，再按目标类型再做一次范围检查
fn parse_signed(s: &str) -> Result<i128, String> {
    let v = s.trim();
    let (neg, body) = match v.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, v),
    };
    let n = if let Some(hex) = body.strip_prefix("0x").or_else(|| body.strip_prefix("0X")) {
        i128::from_str_radix(hex, 16).map_err(|e| format!("无效的十六进制数: {e}"))?
    } else if let Some(bin) = body.strip_prefix("0b").or_else(|| body.strip_prefix("0B")) {
        i128::from_str_radix(bin, 2).map_err(|e| format!("无效的二进制数: {e}"))?
    } else {
        body.parse::<i128>()
            .map_err(|e| format!("无效的整数: {e}"))?
    };
    Ok(if neg { -n } else { n })
}

fn parse_unsigned(s: &str) -> Result<u128, String> {
    let v = s.trim();
    let body = v.strip_prefix('+').unwrap_or(v);
    if body.starts_with('-') {
        return Err("不允许的负数".into());
    }
    if let Some(hex) = body.strip_prefix("0x").or_else(|| body.strip_prefix("0X")) {
        u128::from_str_radix(hex, 16).map_err(|e| format!("无效的十六进制数: {e}"))
    } else if let Some(bin) = body.strip_prefix("0b").or_else(|| body.strip_prefix("0B")) {
        u128::from_str_radix(bin, 2).map_err(|e| format!("无效的二进制数: {e}"))
    } else {
        body.parse::<u128>().map_err(|e| format!("无效的整数: {e}"))
    }
}

fn parse_hex_bytes(s: &str) -> Result<Vec<u8>, String> {
    let raw = s.trim();
    let body = raw
        .strip_prefix("0x")
        .or_else(|| raw.strip_prefix("0X"))
        .unwrap_or(raw);
    // 允许中间空白 / 冒号 / 短横，便于粘贴 "AA:BB CC-DD"
    let cleaned: String = body
        .chars()
        .filter(|c| !c.is_whitespace() && *c != ':' && *c != '-' && *c != ',')
        .collect();
    if cleaned.len() % 2 != 0 {
        return Err("十六进制字符串长度必须为偶数".into());
    }
    let mut out = Vec::with_capacity(cleaned.len() / 2);
    let bytes = cleaned.as_bytes();
    for chunk in bytes.chunks(2) {
        let hex = std::str::from_utf8(chunk).map_err(|e| format!("无效的字符: {e}"))?;
        out.push(u8::from_str_radix(hex, 16).map_err(|e| format!("无效的十六进制: {e}"))?);
    }
    Ok(out)
}

/// 把 (value_type, raw_value) 转成 DataValue
fn parse_data_value(value_type: &str, raw_value: &str) -> Result<DataValue, String> {
    let t = value_type.trim().to_ascii_lowercase();
    match t.as_str() {
        "u8" => {
            let v = parse_unsigned(raw_value)?;
            if v > u8::MAX as u128 {
                return Err("u8 超出范围".into());
            }
            Ok(DataValue::U8(v as u8))
        }
        "i8" => {
            let v = parse_signed(raw_value)?;
            if v < i8::MIN as i128 || v > i8::MAX as i128 {
                return Err("i8 超出范围".into());
            }
            Ok(DataValue::I8(v as i8))
        }
        "u16" => {
            let v = parse_unsigned(raw_value)?;
            if v > u16::MAX as u128 {
                return Err("u16 超出范围".into());
            }
            Ok(DataValue::U16(v as u16))
        }
        "i16" => {
            let v = parse_signed(raw_value)?;
            if v < i16::MIN as i128 || v > i16::MAX as i128 {
                return Err("i16 超出范围".into());
            }
            Ok(DataValue::I16(v as i16))
        }
        "u32" => {
            let v = parse_unsigned(raw_value)?;
            if v > u32::MAX as u128 {
                return Err("u32 超出范围".into());
            }
            Ok(DataValue::U32(v as u32))
        }
        "i32" => {
            let v = parse_signed(raw_value)?;
            if v < i32::MIN as i128 || v > i32::MAX as i128 {
                return Err("i32 超出范围".into());
            }
            Ok(DataValue::I32(v as i32))
        }
        "u64" => {
            let v = parse_unsigned(raw_value)?;
            if v > u64::MAX as u128 {
                return Err("u64 超出范围".into());
            }
            Ok(DataValue::U64(v as u64))
        }
        "i64" => {
            let v = parse_signed(raw_value)?;
            if v < i64::MIN as i128 || v > i64::MAX as i128 {
                return Err("i64 超出范围".into());
            }
            Ok(DataValue::I64(v as i64))
        }
        "string" | "str" | "sz" => Ok(DataValue::String(raw_value.to_string())),
        "binary" | "blob" | "blob_data" | "bin" => {
            // 允许 "0xAABB" 或纯十六进制
            Ok(DataValue::Binary(parse_hex_bytes(raw_value)?))
        }
        other => Err(format!("不支持的 NVS 类型: {other}")),
    }
}

fn apply_edits(partition: &mut NvsPartition, edits: &[NvsEdit]) -> Result<(), String> {
    for edit in edits {
        match edit.op.as_str() {
            "delete" => {
                partition
                    .entries
                    .retain(|e| !(e.namespace == edit.namespace && e.key == edit.key));
            }
            "update" => {
                let value_type = edit.value_type.as_deref().ok_or("update 缺少 value_type")?;
                let raw_value = edit.value.as_deref().ok_or("update 缺少 value")?;
                let dv = parse_data_value(value_type, raw_value)
                    .map_err(|e| format!("[{}/{}] {}", edit.namespace, edit.key, e))?;
                let mut hit = false;
                for entry in &mut partition.entries {
                    if entry.namespace == edit.namespace && entry.key == edit.key {
                        entry.set_data(dv);
                        hit = true;
                        break;
                    }
                }
                if !hit {
                    return Err(format!("未找到要更新的键: {}/{}", edit.namespace, edit.key));
                }
            }
            "add" => {
                let value_type = edit.value_type.as_deref().ok_or("add 缺少 value_type")?;
                let raw_value = edit.value.as_deref().ok_or("add 缺少 value")?;
                let dv = parse_data_value(value_type, raw_value)
                    .map_err(|e| format!("[{}/{}] {}", edit.namespace, edit.key, e))?;
                if edit.namespace.is_empty() || edit.key.is_empty() {
                    return Err("新增条目必须填写 namespace 与 key".into());
                }
                if edit.key.len() > 15 {
                    return Err(format!("键长度超过 15: {}", edit.key));
                }
                let exists = partition.entries.iter().any(|e| {
                    e.namespace == edit.namespace && e.key == edit.key
                });
                if exists {
                    return Err(format!(
                        "键已存在，请使用 update: {}/{}",
                        edit.namespace, edit.key
                    ));
                }
                partition.entries.push(NvsEntry::new_data(
                    edit.namespace.clone(),
                    edit.key.clone(),
                    dv,
                ));
            }
            other => return Err(format!("未知的编辑操作: {other}")),
        }
    }
    Ok(())
}

#[tauri::command]
fn parse_nvs_partition(path: &str) -> Result<Vec<NvsKeyValue>, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取文件失败: {e}"))?;
    let partition =
        NvsPartition::try_from_bytes(bytes).map_err(|e| format!("解析 NVS 分区失败: {e}"))?;
    Ok(partition.entries.iter().filter_map(entry_to_row).collect())
}

/// 在原 NVS 二进制基础上应用编辑，重新生成**等大小**的分区文件。
///
/// 目标大小一律取源 bin 自身长度（须为 0x1000 对齐），避免前端再传一份易漂移的 size。
///
/// - source_path: 从设备读取或本地打开的原 NVS bin
/// - edits: 表格中的修改 / 删除 / 新增
/// - save_path: 写入目标 .bin 路径
#[tauri::command]
fn rebuild_nvs_partition(
    source_path: &str,
    edits: Vec<NvsEdit>,
    save_path: &str,
) -> Result<NvsRebuildSummary, String> {
    let bytes = fs::read(source_path).map_err(|e| format!("读取源 NVS 失败: {e}"))?;
    let size = bytes.len() as u64;
    if size == 0 || size % 0x1000 != 0 {
        return Err("源 NVS 大小必须是 4096 (0x1000) 的整数倍".into());
    }

    let mut partition =
        NvsPartition::try_from_bytes(bytes).map_err(|e| format!("解析源 NVS 分区失败: {e}"))?;

    apply_edits(&mut partition, &edits)?;
    write_partition_blob(partition, size, save_path)
}

fn write_partition_blob(
    partition: NvsPartition,
    size: u64,
    save_path: &str,
) -> Result<NvsRebuildSummary, String> {
    // 防止异常 size 导致巨量分配（最大 64 MiB）
    if size > 64 * 1024 * 1024 {
        return Err("分区大小超过上限 (64 MiB)".into());
    }

    let entries_count = partition
        .entries
        .iter()
        .filter(|e| !e.namespace.is_empty() && !e.key.is_empty())
        .count();

    let blob = partition
        .generate_partition(size as usize)
        .map_err(|e| format!("生成 NVS 二进制失败: {e}"))?;

    if let Some(parent) = Path::new(save_path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
        }
    }
    let written = blob.len() as u64;
    fs::write(save_path, blob).map_err(|e| format!("写入文件失败: {e}"))?;

    Ok(NvsRebuildSummary {
        save_path: save_path.to_string(),
        written_size: written,
        entries: entries_count,
    })
}

#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
struct FileInfo {
    name: String,
    is_dir: bool,
    is_file: bool,
    len: u64,
    create_time: u64,
}

async fn get_central(manager: &Manager) -> Result<Adapter, String> {
    let adapters = manager
        .adapters()
        .await
        .map_err(|e| format!("获取蓝牙适配器列表失败: {e}"))?;
    adapters
        .into_iter()
        .next()
        .ok_or_else(|| "未找到蓝牙适配器".to_string())
}

async fn emit_ble_device(window: &WebviewWindow, central: &Adapter, id: &PeripheralId) {
    let Ok(peripheral) = central.peripheral(id).await else {
        return;
    };
    let Ok(Some(props)) = peripheral.properties().await else {
        return;
    };

    let service_data: HashMap<String, Vec<u8>> = props
        .service_data
        .into_iter()
        .map(|(uuid, data)| (uuid.to_string(), data))
        .collect();
    // btleplug 未暴露原始 adv 包；此处保留空数组，避免把 service_data 误标为 adv
    let adv: Vec<u8> = Vec::new();

    let mr = BleDevice {
        address: props.address.to_string(),
        local_name: props.local_name.unwrap_or_default(),
        rssi: props.rssi.unwrap_or(0),
        manufacturer_data: props.manufacturer_data,
        services: props.services.iter().map(|x| x.to_string()).collect(),
        service_data,
        adv,
    };

    let _ = window.emit("ble_advertisement_scan_event", &mr);
}

/// 启动 BLE 扫描：校验适配器后立即返回，扫描在后台任务中运行。
#[tauri::command]
async fn start_ble_advertisement_scan(window: WebviewWindow) -> Result<(), String> {
    if BLE_SCANNING.swap(true, Ordering::SeqCst) {
        return Err("BLE 扫描已在进行中".into());
    }

    let start_result: Result<(), String> = async {
        let manager = Manager::new()
            .await
            .map_err(|e| format!("初始化蓝牙失败: {e}"))?;
        let central = get_central(&manager).await?;
        let mut events = central
            .events()
            .await
            .map_err(|e| format!("订阅蓝牙事件失败: {e}"))?;
        central
            .start_scan(ScanFilter::default())
            .await
            .map_err(|e| format!("启动 BLE 扫描失败: {e}"))?;

        let (stop_tx, mut stop_rx) = tokio::sync::mpsc::channel::<()>(1);
        let listen = window.listen("stop_ble_advertisement_scan", move |_event| {
            let _ = stop_tx.try_send(());
        });

        tauri::async_runtime::spawn(async move {
            let _flag_guard = BleScanFlagGuard; // panic/提前 return 也清门闩
            let _manager = manager; // 保持 Manager 存活至扫描结束
            loop {
                tokio::select! {
                    _ = stop_rx.recv() => break,
                    event = events.next() => {
                        match event {
                            Some(
                                CentralEvent::DeviceDiscovered(id)
                                | CentralEvent::ManufacturerDataAdvertisement { id, .. }
                                | CentralEvent::ServicesAdvertisement { id, .. }
                                | CentralEvent::ServiceDataAdvertisement { id, .. },
                            ) => {
                                let _ = tokio::time::timeout(
                                    Duration::from_millis(800),
                                    emit_ble_device(&window, &central, &id),
                                )
                                .await;
                            }
                            Some(_) => {}
                            None => break,
                        }
                    }
                }
            }
            let _ = central.stop_scan().await;
            window.unlisten(listen);
        });

        Ok(())
    }
    .await;

    if start_result.is_err() {
        BLE_SCANNING.store(false, Ordering::SeqCst);
    }
    start_result
}

#[tauri::command]
async fn start_classic_bluetooth_scan(window: WebviewWindow) -> Result<(), String> {
    classic_bluetooth::start_classic_scan(window).await
}

#[tauri::command]
fn get_serial_port_list() -> Result<Vec<String>, String> {
    // list_ports_with_details 内部已含 SetupAPI → serialport 回退
    Ok(serial::port_info::list_ports_with_details()?
        .into_iter()
        .map(|p| p.port_name)
        .collect())
}

#[tauri::command]
fn get_serial_port_details() -> Result<Vec<serial::port_info::SerialPortEntry>, String> {
    serial::port_info::list_ports_with_details()
}

/// 应用工作目录：可执行文件所在目录（便携）。
/// 开发时若在 `target/debug|release`，回退到 `src-tauri`，避免把固件写进 target。
///
/// 不要用 `env::current_dir()`：Windows 下双击 / 部分启动方式 cwd 会是 `C:\Windows\System32`。
fn app_workdir() -> std::path::PathBuf {
    let fallback = || env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let Ok(exe) = env::current_exe() else {
        return fallback();
    };
    let Some(mut dir) = exe.parent().map(|p| p.to_path_buf()) else {
        return fallback();
    };

    let folder = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if folder == "debug" || folder == "release" {
        if let Some(target) = dir.parent() {
            let is_target = target
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.eq_ignore_ascii_case("target"))
                .unwrap_or(false);
            if is_target {
                if let Some(src_tauri) = target.parent() {
                    dir = src_tauri.to_path_buf();
                }
            }
        }
    }
    dir
}

#[tauri::command]
fn get_current_dir() -> Result<String, String> {
    Ok(app_workdir().display().to_string())
}

#[tauri::command]
fn open_file_in_explorer(path: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-R", path])
            .status()
            .map_err(|e| format!("打开 Finder 失败: {e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let parent = Path::new(path)
            .parent()
            .map(|p| p.to_path_buf())
            .unwrap_or_else(|| Path::new(".").to_path_buf());
        Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|e| format!("打开文件管理器失败: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
fn open_directory_in_explorer(path: &str) -> Result<(), String> {
    let dir = Path::new(path);
    if !dir.exists() {
        fs::create_dir_all(dir).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    // 去掉 Windows canonicalize 的 \\?\ 前缀，避免资源管理器异常
    let abs = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let abs_str = abs.to_string_lossy();
    let clean = abs_str
        .strip_prefix(r"\\?\")
        .unwrap_or(abs_str.as_ref())
        .to_string();

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&clean)
            .status()
            .map_err(|e| format!("打开 Finder 失败: {e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("打开文件管理器失败: {e}"))?;
        Ok(())
    }
}

#[tauri::command]
fn get_file_info(path: &str) -> Result<FileInfo, String> {
    let metadata = fs::metadata(path).map_err(|e| format!("读取文件信息失败: {e}"))?;
    let name = Path::new(path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());

    let create_time = metadata
        .created()
        .or_else(|_| metadata.modified())
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    Ok(FileInfo {
        name,
        is_dir: metadata.is_dir(),
        is_file: metadata.is_file(),
        len: metadata.len(),
        create_time,
    })
}

#[tauri::command]
async fn probe_gif(path: String) -> Result<image::eaf::GifProbeResult, String> {
    tokio::task::spawn_blocking(move || image::eaf::probe_gif(&path))
        .await
        .map_err(|e| format!("探测 GIF 失败: {e}"))?
}

#[tauri::command]
async fn probe_gif_rich(path: String) -> Result<image::gifcompress::GifRichProbeResult, String> {
    tokio::task::spawn_blocking(move || image::gifcompress::probe_gif_rich(&path))
        .await
        .map_err(|e| format!("探测 GIF 失败: {e}"))?
}

#[tauri::command]
async fn compress_gif(
    window: WebviewWindow,
    path: String,
    options: image::gifcompress::GifCompressOptions,
    job_id: String,
) -> Result<image::gifcompress::GifCompressResult, String> {
    let win = window.clone();
    let jid = job_id.clone();
    let path_for_job = path.clone();

    tokio::task::spawn_blocking(move || {
        let progress_cb: image::gifcompress::ProgressCallback =
            std::sync::Arc::new(move |event| {
                let _ = win.emit("gif_compress_progress", &event);
            });
        image::gifcompress::compress_gif(&path_for_job, options, &jid, Some(progress_cb))
    })
    .await
    .map_err(|e| format!("压缩 GIF 失败: {e}"))?
}

#[tauri::command]
async fn encode_rgba_dump_to_gif(
    window: WebviewWindow,
    path: String,
    options: image::gifcompress::GifCompressOptions,
    job_id: String,
) -> Result<image::gifcompress::GifCompressResult, String> {
    let win = window.clone();
    let jid = job_id.clone();
    let path_for_job = path.clone();

    tokio::task::spawn_blocking(move || {
        let progress_cb: image::gifcompress::ProgressCallback =
            std::sync::Arc::new(move |event| {
                let _ = win.emit("gif_compress_progress", &event);
            });
        image::gifcompress::encode_rgba_dump_to_gif(&path_for_job, options, &jid, Some(progress_cb))
    })
    .await
    .map_err(|e| format!("编码 GIF 失败: {e}"))?
}

#[tauri::command]
async fn probe_mmap_assets_dir(dir: String) -> Result<mmap::MmapProbeResult, String> {
    tokio::task::spawn_blocking(move || mmap::probe_mmap_assets_dir(&dir))
        .await
        .map_err(|e| format!("探测资源目录失败: {e}"))?
}

#[tauri::command]
async fn pack_mmap_assets(
    dir: String,
    output_path: String,
    auto_generate_index: bool,
) -> Result<mmap::MmapPackResult, String> {
    tokio::task::spawn_blocking(move || {
        mmap::pack_mmap_assets(&dir, &output_path, auto_generate_index)
    })
    .await
    .map_err(|e| format!("打包任务失败: {e}"))?
}

#[tauri::command]
async fn preview_mmap_index_from_dir(dir: String) -> Result<mmap::MmapIndexPreview, String> {
    tokio::task::spawn_blocking(move || mmap::preview_mmap_index_from_dir(&dir))
        .await
        .map_err(|e| format!("预览映射表失败: {e}"))?
}

#[tauri::command]
async fn preview_mmap_index_from_bin(bin_path: String) -> Result<mmap::MmapIndexPreview, String> {
    tokio::task::spawn_blocking(move || mmap::preview_mmap_index_from_bin(&bin_path))
        .await
        .map_err(|e| format!("解析映射表失败: {e}"))?
}

#[tauri::command]
async fn preview_or_build_index_json(
    dir: String,
    auto_generate: bool,
) -> Result<mmap::IndexJsonPreview, String> {
    tokio::task::spawn_blocking(move || mmap::resolve_index_json(&dir, auto_generate))
        .await
        .map_err(|e| format!("预览 index.json 失败: {e}"))?
}

#[tauri::command]
async fn preview_index_json_from_bin(bin_path: String) -> Result<mmap::IndexJsonPreview, String> {
    tokio::task::spawn_blocking(move || mmap::preview_index_json_from_bin(&bin_path))
        .await
        .map_err(|e| format!("从 .bin 提取 index.json 失败: {e}"))?
}

#[tauri::command]
async fn convert_gif_to_eaf(
    window: WebviewWindow,
    path: String,
    options: image::eaf::EafConvertOptions,
    job_id: String,
) -> Result<image::eaf::EafConvertResult, String> {
    let win = window.clone();
    let jid = job_id.clone();
    let path_for_job = path.clone();

    tokio::task::spawn_blocking(move || {
        let progress_cb: image::eaf::ProgressCallback = std::sync::Arc::new(move |event| {
            let _ = win.emit("eaf_convert_progress", &event);
        });
        image::eaf::convert_gif_to_eaf(&path_for_job, options, &jid, Some(progress_cb))
    })
    .await
    .map_err(|e| format!("转换任务失败: {e}"))?
}

#[tauri::command]
fn to_ident_pinyin(text: String) -> String {
    font::pinyin_ident::to_ident_pinyin(&text)
}

#[tauri::command]
async fn convert_lvgl_font(
    window: WebviewWindow,
    font_file_name: String,
    options: font::lvgl::LvglFontConvertOptions,
    job_id: String,
    font_path: Option<String>,
    font_bytes: Option<Vec<u8>>,
) -> Result<font::lvgl::LvglFontConvertResult, String> {
    let win = window.clone();
    let jid = job_id.clone();

    tokio::task::spawn_blocking(move || {
        let bytes = if let Some(path) = font_path.as_ref() {
            if path.trim().is_empty() {
                return Err("字体路径为空".into());
            }
            std::fs::read(path).map_err(|e| format!("读取字体文件失败: {e}"))?
        } else if let Some(b) = font_bytes {
            if b.is_empty() {
                return Err("字体数据为空".into());
            }
            b
        } else {
            return Err("未提供字体路径或字节数据".into());
        };

        let progress_cb: font::lvgl::ProgressCallback = std::sync::Arc::new(move |event| {
            let _ = win.emit("lvgl_font_progress", &event);
        });
        font::lvgl::convert_lvgl_font(&bytes, &font_file_name, options, &jid, Some(progress_cb))
    })
    .await
    .map_err(|e| format!("字体转换任务失败: {e}"))?
}

/// 从已有 LVGL 字体 `.c` 提取全部字符（填入符号编辑框）。
#[tauri::command]
async fn extract_lvgl_font_chars(
    path: Option<String>,
    content: Option<String>,
) -> Result<font::lvgl::ExtractLvglFontCharsResult, String> {
    tokio::task::spawn_blocking(move || {
        if let Some(p) = path.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
            font::lvgl::extract_from_path(p)
        } else if let Some(c) = content {
            font::lvgl::extract_from_source(&c, "inline.c".into())
        } else {
            Err("未提供 LVGL 字体 C 文件路径或内容".into())
        }
    })
    .await
    .map_err(|e| format!("提取字符任务失败: {e}"))?
}

fn main() {
    quick_flash::hide_console_for_flash_launch();

    let work = app_workdir();
    if let Err(e) = env::set_current_dir(&work) {
        eprintln!("设置工作目录失败 ({work:?}): {e}");
    }

    let flash_bin = quick_flash::init_from_env();
    let import_flash = if flash_bin.is_none() {
        quick_flash::init_import_from_env()
    } else {
        None
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            quick_flash::handle_second_instance(app, argv);
        }))
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ble_gatt::BleGattState::default())
        .invoke_handler(tauri::generate_handler![
            get_serial_port_list,
            get_serial_port_details,
            get_current_dir,
            open_file_in_explorer,
            open_directory_in_explorer,
            get_file_info,
            parse_nvs_partition,
            rebuild_nvs_partition,
            start_ble_advertisement_scan,
            start_classic_bluetooth_scan,
            ble_gatt::ble_connect,
            ble_gatt::ble_disconnect,
            ble_gatt::ble_is_connected,
            ble_gatt::ble_read,
            ble_gatt::ble_write,
            ble_gatt::ble_subscribe,
            ble_gatt::ble_unsubscribe,
            probe_gif,
            probe_gif_rich,
            compress_gif,
            encode_rgba_dump_to_gif,
            convert_gif_to_eaf,
            convert_lvgl_font,
            extract_lvgl_font_chars,
            coredump::coredump_addr2line,
            to_ident_pinyin,
            probe_mmap_assets_dir,
            pack_mmap_assets,
            preview_mmap_index_from_dir,
            preview_mmap_index_from_bin,
            preview_or_build_index_json,
            preview_index_json_from_bin,
            window_state::get_remember_window_state,
            window_state::set_remember_window_state,
            espflash_ops::espflash_write_flash,
            espflash_ops::espflash_read_flash,
            espflash_ops::espflash_erase_flash,
            espflash_ops::espflash_erase_region,
            espflash_ops::espflash_device_info,
            espflash_ops::espflash_merge_bin,
            espflash_ops::espflash_cancel,
            quick_flash::quick_flash_get_bin,
            quick_flash::quick_flash_close,
            quick_flash::shell_take_pending_import,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            quick_flash::register_context_menu();
            window_state::attach(&handle, flash_bin.is_none());
            if let Some(path) = flash_bin.clone() {
                if let Err(e) = quick_flash::open_window(&handle, path) {
                    eprintln!("[quick-flash] {e}");
                    handle.exit(1);
                }
            } else if import_flash.is_some() {
                crate::window_state::show_main(&handle);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            window_state::on_run_event(app_handle, &event);
        });
}
