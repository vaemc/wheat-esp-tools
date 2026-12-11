//! ESP32-C5 芯片定义。

use super::{
    lp_watchdog, push_named_feature, read_efuse, ChipDefinition, EfuseField, SpiRegisters,
    Watchdog, SPI_REGS_V2_0X60003000,
};
use crate::connection::Connection;
use crate::error::Result;

pub struct Esp32c5;

const EFUSE_BLOCKS: &[u32] = &[0x600B_482C, 0x600B_4844, 0x600B_485C, 0x600B_487C];

const MAC0: EfuseField = EfuseField::new(1, 0, 32);
const MAC1: EfuseField = EfuseField::new(1, 32, 16);
const WAFER_VERSION_MAJOR: EfuseField = EfuseField::new(1, 68, 2);
const WAFER_VERSION_MINOR: EfuseField = EfuseField::new(1, 64, 4);

impl ChipDefinition for Esp32c5 {
    fn name(&self) -> &'static str {
        "ESP32-C5"
    }

    fn chip_id(&self) -> Option<u16> {
        Some(23)
    }

    fn magic_values(&self) -> &'static [u32] {
        &[0x1101_406F, 0x63E1_406F, 0x5FD1_406F]
    }

    fn efuse_block_read_addrs(&self) -> &'static [u32] {
        EFUSE_BLOCKS
    }

    fn mac_fields(&self) -> (EfuseField, EfuseField) {
        (MAC0, MAC1)
    }

    fn spi_registers(&self) -> SpiRegisters {
        SPI_REGS_V2_0X60003000
    }

    fn stub_source(&self, _revision: Option<(u32, u32)>) -> Option<&'static str> {
        Some(include_str!("../../stubs/esp32c5.toml"))
    }

    fn revision(&self, conn: &mut Connection) -> Result<(u32, u32)> {
        Ok((
            read_efuse(conn, self, WAFER_VERSION_MAJOR)?,
            read_efuse(conn, self, WAFER_VERSION_MINOR)?,
        ))
    }

    fn xtal_mhz(&self, conn: &mut Connection) -> Result<u32> {
        // PCR_SYSCLK_CONF_REG 的 bit24..31 是当前晶振频率
        const PCR_SYSCLK_CONF_REG: u32 = 0x6009_6110;
        let reg = conn.read_reg(PCR_SYSCLK_CONF_REG)?;
        let est = (reg >> 24) & 0x7F;
        Ok(if est > 45 { 48 } else { 40 })
    }

    fn features(&self, conn: &mut Connection) -> Result<Vec<String>> {
        let word = conn.read_reg(EFUSE_BLOCKS[1] + 2 * 4)?;
        let flash_cap = (word >> 13) & 0x07;
        let psram_cap = (word >> 19) & 0x07;
        let mut features = vec![
            "Wi-Fi 6 (dual-band)".into(),
            "BT 5 (LE)".into(),
            "IEEE802.15.4".into(),
            "Single Core + LP Core".into(),
            "240MHz".into(),
        ];
        let flash = match flash_cap {
            0 => "No Embedded Flash".to_string(),
            1 => "Embedded Flash 4MB".to_string(),
            _ => "Unknown Embedded Flash".to_string(),
        };
        let flash_vendor = if flash_cap == 1 {
            match (word >> 16) & 0x07 {
                1 => "XMC",
                _ => "",
            }
        } else {
            ""
        };
        push_named_feature(&mut features, flash, flash_vendor);
        let psram = match psram_cap {
            0 => "No Embedded PSRAM".to_string(),
            1 => "Embedded PSRAM 4MB".to_string(),
            2 => "Embedded PSRAM 8MB".to_string(),
            _ => "Unknown Embedded PSRAM".to_string(),
        };
        let psram_vendor = if matches!(psram_cap, 1 | 2) {
            match (word >> 22) & 0x03 {
                1 => "AP_3v3",
                _ => "",
            }
        } else {
            ""
        };
        push_named_feature(&mut features, psram, psram_vendor);
        Ok(features)
    }

    fn watchdog(&self) -> Option<Watchdog> {
        // 寄存器布局继承 ESP32-C6。C6 禁用了看门狗硬复位，C5 同样不走这条路径。
        Some(lp_watchdog(
            0x600B_1C00,
            0x18,
            0x1C,
            0x20,
            1 << 18,
            true,
            false,
        ))
    }

    fn protocol_baud(&self, conn: &mut Connection, baud: u32) -> Result<u32> {
        if conn.stub_active() || conn.secure_download_mode {
            return Ok(baud);
        }
        // ROM 期望值来自 PCR；真实晶振用 UART 分频。40/48 不一致时要折算申报波特。
        const PCR_SYSCLK_CONF_REG: u32 = 0x6009_6110;
        let rom_raw = (conn.read_reg(PCR_SYSCLK_CONF_REG)? >> 24) & 0x7F;
        let rom_expect = if rom_raw > 45 { 48 } else { 40 };
        let detected = super::detect_xtal_via_uart_clkdiv(conn, 0x6000_0014, 1)?;
        if detected == 48 && rom_expect == 40 {
            Ok(baud * 40 / 48)
        } else if detected == 40 && rom_expect == 48 {
            Ok(baud * 48 / 40)
        } else {
            Ok(baud)
        }
    }
}
