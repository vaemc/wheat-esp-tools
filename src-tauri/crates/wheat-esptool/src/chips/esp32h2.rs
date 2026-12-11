//! ESP32-H2 芯片定义。

use super::{
    lp_watchdog, push_named_feature, read_efuse, ChipDefinition, EfuseField, SpiRegisters,
    Watchdog, SPI_REGS_V2_0X60003000,
};
use crate::connection::Connection;
use crate::error::Result;

pub struct Esp32h2;

const EFUSE_BLOCKS: &[u32] = &[0x600B_082C, 0x600B_0844, 0x600B_085C, 0x600B_087C];

const MAC0: EfuseField = EfuseField::new(1, 0, 32);
const MAC1: EfuseField = EfuseField::new(1, 32, 16);
const WAFER_VERSION_MAJOR: EfuseField = EfuseField::new(1, 117, 2);
const WAFER_VERSION_MINOR: EfuseField = EfuseField::new(1, 114, 3);

impl ChipDefinition for Esp32h2 {
    fn name(&self) -> &'static str {
        "ESP32-H2"
    }

    fn chip_id(&self) -> Option<u16> {
        Some(16)
    }

    fn magic_values(&self) -> &'static [u32] {
        &[0xD7B7_3E80]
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
        Some(include_str!("../../stubs/esp32h2.toml"))
    }

    fn revision(&self, conn: &mut Connection) -> Result<(u32, u32)> {
        Ok((
            read_efuse(conn, self, WAFER_VERSION_MAJOR)?,
            read_efuse(conn, self, WAFER_VERSION_MINOR)?,
        ))
    }

    fn xtal_mhz(&self, _conn: &mut Connection) -> Result<u32> {
        Ok(32)
    }

    fn features(&self, conn: &mut Connection) -> Result<Vec<String>> {
        let word = conn.read_reg(EFUSE_BLOCKS[1] + 3 * 4)?;
        let flash_cap = (word >> 24) & 0x07;
        let mut features = vec![
            "BT 5 (LE)".into(),
            "IEEE802.15.4".into(),
            "Single Core".into(),
            "96MHz".into(),
        ];
        let flash = match flash_cap {
            0 => "No Embedded Flash".to_string(),
            1 => "Embedded Flash 4MB".to_string(),
            2 => "Embedded Flash 2MB".to_string(),
            3 => "Embedded Flash 1MB".to_string(),
            _ => "Unknown Embedded Flash".to_string(),
        };
        let vendor = if matches!(flash_cap, 1..=3) {
            match (word >> 29) & 0x07 {
                1 => "XMC",
                2 => "GD",
                3 => "FM",
                4 => "TT",
                _ => "",
            }
        } else {
            ""
        };
        push_named_feature(&mut features, flash, vendor);
        Ok(features)
    }

    fn watchdog(&self) -> Option<Watchdog> {
        Some(lp_watchdog(
            0x600B_1C00,
            0x1C,
            0x20,
            0x24,
            1 << 18,
            true,
            false,
        ))
    }
}
