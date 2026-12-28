//! Flash / 分区相关的 Tauri 命令层。
//!
//! 底层协议由 `crates/wheat-esptool`（esptool 移植版）实现，
//! 本模块负责：参数解析、串口互斥、进度事件适配、错误码转换。
//! 事件契约（`espflash_progress` / `espflash_log` + messageKey）与前端
//! `src/utils/espflash` 保持一致。

mod connect;
mod merge;
mod progress;
mod types;

pub use types::*;

use connect::{
    connect_flasher, is_retryable_read_error, is_retryable_write_error, map_esp_error, parse_after,
    parse_before, parse_flash_mode, parse_u32, patch_flash_mode, read_baud_candidates,
    write_baud_candidates,
};
use progress::{fmt_bytes, OpsSink, ProgressEmitter};
use std::fs;
use std::io::{BufWriter, Read, Write};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::WebviewWindow;
use types::{hex_addr, p};
use wheat_esptool::{flash_size_label, CancelToken, Flasher, Segment};

/// 全局串口互斥：任意时刻只允许一个 Flash 任务。
static FLASH_LOCK: Mutex<()> = Mutex::new(());

/// 当前活跃任务的取消令牌（FLASH_LOCK 保证同时只有一个任务）。
static CANCEL_REGISTRY: Mutex<Option<(String, CancelToken)>> = Mutex::new(None);

fn cancel_registry() -> std::sync::MutexGuard<'static, Option<(String, CancelToken)>> {
    CANCEL_REGISTRY
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// 注册取消令牌；返回的 guard 在任务结束（drop）时自动注销。
fn register_cancel(job_id: &str) -> (CancelToken, CancelGuard) {
    let token = CancelToken::new();
    *cancel_registry() = Some((job_id.to_string(), token.clone()));
    (
        token,
        CancelGuard {
            job_id: job_id.to_string(),
        },
    )
}

struct CancelGuard {
    job_id: String,
}

impl Drop for CancelGuard {
    fn drop(&mut self) {
        let mut reg = cancel_registry();
        if reg.as_ref().is_some_and(|(id, _)| id == &self.job_id) {
            *reg = None;
        }
    }
}

/// 请求停止当前 Flash 任务。`job_id` 为空时取消任意活跃任务。
/// 返回是否有任务被标记取消（实际停止发生在下一个数据包边界）。
#[tauri::command]
pub async fn espflash_cancel(job_id: Option<String>) -> Result<bool, String> {
    let reg = cancel_registry();
    match reg.as_ref() {
        Some((id, token))
            if job_id
                .as_deref()
                .is_none_or(|j| j.is_empty() || j == id) =>
        {
            token.cancel();
            Ok(true)
        }
        _ => Ok(false),
    }
}

struct FlashLockGuard {
    _guard: std::sync::MutexGuard<'static, ()>,
}

fn acquire_lock() -> Result<FlashLockGuard, String> {
    match FLASH_LOCK.try_lock() {
        Ok(guard) => Ok(FlashLockGuard { _guard: guard }),
        Err(std::sync::TryLockError::WouldBlock) => Err("ESPFLASH_BUSY".into()),
        Err(std::sync::TryLockError::Poisoned(poisoned)) => {
            // panic 后恢复互斥，避免永久 BUSY
            Ok(FlashLockGuard {
                _guard: poisoned.into_inner(),
            })
        }
    }
}

async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| format!("task_join_failed:{e}"))?
}

fn map_job_err(emitter: &ProgressEmitter, err: String) -> String {
    if err == "cancelled" {
        // 用户主动停止：单独的 messageKey，前端展示「已停止」而非「失败」
        emitter.phase("error", 100.0, "cancelled");
    } else if err != "ESPFLASH_BUSY" {
        emitter.phase_params("error", 100.0, "failed", p(&[("error", err.clone())]));
    }
    err
}

fn run_job<T>(
    emitter: &ProgressEmitter,
    f: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    match f() {
        Ok(v) => Ok(v),
        Err(e) => Err(map_job_err(emitter, e)),
    }
}

/// 连接完成后打一条「芯片 + Flash 容量」的终端日志。
fn log_chip_info(emitter: &ProgressEmitter, flasher: &Flasher) {
    let flash = flasher
        .flash_size_bytes()
        .map(flash_size_label)
        .unwrap_or_else(|| "?".into());
    emitter.log_key(
        "chipInfo",
        p(&[
            ("chip", flasher.chip_name().to_string()),
            ("flash", flash),
        ]),
    );
}

