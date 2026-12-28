//! 参数解析与 wheat-esptool 连接封装。

use std::{thread::sleep, time::Duration};

use wheat_esptool::{ConnectConfig, Error as EspError, Flasher, ResetAfter, ResetBefore, USB_SERIAL_JTAG_MAX_BAUD};

use super::progress::OpsSink;

/// Windows 上 hard-reset / 关闭句柄后，USB-Serial-JTAG 等设备可能短暂消失再枚举。
const OPEN_PORT_ATTEMPTS: u32 = 5;
const OPEN_PORT_RETRY_BASE_MS: u64 = 250;

pub fn parse_u32(raw: &str) -> Result<u32, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("empty_offset_or_size".into());
    }
    if let Some(hex) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        return u32::from_str_radix(hex, 16).map_err(|e| format!("invalid_hex:{s}:{e}"));
    }

    // 支持 esptool 常见后缀：64K / 1M / 512KB / 2MB（十进制基数）
    let upper = s.to_ascii_uppercase();
    let (num_part, mult) = if let Some(n) = upper.strip_suffix("MB") {
        (n, 1024u64 * 1024)
    } else if let Some(n) = upper.strip_suffix('M') {
        (n, 1024u64 * 1024)
    } else if let Some(n) = upper.strip_suffix("KB") {
        (n, 1024u64)
    } else if let Some(n) = upper.strip_suffix('K') {
        (n, 1024u64)
    } else {
        (upper.as_str(), 1u64)
    };

    let base = num_part
        .parse::<u64>()
        .map_err(|e| format!("invalid_int:{s}:{e}"))?;
    let value = base
        .checked_mul(mult)
        .ok_or_else(|| format!("size_overflow:{s}"))?;
    u32::try_from(value).map_err(|_| format!("size_overflow:{s}"))
}

pub fn parse_before(raw: &str) -> ResetBefore {
    let key = raw.trim().to_ascii_lowercase().replace('_', "-");
    match key.as_str() {
        "no-reset" | "noreset" => ResetBefore::NoReset,
        "no-reset-no-sync" | "noresetnosync" => ResetBefore::NoResetNoSync,
        "usb-reset" | "usbreset" => ResetBefore::UsbReset,
        _ => ResetBefore::DefaultReset,
    }
}

pub fn parse_after(raw: &str) -> ResetAfter {
    let key = raw.trim().to_ascii_lowercase().replace('_', "-");
    match key.as_str() {
        "no-reset" | "noreset" => ResetAfter::NoReset,
        "no-reset-no-stub" | "noresetnostub" => ResetAfter::NoResetNoStub,
        // watchdog-reset 未实现专用时序，回落到硬复位
        _ => ResetAfter::HardReset,
    }
}

/// flash mode 字符串 → 镜像头字节值（qio=0 / qout=1 / dio=2 / dout=3）。
pub fn parse_flash_mode(raw: &str) -> Result<u8, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "qio" => Ok(0),
        "qout" => Ok(1),
        // 空串走默认；keep 为旧 UI 兼容，等同 dio
        "dio" | "" | "keep" => Ok(2),
        "dout" => Ok(3),
        other => Err(format!("invalid_flash_mode:{other}")),
    }
}

/// 若 bin 是 ESP 镜像（magic 0xE9），改写头部第 3 字节的 flash_mode。
pub fn patch_flash_mode(data: &mut [u8], mode: u8) {
    if data.first() != Some(&0xE9) || data.len() < 3 {
        return;
    }
    data[2] = mode;
}

/// 连接设备；错误统一转为前端可解析的字符串码。
///
/// 对 `open_port_failed` 做短暂退避重试：连续读 Flash / hard-reset 后立刻再开串口时，
/// Windows 常报「指定不存在的设备」，稍等设备重新枚举即可恢复。
pub fn connect_flasher(
    port_name: &str,
    baud: u32,
    before: ResetBefore,
    after: ResetAfter,
    sink: &mut OpsSink<'_>,
) -> Result<Flasher, String> {
    let cfg = ConnectConfig {
        port: port_name.to_string(),
        baud,
        before,
        after,
        use_stub: true, // 固定启用 stub：压缩烧录 / 流式读取 / 整片擦除都依赖它
    };

    let mut last_err = String::from("open_port_failed");
    for attempt in 0..OPEN_PORT_ATTEMPTS {
        match Flasher::connect(&cfg, sink) {
            Ok(flasher) => return Ok(flasher),
            Err(e) => {
                last_err = match e {
                    EspError::Serial(se) => format!("open_port_failed:{port_name}:{se}"),
                    other => other.to_string(),
                };
                let retryable = last_err.starts_with("open_port_failed:");
                if !retryable || attempt + 1 >= OPEN_PORT_ATTEMPTS {
                    return Err(last_err);
                }
                sleep(Duration::from_millis(
                    OPEN_PORT_RETRY_BASE_MS * u64::from(attempt + 1),
                ));
            }
        }
    }
    Err(last_err)
}

pub fn map_esp_error(err: EspError) -> String {
    err.to_string()
}

/// 读 Flash 用的波特率阶梯：先试请求值（上限 460800），失败再降速。
pub fn read_baud_candidates(requested: u32) -> Vec<u32> {
    let start = requested.clamp(115_200, 460_800);
    let mut out = vec![start];
    for b in [230_400u32, 115_200] {
        if b < start && !out.contains(&b) {
            out.push(b);
        }
    }
    out
}

/// 写 Flash 用的波特率阶梯。
///
/// 外置 UART 桥可先试较高波特；USB-Serial-JTAG 在连接层还会再封顶到
/// [`USB_SERIAL_JTAG_MAX_BAUD`]。超时后按阶梯降速整段重写。
pub fn write_baud_candidates(requested: u32) -> Vec<u32> {
    let start = requested.max(115_200);
    let mut out = vec![start];
    for b in [USB_SERIAL_JTAG_MAX_BAUD, 230_400, 115_200] {
        if b < start && !out.contains(&b) {
            out.push(b);
        }
    }
    out
}

pub fn is_retryable_read_error(err: &str) -> bool {
    err.starts_with("read_corrupt:")
        || err.starts_with("invalid_response:bad_md5_frame_len:")
        || err.starts_with("invalid_response:bad_slip_escape:")
        || err == "invalid_response:slip_frame_limit"
        || err.starts_with("serial_timeout:")
        || err.starts_with("command_timeout:")
        || err.starts_with("io_error:")
        // Windows USB 串口偶发 PurgeComm / SetCommTimeouts / EscapeCommFunction 失败
        || err.starts_with("serial_error:")
}

pub fn is_retryable_write_error(err: &str) -> bool {
    err.starts_with("command_timeout:")
        || err.starts_with("serial_timeout:")
        || err.contains("TimedOut")
        || err.starts_with("io_error:")
        || err.starts_with("serial_error:")
        || err.starts_with("rom_error:") && (err.contains("inflate_error") || err.contains("deflate_error"))
}
