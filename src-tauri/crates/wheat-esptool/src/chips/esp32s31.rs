//! ESP32-S31 芯片定义（继承自 ESP32-C5 架构，地址空间完全不同）。
//!
//! 对照 esptool `targets/esp32s31.py`。

use super::{
    lp_watchdog, push_named_feature, read_efuse, spi_regs_v2_at, ChipDefinition, EfuseField,
    SpiRegisters, Watchdog,
};
use crate::connection::Connection;
use crate::error::Result;

pub struct Esp32s31;

/// EFUSE_BASE = 0x20715000；block0 读地址 +0x030，block1 +0x050（注意与其他芯片不同）。
const EFUSE_BLOCKS: &[u32] = &[0x2071_5030, 0x2071_5050];

const MAC0: EfuseField = EfuseField::new(1, 0, 32);
const MAC1: EfuseField = EfuseField::new(1, 32, 16);
// block1 word3：minor = bit18..21，major = bit22..23
const WAFER_VERSION_MINOR: EfuseField = EfuseField::new(1, 114, 4);
const WAFER_VERSION_MAJOR: EfuseField = EfuseField::new(1, 118, 2);

impl ChipDefinition for Esp32s31 {
    fn name(&self) -> &'static str {
        "ESP32-S31"
    }

    fn chip_id(&self) -> Option<u16> {
        Some(32)
    }

    fn magic_values(&self) -> &'static [u32] {
        &[]
    }

    fn efuse_block_read_addrs(&self) -> &'static [u32] {
        EFUSE_BLOCKS
    }

    fn mac_fields(&self) -> (EfuseField, EfuseField) {
        (MAC0, MAC1)
    }

    fn spi_registers(&self) -> SpiRegisters {
        spi_regs_v2_at(0x2050_1000)
    }

    fn stub_source(&self, _revision: Option<(u32, u32)>) -> Option<&'static str> {
        Some(include_str!("../../stubs/esp32s31.toml"))
    }

    fn revision(&self, conn: &mut Connection) -> Result<(u32, u32)> {
        Ok((
            read_efuse(conn, self, WAFER_VERSION_MAJOR)?,
            read_efuse(conn, self, WAFER_VERSION_MINOR)?,
        ))
    }

    fn features(&self, conn: &mut Connection) -> Result<Vec<String>> {
        let word3 = conn.read_reg(EFUSE_BLOCKS[1] + 3 * 4)?;
        let word4 = conn.read_reg(EFUSE_BLOCKS[1] + 4 * 4)?;
        let cap = ((word4 & 0x03) << 1) | ((word3 >> 31) & 0x01);
        let mut features = vec![
            "Wi-Fi 6".into(),
            "BT 5.4 (LE)".into(),
            "IEEE802.15.4".into(),
            "Dual Core + LP Core".into(),
            "300MHz".into(),
        ];
        let psram = match cap {
            0 => "No Embedded PSRAM".to_string(),
            1 => "Embedded PSRAM 16MB".to_string(),
            2 => "Embedded PSRAM 32MB".to_string(),
            _ => "Unknown Embedded PSRAM".to_string(),
        };
        let vendor = if matches!(cap, 1 | 2) {
            match (word4 >> 4) & 0x03 {
                1 => "UniIC",
                2 => "AP",
                _ => "",
            }
        } else {
            ""
        };
        push_named_feature(&mut features, psram, vendor);
        Ok(features)
    }

    fn usb_otg_supported(&self) -> bool {
        true
    }

    fn watchdog(&self) -> Option<Watchdog> {
        Some(lp_watchdog(
            0x2080_1000,
            0x18,
            0x1C,
            0x20,
            1 << 18,
            true,
            true,
        ))
    }
}