fn extract_psram(features: &[String]) -> String {
    features
        .iter()
        .find_map(|feature| {
            if feature == "Embedded PSRAM" {
                return Some("Embedded".into());
            }
            let size = feature.strip_prefix("Embedded PSRAM ")?.split_whitespace().next()?;
            let mb = size.strip_suffix("MB")?.parse::<u32>().ok()?;
            (mb > 0).then(|| format!("{mb}MB"))
        })
        .unwrap_or_default()
}

fn read_image(path: &str, limit: u64, too_large: &str) -> Result<Vec<u8>, String> {
    let read_error = |e| format!("read_file_failed:{path}:{e}");
    let file = fs::File::open(path).map_err(read_error)?;
    if file.metadata().map_err(read_error)?.len() > limit {
        return Err(too_large.into());
    }
    // Read at most one extra byte in case the file grew since the metadata check.
    let mut data = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut data)
        .map_err(read_error)?;
    if data.len() as u64 > limit {
        return Err(too_large.into());
    }
    if data.is_empty() {
        return Err(format!("empty_file:{path}"));
    }
    Ok(data)
}

fn load_segment(item: &FlashItem, mode: u8) -> Result<Segment, String> {
    let addr = parse_u32(&item.offset)?;
    let (limit, error) = match item.partition_size {
        // The writer pads to a multiple of four. A partial word cannot fit.
        Some(size) => (u64::from(size & !3), "partition_too_small"),
        None => ((1u64 << 32) - u64::from(addr), "offset_oob"),
    };
    let mut data = read_image(&item.path, limit, error)?;
    // Raw partition data can also start with 0xE9, e.g. OTA sequence 233.
    if item.partition_size.is_none() {
        patch_flash_mode(&mut data, mode);
    }
    data.resize(data.len().next_multiple_of(4), 0xff);
    Ok(Segment { addr, data })
}

/// The end is exclusive. Keep it wide so a wrapping u32 cannot pass the capacity check.
fn validate_range(offset: u32, size: u64, capacity: Option<u32>) -> Result<(), String> {
    let limit = capacity.map_or(1u64 << 32, u64::from);
    if size == 0 {
        return Err("zero_size".into());
    }
    if u64::from(offset).saturating_add(size) > limit {
        return Err(format!("offset_oob:{}:{size}", hex_addr(offset)));
    }
    Ok(())
}

/// Check the padded data before erasing anything. Preserve the caller's write order.
fn validate_segments(segments: &[Segment], capacity: Option<u32>) -> Result<(), String> {
    let mut ranges: Vec<_> = segments.iter().map(|s| (s.addr, s.data.len() as u64)).collect();
    ranges.sort_unstable();
    let mut previous_end = 0;
    for (offset, size) in ranges {
        validate_range(offset, size, capacity)?;
        if u64::from(offset) < previous_end {
            return Err(format!("segment_overlap:{}", hex_addr(offset)));
        }
        previous_end = u64::from(offset) + size;
    }
    Ok(())
}

