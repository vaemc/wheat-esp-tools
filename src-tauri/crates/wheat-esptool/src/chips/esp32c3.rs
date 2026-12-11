//! ESP32-C3 (ESP8685) 芯片定义。

use super::{
    push_named_feature, read_efuse, ChipDefinition, EfuseField, SpiRegisters, Watchdog,
    SPI_REGS_V2_0X60002000, WDT_KEY,
};
use crate::connection::Connection;
use crate::error::Result;

pub struct Esp32c3;

const EFUSE_BLOCKS: &[u32] = &[0x6000_882C, 0x6000_8844, 0x6000_885C, 0x6000_887C];

const MAC0: EfuseField = EfuseField::new(1, 0, 32);
const MAC1: EfuseField = EfuseField::new(1, 32, 16);
const WAFER_VERSION_MAJOR: EfuseField = EfuseField::new(1, 184, 2);
const WAFER_VERSION_MINOR_HI: EfuseField = EfuseField::new(1, 183, 1);
const WAFER_VERSION_MINOR_LO: EfuseField = EfuseField::new(1, 114, 3);

impl ChipDefinition for Esp32c3 {
    fn name(&self) -> &'static str {
        "ESP32-C3"
    }

    fn chip_id(&self) -> Option<u16> {
        Some(5)
    }

    fn magic_values(&self) -> &'static [u32] {
        &[
            0x6921_506F, // ECO1 + ECO2
            0x1B31_506F, // ECO3
            0x4881_606F, // ECO6
            0x4361_606F, // ECO7
        ]
    }

    fn efuse_block_read_addrs(&self) -> &'static [u32] {
        EFUSE_BLOCKS
    }

    fn mac_fields(&self) -> (EfuseField, EfuseField) {
        (MAC0, MAC1)
    }

    fn spi_registers(&self) -> SpiRegisters {
        SPI_REGS_V2_0X60002000
    }

    fn stub_source(&self, _revision: Option<(u32, u32)>) -> Option<&'static str> {
        Some(include_str!("../../stubs/esp32c3.toml"))
    }

    fn revision(&self, conn: &mut Connection) -> Result<(u32, u32)> {
        let major = read_efuse(conn, self, WAFER_VERSION_MAJOR)?;
        let hi = read_efuse(conn, self, WAFER_VERSION_MINOR_HI)?;
        let lo = read_efuse(conn, self, WAFER_VERSION_MINOR_LO)?;
        Ok((major, (hi << 3) + lo))
    }

    fn features(&self, conn: &mut Connection) -> Result<Vec<String>> {
        let mut features = vec![
            "Wi-Fi".into(),
            "BT 5 (LE)".into(),
            "Single Core".into(),
            "160MHz".into(),
        ];
        let word3 = conn.read_reg(EFUSE_BLOCKS[1] + 3 * 4)?;
        let cap = (word3 >> 27) & 0x07;
        let flash = match cap {
            0 => None,
            1 => Some("Embedded Flash 4MB"),
            2 => Some("Embedded Flash 2MB"),
            3 => Some("Embedded Flash 1MB"),
            4 => Some("Embedded Flash 8MB"),
            _ => Some("Unknown Embedded Flash"),
        };
        if let Some(flash) = flash {
            let vendor = match conn.read_reg(EFUSE_BLOCKS[1] + 4 * 4)? & 0x07 {
                1 => "XMC",
                2 => "GD",
                3 => "FM",
                4 => "TT",
                5 => "ZBIT",
                _ => "",
            };
            push_named_feature(&mut features, flash.into(), vendor);
        }
        Ok(features)
    }

    fn watchdog(&self) -> Option<Watchdog> {
        const BASE: u32 = 0x6000_8000;
        Some(Watchdog {
            wdt_protect: BASE + 0xA8,
            wdt_config0: BASE + 0x90,
            wdt_config1: BASE + 0x94,
            wdt_key: WDT_KEY,
            swd_protect: BASE + 0xB0,
            swd_conf: BASE + 0xAC,
            swd_key: 0x8F1D_312A,
            swd_auto_feed: 1 << 31,
            has_swd: true,
            disable_on_usb_jtag: true,
            reset_on_usb_otg: false,
        })
    }

    fn stub_blocked_by_secure_boot(&self, conn: &mut Connection) -> Result<bool> {
        // SECURE_BOOT_EN 在 EFUSE_BASE+0x038 的 bit20。开了之后 stub 无法执行。
        match conn.read_reg(0x6000_8838) {
            Ok(value) => Ok(value & (1 << 20) != 0),
            Err(_) => Ok(false),
        }
    }
}
