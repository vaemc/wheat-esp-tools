# wheat-esptool

`wheat-esptool` 是 [Wheat ESP Tools](../../../README.md) 的 ESP 串口烧录库。它参考 [espressif/esptool](https://github.com/espressif/esptool) 实现串口协议，向桌面端提供芯片识别、Flash 读写、进度事件和结构化错误。

库不依赖 espflash。烧录辅助程序（stub）在芯片 RAM 中运行，镜像保存在 [`stubs/`](./stubs) 中，编译时嵌入。当前镜像随 esptool v5.7 的 stub 2.0 更新，源项目 [esp-flasher-stub](https://github.com/espressif/esp-flasher-stub) 使用 MIT/Apache-2.0 双许可。

## 功能总览

| 能力 | 实现方式 |
| --- | --- |
| 自动复位进入下载模式 | 根据平台、接口和 `ResetBefore` 配置选择 Classic DTR/RTS、UnixTight 或 USB-Serial-JTAG 时序 |
| 芯片识别 | 优先 `GET_SECURITY_INFO` 的 chip_id，回落 `0x40001000` magic 寄存器 |
| stub 加载 | `MEM_BEGIN/DATA/END` + `OHAI` 握手 |
| 烧录 | stub 模式下仅当 zlib 压缩能减小数据量时使用 `FLASH_DEFL_*`，其余情况按原始数据写入。可开启逐段 MD5 校验，安全下载模式下跳过校验 |
| 读取 | stub `READ_FLASH` 流式读取（滑动窗口 ACK + 全量 MD5 校验），边收边写文件 |
| 擦除 | `ERASE_FLASH`（整片）和 `ERASE_REGION`（区域）都需要 stub |
| 设备信息 | 芯片版本 / MAC / 晶振 / 特性（eFuse）/ Flash 容量（SPI RDID）/ 安全信息 |
| 波特率切换 | 以 `115200` 握手，再按设备能力提速。USB-Serial-JTAG 上限为 `460800` |
| 停止操作 | `CancelToken` 协作式取消（写入逐块 / 读取逐包边界响应，见下方说明） |

当前[芯片注册表](./src/chips/mod.rs)包含以下 15 款芯片。表中的 stub 列表示库内是否包含对应固件。

| 芯片 | 识别方式 | stub |
| --- | --- | --- |
| ESP32 | magic | ✔ |
| ESP32-C2 / C3 / C5 / C6 / H2 / S3 | chip_id + magic | ✔ |
| ESP32-S2 | chip_id + magic | ✔ |
| ESP32-P4 | chip_id + magic | ✔（v3.0 之前自动选 RC1 stub） |
| ESP32-C61 / H4 / H21 / S31 | chip_id | ✔ |
| ESP32-E22 | chip_id | ✘（仅 ROM loader） |
| ESP8266 | magic `0xFFF0C101` | ✔ |

调用 `stub_active()` 确认辅助程序是否已加载。ESP32-E22 没有内置 stub，ESP32-C3 启用 Secure Boot 时也会跳过 stub。仅使用 ROM loader 时按原始数据写入，流式读取、整片擦除和区域擦除均不可用。

安全下载模式下还会跳过版本读取、Flash 容量探测和写后校验。可用 `secure_download_mode()` 查询连接状态。

## 模块结构

```
src/
├── lib.rs          # 公开导出
├── error.rs        # Error 枚举；Display 输出为机器可读的 `code:detail` 错误码
├── slip.rs         # SLIP 帧编解码（增量解码器，支持一次读取带回多帧）
├── command.rs      # 命令码 / 超时策略 / 请求包构造（build_request / data_payload / le32）
├── reset.rs        # 复位策略（ResetBefore / ResetAfter + 各时序实现）
├── connection.rs   # 串口连接：begin(复位+同步) / command / read_reg / SecurityInfo
├── stub.rs         # stub TOML 解析（entry + base64 的 text/data 段）
├── progress.rs     # ProgressEvent / ProgressSink（进度回调协议）
├── flasher.rs      # 高层 Flasher：connect / write_flash / read_flash / erase / device_info
└── chips/
    ├── mod.rs      # ChipDefinition trait + CHIPS 注册表 + read_efuse 通用实现
    ├── esp32.rs    # 每芯片一个文件（差异点全部集中在这里）
    ├── esp32c2.rs / esp32c3.rs / esp32c5.rs / esp32c6.rs / esp32c61.rs
    ├── esp32e22.rs / esp32h2.rs / esp32h21.rs / esp32h4.rs / esp32p4.rs
    └── esp32s2.rs / esp32s3.rs / esp32s31.rs / esp8266.rs
stubs/              # 官方 flasher stub（TOML，include_str! 编译期内嵌）
```

## 快速上手

下面的程序使用命令行传入的串口连接设备，查询芯片、Flash 和实际波特率。它会复位开发板，不写入或擦除 Flash。

```rust
use wheat_esptool::{ConnectConfig, Flasher, NoProgress};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port = std::env::args().nth(1).ok_or("请指定串口，例如 COM5 或 /dev/ttyUSB0")?;
    let cfg = ConnectConfig {
        port,
        baud: 921_600,
        ..Default::default()
    };
    let mut flasher = Flasher::connect(&cfg, &mut NoProgress)?;
    println!(
        "{} rev={:?} flash={:?} baud={} stub={}",
        flasher.chip_name(),
        flasher.revision(),
        flasher.flash_size_bytes(),
        flasher.baud(),
        flasher.stub_active()
    );
    flasher.finish()?;
    Ok(())
}
```

读写前请按实际工程核对偏移和容量。需要进度回调时，可用自定义的 `ProgressSink` 代替 `NoProgress`。一次会话成功结束时调用 `finish()`，操作失败或取消时调用 `abort()`。

## 公开 API 参考

### `flasher::ConnectConfig`

| 字段 | 说明 |
| --- | --- |
| `port` | 串口名（`COM5` / `/dev/ttyUSB0`） |
| `baud` | 目标波特率。连接后用 `baud()` 获取实际值 |
| `before` | `ResetBefore::{DefaultReset, NoReset, NoResetNoSync, UsbReset}` |
| `after` | `ResetAfter::{HardReset, NoReset, NoResetNoStub}` |
| `use_stub` | 请求加载 stub，默认 `true`。实际是否加载取决于芯片和连接状态 |

### `flasher::Flasher`

| 方法 | 说明 |
| --- | --- |
| `connect(&ConnectConfig, &mut dyn ProgressSink) -> Result<Flasher>` | 建立连接（见下方时序） |
| `chip_name() -> &'static str` | 如 `"ESP32-S3"` |
| `revision() -> Option<(u32, u32)>` | 芯片版本 (major, minor) |
| `flash_size_bytes() -> Option<u32>` | 连接时经 SPI RDID 探测的容量 |
| `stub_active()` / `secure_download_mode()` | 查询 stub 和安全下载模式状态 |
| `baud()` / `is_usb_serial_jtag()` | 获取实际波特率和 USB-Serial-JTAG 识别结果 |
| `write_flash(&[Segment], verify, sink)` | 多段烧录；内部逐段发事件 |
| `read_flash(offset, size, &mut dyn Write, sink)` | 流式读取 + MD5 校验（需 stub） |
| `erase_flash(sink)` / `erase_region(offset, size)` | 擦除（需 stub；区域需 4KB 对齐） |
| `md5_region(addr, size) -> Result<[u8; 16]>` | 设备端 MD5 |
| `device_info() -> Result<DeviceInfo>` | 汇总版本、晶振、容量、特性和 MAC 等信息 |
| `security_info() -> Result<Option<SecurityInfo>>` | 查询安全信息。ESP32 和 ESP8266 返回 `Ok(None)` |
| `set_cancel_token(CancelToken)` | 注入取消令牌（见下方「停止操作」） |
| `finish()` | 补发 `FLASH(_DEFL)_END` 并按 `after` 复位；**成功路径必须调用** |
| `abort()` | 取消/失败后的清理：放弃写序列，直接按 `after` 复位 |

### `cancel::CancelToken`（停止操作）

```rust
let token = wheat_esptool::CancelToken::new();
flasher.set_cancel_token(token.clone());
// 另一线程：token.cancel();
// → write_flash / read_flash 在下一个包边界返回 Error::Cancelled（Display = "cancelled"）
```

- 在段与段之间、写入每个数据块前和读取每个包前检查取消令牌。读取包大小为 4 KiB，stub 默认写入块为 16 KiB，USB-Serial-JTAG 下为 8 KiB。
- 取消不会中断正在执行的单条命令。调用方应在下发整片或区域擦除命令前检查取消状态。
- 取消后调用 `abort()`，库会按 `after` 配置处理复位。

### `progress::ProgressEvent`（连接、读写和校验事件）

```
OpeningPort { port }                          打开串口
Connecting { use_stub }                       复位 + 同步中
ChipDetected { chip, revision }               识别完成
StubReady / BaudChanged { baud } / FlashDetected { size_bytes }
EraseAllStart / EraseAllDone                  整片擦除（write_flash 前置擦除也走这里）
SegmentStart { index, count, addr, total_bytes, transfer_bytes, blocks }
WriteProgress { addr, written_bytes, total_bytes }   ← 解压后真实字节，单调递增
Verifying { addr }
SegmentDone { addr, skipped }
ReadStart { addr, total_bytes } / ReadProgress { addr, read_bytes, total_bytes } / ReadDone { total_bytes }
```

`written_bytes` 以当前段的未压缩字节数计量。压缩传输时，库通过本地解压计数。多段任务计算总进度时，需要加上之前已完成各段的字节数。

### `error::Error`（Display = 前端可解析的错误码）

| 错误码前缀 | 含义 | 重试建议 |
| --- | --- | --- |
| `serial_error:` | 串口错误。桌面端在连接时将这类错误映射为 `open_port_failed:` | 检查端口占用和权限，连接层会短暂退避后重试 |
| `connect_failed:` | 复位或同步失败 | 检查接线及开发板是否进入下载模式 |
| `command_timeout:` / `serial_timeout:` | 命令超时 | 读操作可降速重试 |
| `rom_error:CMD:0xNN:name` | ROM / stub 返回错误状态 | 视命令而定 |
| `read_corrupt:` | 读取丢包 / MD5 不符 | **降速重试** |
| `verify_failed:` | 烧录后校验失败 | 检查 Flash |
| `flash_size_unknown:` | 无法识别容量 | 检查 Flash 型号和设备连接 |
| `chip_detect_failed:` | 无法识别芯片 | 核对芯片型号和连接状态 |
| `unsupported:` | 当前模式不支持该操作 | 检查 `stub_active()` 和芯片支持情况 |
| `cancelled` | 用户经 `CancelToken` 主动停止 | 否（非失败） |

库提供 `Error::is_retryable_read()` 和 `Error::is_retryable_write()`。桌面端的[连接适配层](../../src/espflash_ops/connect.rs)按错误信息决定是否降速重试。读取起始波特率限制在 `115200` 至 `460800`，写入还会考虑接口的实际波特率。

## 连接时序（`Flasher::connect` 内部流程）

1. 以 `115200`、8N1、无流控打开串口。
2. `begin()` 按 `ResetBefore` 配置复位和同步。默认使用平台对应的复位策略，USB-Serial-JTAG 使用专用时序。每次复位后最多尝试 5 次 SYNC。
3. 优先使用 `GET_SECURITY_INFO` 返回的 `chip_id` 识别芯片。无法匹配时，尝试读取 `0x40001000` 寄存器的 magic 值。
4. 非安全下载模式下，读取芯片版本，执行芯片专属的 `post_connect()`，按配置和芯片能力加载 stub，再探测 Flash 容量。
5. 如果目标波特率高于 `115200` 且芯片允许提速，按接口上限调整波特率。

## 新增芯片指南

以下以仓库中已有的 [ESP32-C61 实现](./src/chips/esp32c61.rs) 为例。

### 第 1 步：收集芯片数据

到 esptool 源码 `esptool/targets/esp32c61.py`（或 espflash `src/target/`）查：

| 需要的数据 | esptool 中的位置 |
| --- | --- |
| chip_id | `IMAGE_CHIP_ID`（C61 = 20） |
| magic 值 | `CHIP_DETECT_MAGIC_VALUE`（可能多个，对应不同 ECO） |
| eFuse 块读地址 | 按芯片定义核对各块相对 `EFUSE_BASE` 的偏移。C61 的 block0 和 block1 分别为 `0x30` 和 `0x44` |
| MAC / 版本字段 | `MAC0/MAC1`、`WAFER_VERSION_MAJOR/MINOR` 的 (block, bit_start, bit_count) |
| SPI 寄存器 | `SPI_REG_BASE` + `SPI_USR_OFFS` 等（多数新芯片可复用 `SPI_REGS_V2_0X60003000`） |
| 晶振 | 固定值（多数 40MHz）或检测逻辑 |
| 特性列表 | `get_chip_features()` |

### 第 2 步：放入 stub

选择与芯片及修订版匹配的 stub，按 [加载器](./src/stub.rs) 的字段要求转换为 TOML，放入本库的 `stubs/` 目录。

TOML 字段包括 `entry`、`text_start`、`text`、`data_start`、`data`，其中 `text` 和 `data` 使用 Base64 编码。没有可用 stub 时，`stub_source()` 返回 `None`，仅使用 ROM loader。

### 第 3 步：新建芯片文件 `src/chips/esp32c61.rs`

芯片定义实现 `ChipDefinition`。按芯片手册填写识别信息、eFuse 字段、SPI 寄存器和版本读取逻辑。`EfuseField` 的起始位相对于整个块，例如第 2 个字（从 0 开始编号）的第 4 位对应 `2 × 32 + 4 = 68`。

先参考 [ESP32-C61](./src/chips/esp32c61.rs) 的完整实现，再按需要覆盖默认方法。常见差异包括 [ESP32-P4](./src/chips/esp32p4.rs) 的分版本 stub 和上电逻辑，以及 [ESP8266](./src/chips/esp8266.rs) 的 MAC 读取与 ROM 擦除大小计算。

### 第 4 步：注册

在 [`src/chips/mod.rs`](./src/chips/mod.rs) 中声明模块，并将芯片实例加入现有的 `CHIPS` 数组。

```rust
mod esp32c61;                      // ① 模块声明
pub static CHIPS: &[&dyn ChipDefinition] = &[
    // ...
    &esp32c61::Esp32c61,           // ② 注册表追加
];
```

注册后先验证芯片识别、连接和复位，再按该型号的实际能力测试读写和擦除。桌面端的[引脚图数据](../../../src/views/tools/pinout/chips-data)独立维护，添加烧录支持并不会生成引脚图。

## 与 wheat-esp-tools 的集成契约

上层适配代码在 `src-tauri/src/espflash_ops/`：

- `progress.rs` 的 `OpsSink` 把 `ProgressEvent` 翻译成前端事件
  `espflash_progress` / `espflash_log`（messageKey 由前端 `espflash.msg.*` i18n）；
- `connect.rs` 负责参数解析（`before`/`after`/`flash_mode`/偏移长度字符串）与错误码包装；
- 错误字符串按 `src/utils/espflash/events.ts` 的 `ESPFLASH_ERROR_KEYS` 映射为用户文案，
  新增错误码时在两边同步。

**修改本库时的注意点：**

1. `Error` 的 Display 格式是前端契约的一部分，改动前缀要同步前端映射表；
2. `ProgressEvent` 新增变体后，记得在 `OpsSink` 补处理分支（未处理会被 `match` 编译器拦下）；
3. 响应 status 长度（ROM=4 / stub=2）由 `Connection` 内部跟踪，
   任何在 stub 加载前后新增的命令不需要关心此差异；
4. `READ_MAX_IN_FLIGHT` 默认为 64，限制读取时允许在途的数据包数量。修改时需在不同串口适配器上验证吞吐量和稳定性。
5. stub TOML 是编译期内嵌的，更新 stub 后直接重新编译即可。

## 协议参考

- [esptool Serial Protocol 文档](https://docs.espressif.com/projects/esptool/en/latest/esp32/advanced-topics/serial-protocol.html)
- [espressif/esptool](https://github.com/espressif/esptool)（`esptool/loader.py`、`esptool/reset.py`、`esptool/targets/`）
- [espressif/esp-flasher-stub](https://github.com/espressif/esp-flasher-stub)（stub 源码）