#[tauri::command]
pub async fn espflash_write_flash(
    window: WebviewWindow,
    args: WriteFlashArgs,
) -> Result<(), String> {
    run_blocking(move || {
        let _lock = acquire_lock()?;
        let emitter = ProgressEmitter::new(window, args.job_id.clone(), "write");
        run_job(&emitter, || {
            emitter.phase("starting", 0.0, "writeStarting");

            if args.items.is_empty() {
                return Err("no_segments".into());
            }

            let flash_mode = parse_flash_mode(&args.flash_mode)?;
            let (cancel, _cancel_guard) = register_cancel(&args.job_id);
            let mut segments: Vec<Segment> = Vec::with_capacity(args.items.len());
            let mut total_bytes: u64 = 0;

            for item in &args.items {
                if cancel.is_cancelled() {
                    return Err("cancelled".into());
                }
                let segment = load_segment(item, flash_mode)?;
                emitter.log_key(
                    "segmentInfo",
                    p(&[
                        ("addr", hex_addr(segment.addr)),
                        ("path", item.path.clone()),
                        ("bytes", fmt_bytes(segment.data.len() as u64)),
                    ]),
                );
                total_bytes += segment.data.len() as u64;
                segments.push(segment);
            }
            validate_segments(&segments, None)?;

            let before = parse_before(&args.before);
            let after = parse_after(&args.after);

            let write_base = if args.erase_all { 35.0 } else { 15.0 };
            let write_span = if args.erase_all { 60.0 } else { 80.0 };

            // 大固件 + USB-Serial-JTAG 时 FLASH_DEFL_DATA 易超时：波特率阶梯降速整段重试
            let baud_list = write_baud_candidates(args.baud);
            let mut last_err = String::from("write_failed");
            let mut tried_effective: Vec<u32> = Vec::new();

            for (attempt, baud) in baud_list.iter().copied().enumerate() {
                if cancel.is_cancelled() {
                    return Err("cancelled".into());
                }

                let mut sink = OpsSink::new(&emitter);
                sink.set_write_profile(write_base, write_span, total_bytes, 15.0, 30.0);

                let mut flasher =
                    match connect_flasher(&args.port, baud, before, after, &mut sink) {
                        Ok(f) => f,
                        Err(e) => {
                            last_err = e;
                            if is_retryable_write_error(&last_err) {
                                continue;
                            }
                            return Err(last_err);
                        }
                    };
                flasher.set_cancel_token(cancel.clone());

                let effective_baud = flasher.baud();
                // USB-JTAG 会把高波特封顶；跳过实际速率已试过的候选，避免空转
                if tried_effective.contains(&effective_baud) {
                    let _ = flasher.abort();
                    continue;
                }
                tried_effective.push(effective_baud);

                if attempt == 0 || tried_effective.len() == 1 {
                    log_chip_info(&emitter, &flasher);
                    if args.baud > effective_baud {
                        emitter.log_key(
                            "writeBaudCapped",
                            p(&[
                                ("requested", args.baud.to_string()),
                                ("baud", effective_baud.to_string()),
                            ]),
                        );
                    }
                } else {
                    emitter.log_key(
                        "writeRetryBaud",
                        p(&[
                            ("baud", effective_baud.to_string()),
                            ("error", last_err.clone()),
                        ]),
                    );
                }

                let write_result = (|| -> Result<(), String> {
                    if cancel.is_cancelled() {
                        return Err("cancelled".into());
                    }
                    validate_segments(&segments, flasher.flash_size_bytes())?;
                    if args.erase_all {
                        // OpsSink 会推 eraseAllRunning(15%) / eraseAllDone(30%)
                        flasher.erase_flash(&mut sink).map_err(map_esp_error)?;
                    }
                    flasher
                        .write_flash(&segments, args.verify, &mut sink)
                        .map_err(map_esp_error)
                })();

                match write_result {
                    Ok(()) => {
                        flasher.finish().map_err(map_esp_error)?;
                        emitter.phase("done", 100.0, "writeDone");
                        return Ok(());
                    }
                    Err(e) => {
                        let _ = flasher.abort();
                        last_err = e;
                        if last_err == "cancelled" || !is_retryable_write_error(&last_err) {
                            return Err(last_err);
                        }
                    }
                }
            }

            Err(last_err)
        })
    })
    .await
}

/// Never truncate a prior backup. Remove only incomplete files created by this attempt.
fn save_flash_read(
    path: &str,
    size: u32,
    read: impl FnOnce(&mut BufWriter<fs::File>) -> Result<(), String>,
) -> Result<(), String> {
    let file = fs::File::create_new(path).map_err(|e| format!("create_failed:{path}:{e}"))?;
    let mut writer = BufWriter::new(file);
    let result = read(&mut writer).and_then(|()| {
        writer.flush().map_err(|e| format!("write_failed:{e}"))?;
        let written = writer.get_ref().metadata().map_err(|e| format!("write_failed:{e}"))?.len();
        if written != u64::from(size) {
            return Err(format!("write_failed:{written}/{size}"));
        }
        Ok(())
    });
    drop(writer);
    if result.is_err() {
        let _ = fs::remove_file(path);
    }
    result
}

#[tauri::command]
pub async fn espflash_read_flash(
    window: WebviewWindow,
    args: ReadFlashArgs,
) -> Result<(), String> {
    run_blocking(move || {
        let _lock = acquire_lock()?;
        let emitter = ProgressEmitter::new(window, args.job_id.clone(), "read");
        run_job(&emitter, || {
            emitter.phase("starting", 0.0, "readStarting");

            let offset = parse_u32(&args.offset)?;
            let size_raw = args.size.trim();
            let before = parse_before(&args.before);
            let after = parse_after(&args.after);

            let (cancel, _cancel_guard) = register_cancel(&args.job_id);

            // 读 Flash 对串口更敏感：波特率超限自动封顶，失败按阶梯降速重试
            let baud_list = read_baud_candidates(args.baud);
            let mut last_err = String::from("read_failed");
            let mut size: Option<u32> = None;

            for (attempt, baud) in baud_list.iter().copied().enumerate() {
                if cancel.is_cancelled() {
                    return Err("cancelled".into());
                }
                if attempt > 0 {
                    emitter.log_key(
                        "readRetryBaud",
                        p(&[("baud", baud.to_string()), ("error", last_err.clone())]),
                    );
                } else if args.baud > baud {
                    emitter.log_key(
                        "readBaudCapped",
                        p(&[
                            ("requested", args.baud.to_string()),
                            ("baud", baud.to_string()),
                        ]),
                    );
                }

                let mut sink = OpsSink::new(&emitter);
                let mut flasher =
                    match connect_flasher(&args.port, baud, before, after, &mut sink) {
                        Ok(f) => f,
                        Err(e) => {
                            last_err = e;
                            if is_retryable_read_error(&last_err) {
                                continue;
                            }
                            return Err(last_err);
                        }
                    };
                flasher.set_cancel_token(cancel.clone());

                // 解析读取长度（"ALL" = 从 offset 读到片尾；容量在连接时已探测）
                let read_size = if let Some(s) = size {
                    s
                } else if size_raw.eq_ignore_ascii_case("ALL") {
                    emitter.phase("reading", 12.0, "detectFlashSize");
                    let bytes = match flasher.flash_size_bytes() {
                        Some(b) => b,
                        None => return Err("flash_size_unknown".into()),
                    };
                    if offset >= bytes {
                        return Err(format!(
                            "offset_oob:{}:{}",
                            hex_addr(offset),
                            flash_size_label(bytes)
                        ));
                    }
                    let s = bytes - offset;
                    size = Some(s);
                    s
                } else {
                    let s = parse_u32(size_raw)?;
                    size = Some(s);
                    s
                };

                validate_range(offset, u64::from(read_size), flasher.flash_size_bytes())?;

                if let Some(parent) = PathBuf::from(&args.save_path).parent() {
                    if !parent.as_os_str().is_empty() {
                        fs::create_dir_all(parent).map_err(|e| format!("mkdir_failed:{e}"))?;
                    }
                }

                emitter.emit(
                    "reading",
                    20.0,
                    "readRunning",
                    p(&[
                        ("addr", hex_addr(offset)),
                        ("bytes", fmt_bytes(read_size as u64)),
                        ("baud", baud.to_string()),
                    ]),
                    Some(offset),
                    Some(0),
                    Some(read_size as u64),
                    true,
                );

                let read_result = save_flash_read(&args.save_path, read_size, |writer| {
                    flasher.read_flash(offset, read_size, writer, &mut sink).map_err(map_esp_error)
                });

                match read_result {
                    Ok(()) => {
                        let written = u64::from(read_size);
                        flasher.finish().map_err(map_esp_error)?;
                        emitter.emit(
                            "done",
                            100.0,
                            "readDone",
                            p(&[
                                ("path", args.save_path.clone()),
                                ("bytes", fmt_bytes(written)),
                            ]),
                            Some(offset),
                            Some(written),
                            Some(read_size as u64),
                            true,
                        );
                        return Ok(());
                    }
                    Err(e) => {
                        last_err = e;
                        let _ = flasher.finish();
                        if is_retryable_read_error(&last_err) {
                            continue;
                        }
                        return Err(last_err);
                    }
                }
            }

            Err(last_err)
        })
    })
    .await
}

#[tauri::command]
pub async fn espflash_erase_flash(
    window: WebviewWindow,
    args: EraseFlashArgs,
) -> Result<(), String> {
    run_blocking(move || {
        let _lock = acquire_lock()?;
        let emitter = ProgressEmitter::new(window, args.job_id.clone(), "erase");
        run_job(&emitter, || {
            emitter.phase("starting", 0.0, "eraseStarting");

            let before = parse_before(&args.before);
            let after = parse_after(&args.after);
            let (cancel, _cancel_guard) = register_cancel(&args.job_id);

            let mut sink = OpsSink::new(&emitter);
            // 独立擦除命令：EraseAllStart/Done 落在 25% → 95%，避免长时间停在小百分比
            sink.set_erase_points(25.0, 95.0);
            let mut flasher = connect_flasher(&args.port, args.baud, before, after, &mut sink)?;

            // 擦除一旦下发就无法中断（芯片自行完成），只在开始前响应停止
            if cancel.is_cancelled() {
                let _ = flasher.abort();
                return Err("cancelled".into());
            }
            flasher.erase_flash(&mut sink).map_err(map_esp_error)?;

            flasher.finish().map_err(map_esp_error)?;
            // 终端成功日志已由 sink 的 EraseAllDone 打过，这里只收尾进度条
            emitter.emit("done", 100.0, "eraseAllDone", p(&[]), None, None, None, false);
            Ok(())
        })
    })
    .await
}

#[tauri::command]
pub async fn espflash_erase_region(
    window: WebviewWindow,
    args: EraseRegionArgs,
) -> Result<(), String> {
    run_blocking(move || {
        let _lock = acquire_lock()?;
        let emitter = ProgressEmitter::new(window, args.job_id.clone(), "erase_region");
        run_job(&emitter, || {
            emitter.phase("starting", 0.0, "eraseRegionStarting");

            let offset = parse_u32(&args.offset)?;
            let size = parse_u32(&args.size)?;
            if size == 0 {
                return Err("zero_size".into());
            }

            let before = parse_before(&args.before);
            let after = parse_after(&args.after);
            let (cancel, _cancel_guard) = register_cancel(&args.job_id);

            let mut sink = OpsSink::new(&emitter);
            let mut flasher = connect_flasher(&args.port, args.baud, before, after, &mut sink)?;

            validate_range(offset, u64::from(size), flasher.flash_size_bytes())?;
            // 区域擦除同样只在开始前响应停止
            if cancel.is_cancelled() {
                let _ = flasher.abort();
                return Err("cancelled".into());
            }
            emitter.emit(
                "erasing",
                30.0,
                "eraseRegionRunning",
                p(&[("addr", hex_addr(offset)), ("size", hex_addr(size))]),
                Some(offset),
                None,
                Some(size as u64),
                true,
            );
            flasher.erase_region(offset, size).map_err(map_esp_error)?;

            flasher.finish().map_err(map_esp_error)?;
            emitter.phase("done", 100.0, "eraseRegionDone");
            Ok(())
        })
    })
    .await
}

#[tauri::command]
pub async fn espflash_device_info(
    window: WebviewWindow,
    args: DeviceInfoArgs,
) -> Result<EspDeviceInfoDto, String> {
    run_blocking(move || {
        let _lock = acquire_lock()?;
        let emitter = ProgressEmitter::new(window, args.job_id.clone(), "device_info");
        run_job(&emitter, || {
            emitter.phase("starting", 0.0, "deviceInfoStarting");

            let before = parse_before(&args.before);
            let after = parse_after(&args.after);
            let mut sink = OpsSink::new(&emitter);
            let mut flasher = connect_flasher(&args.port, args.baud, before, after, &mut sink)?;

            emitter.phase("reading", 40.0, "deviceInfoQuery");
            let info = flasher.device_info().map_err(map_esp_error)?;

            let revision = info
                .revision
                .map(|(major, minor)| format!("v{major}.{minor}"))
                .unwrap_or_default();

            let chip_type = info.chip.clone();
            let chip_detail = if revision.is_empty() {
                chip_type.clone()
            } else {
                format!("{chip_type} (revision {revision})")
            };

            emitter.phase("reading", 70.0, "deviceInfoSecurity");
            let security = match flasher.security_info() {
                Ok(Some(sec)) => sec.to_string(),
                Ok(None) => String::new(),
                Err(e) => {
                    emitter.log_key(
                        "securityUnavailable",
                        p(&[("error", map_esp_error(e))]),
                    );
                    String::new()
                }
            };

            let features = info.features.join(", ");
            let psram = extract_psram(&info.features);

            let dto = EspDeviceInfoDto {
                chip_type,
                chip_detail,
                revision,
                mac: info.mac.unwrap_or_default().to_ascii_uppercase(),
                crystal: format!("{} MHz", info.crystal_mhz),
                features,
                flash_size: info
                    .flash_size_bytes
                    .map(flash_size_label)
                    .unwrap_or_default(),
                psram,
                security,
            };

            flasher.finish().map_err(map_esp_error)?;
            emitter.phase_params(
                "done",
                100.0,
                "deviceInfoDone",
                p(&[
                    ("chip", dto.chip_type.clone()),
                    ("flash", dto.flash_size.clone()),
                ]),
            );
            Ok(dto)
        })
    })
    .await
}

#[tauri::command]
pub async fn espflash_merge_bin(
    window: WebviewWindow,
    args: MergeBinArgs,
) -> Result<(), String> {
    // 合并是纯文件操作，不占用串口锁
    run_blocking(move || {
        let emitter = ProgressEmitter::new(window, args.job_id.clone(), "merge");
        run_job(&emitter, || {
            merge::merge_bins(&args.output_path, &args.items, &emitter)
        })
    })
    .await
}

#[cfg(test)]
mod range_tests {
    use super::*;

    pub(super) fn temp_image(label: &str) -> PathBuf {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("wheat-{label}-{}-{stamp}.bin", std::process::id()))
    }

    #[test]
    fn partition_writes_preserve_raw_bytes_and_bound_the_padded_size() {
        let path = temp_image("partition");
        fs::File::create_new(&path).unwrap().write_all(&[0xe9, 0, 0, 0, 1]).unwrap();
        let mut item: FlashItem = serde_json::from_value(serde_json::json!({
            "path": path, "offset": "0x9000", "partitionSize": 8
        })).unwrap();
        let data = load_segment(&item, 2).unwrap().data;
        assert_eq!(data, [0xe9, 0, 0, 0, 1, 0xff, 0xff, 0xff]);
        item.partition_size = Some(7);
        assert_eq!(load_segment(&item, 2).err().unwrap(), "partition_too_small");
        item.partition_size = None;
        assert_eq!(load_segment(&item, 2).unwrap().data[2], 2);
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn psram_labels_require_positive_detection() {
        assert_eq!(extract_psram(&["No Embedded PSRAM".into(), "Unknown Embedded PSRAM".into()]), "");
        assert_eq!(extract_psram(&["Embedded PSRAM 8MB (AP)".into()]), "8MB");
        assert_eq!(extract_psram(&["Embedded PSRAM".into()]), "Embedded");
    }

    fn segment(addr: u32) -> Segment {
        Segment { addr, data: vec![0xff; 8] }
    }

    #[test]
    fn detects_overlap_without_reordering_input() {
        let adjacent = [segment(8), segment(0)];
        assert!(validate_segments(&adjacent, Some(16)).is_ok());
        assert_eq!(adjacent[0].addr, 8);
        let error = validate_segments(&[segment(4), segment(0)], None).unwrap_err();
        assert!(error.starts_with("segment_overlap:"));
    }

    #[test]
    fn read_output_rejects_short_reads_and_preserves_previous_backups() {
        let name = temp_image("read");
        let path = name.to_str().unwrap();
        let write = |out: &mut BufWriter<fs::File>| out.write_all(b"data").map_err(|e| e.to_string());
        assert!(save_flash_read(path, 8, write).is_err());
        assert!(!name.exists());
        save_flash_read(path, 4, write).unwrap();
        assert!(save_flash_read(path, 4, |_| panic!("must not read")).is_err());
        assert_eq!(fs::read(path).unwrap(), b"data");
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn only_retry_transient_read_errors() {
        for e in ["invalid_response:bad_slip_escape:0xff", "invalid_response:bad_md5_frame_len:5",
                  "command_timeout:READ_FLASH", "read_corrupt:md5_mismatch"] {
            assert!(is_retryable_read_error(e));
        }
        for e in ["cancelled", "create_failed:timeout.bin", "offset_oob:0x10", "write_failed:2/4"] {
            assert!(!is_retryable_read_error(e));
        }
    }

    #[test]
    fn checks_capacity_and_address_space_before_io() {
        assert!(validate_segments(&[segment(8)], Some(15)).is_err());
        assert!(validate_range(u32::MAX, 1, None).is_ok());
        assert!(validate_range(u32::MAX, 2, None).is_err());
        assert!(validate_range(0, 0, Some(8)).is_err());
    }
}
