# ![Wheat ESP Tools](images/banner.jpg)

[简体中文](./README.md) · English · [Download](https://github.com/vaemc/wheat-esp-tools/releases)

Wheat ESP Tools is a desktop toolkit for ESP boards on Windows, Linux, and macOS. Import an ESP-IDF or PlatformIO build, check the flash layout, and program your board. You can also back up flash, manage partitions, analyze crashes, debug Bluetooth devices, and prepare images, audio, and fonts for your firmware.

> The screenshots use simulated devices, firmware, Bluetooth scans, and conversion results. Check addresses and flash capacity against your own build before writing.

| Task | Pages |
| --- | --- |
| Get started | [Installation and connection](#installation-and-connection) · [Firmware Flash](#firmware-flash) · [Firmware Management](#firmware-management) · [Quick Flash](#quick-flash) |
| Storage and diagnostics | [Partition Table](#partition-table) · [OTA Partitions](#ota-partitions) · [NVS Partition](#nvs-partition) · [Crash Analysis](#crash-analysis) |
| Hardware | [BLE scanning](#ble-advertisements) · [GATT communication](#gatt-communication) · [Classic Bluetooth](#classic-bluetooth) · [Chip Pinout](#chip-pinout) |
| Prepare assets | [Image Tools](#image-tools) · [Audio Tools](#audio-tools) · [Font Tools](#font-tools) · [File Tools](#file-tools) |
| Application | [Settings and data directories](#settings-and-data-directories) · [Build from source](#build-from-source) · [License](#license) |

## Installation and connection

Choose the file for your operating system and processor from [Releases](https://github.com/vaemc/wheat-esp-tools/releases). The app includes its own serial flasher, so you don’t need to install esptool separately.

| Platform | Download |
| --- | --- |
| Windows x64 | `-setup.exe` or `.msi` |
| Linux x64 | `.deb` or `.AppImage` |
| macOS (Apple Silicon) | `.dmg` |

1. Connect the board with a USB data cable and install the serial driver if needed, such as CH340 or CP210x. Close any serial monitor using the port. Select the port in the upper right and use the list icon beside it to inspect USB details.
2. Click **Read device info**. The header shows the chip, MAC address, and flash capacity when available. Click the MAC address to copy it, or open **More** (**…** in a narrow window) for all details.
3. Read device info again after changing boards or ports. Bluetooth tools, pinout lookup, firmware merging, and asset conversion work without a serial connection.

## Firmware Flash

![Firmware queue with four selected images, a flash layout and device information](images/en-flash.png)

### Import files

Drop files on the flash page or use **Add files**. Add one or more `.bin` files to the queue, or import a single configuration file to replace the queue. Keep the referenced binaries in their original locations.

| Source | Select or drop | What happens |
| --- | --- | --- |
| Binary images | One or more `.bin` files | A single hexadecimal address in the filename fills the address field. For example, `panel_0x10000.bin` maps to `0x10000`. You can edit the address manually |
| ESP-IDF | `build/flasher_args.json` | Loads the image paths and addresses and adds the configuration to recent projects |
| PlatformIO | `.pio/build/<environment>/idedata.json` | Loads `firmware.bin` from the same directory at `extra.application_offset` and adds the images listed in `extra.flash_images` |

### Check the layout and flash

The layout shows only selected files. When flash capacity is known, the percentage is the sum of their file sizes divided by capacity, excluding gaps. Without a capacity reading, the scale ends at the last selected segment.

1. Check each address and file size. Resolve any missing files, overlaps, or out-of-range addresses. The lightning button writes only that row and still honors the erase-all setting.
2. Choose a baud rate and SPI mode. The defaults are `921600` and `DIO`. Connections detected as USB-Serial-JTAG are capped at `460800` baud. Try `230400` or `115200` if the connection is unstable.
3. Click **Start flashing** and follow progress in the log at the bottom. The app verifies writes by default and skips verification in Secure Download Mode. Wait for the task to finish before disconnecting the board or starting another operation.
4. If flashing fails, check the log for the error, then check port availability, drivers, and wiring. You can copy the full log or just the selected text.

> **Erasing the entire flash removes the application, NVS settings, assets, and all other data.** Back up first. When updating just the application or a single partition, make sure **Erase all before flashing** is off.

### Merge, export and back up

| Action | Result |
| --- | --- |
| Merge | Creates a `.bin` starting at `0x0` in the local firmware library, up to 256 MiB. Gaps between selected images are filled with `0xFF`. Flashing the merged image also writes those gaps |
| Export firmware | Copies the selected files individually to a directory of your choice, with addresses in their filenames |
| Read flash | Reads the entire flash from `0x0` and saves `read-<timestamp>.bin` in the local firmware library |

Reading flash and erasing the entire flash or a region require a helper program (stub) on the chip. These operations are unavailable in ROM-only mode. See the [serial flasher documentation](./src-tauri/crates/wheat-esptool/README.md) (Chinese).

## Firmware Management

![Local test images, a pinned build and recent ESP-IDF and PlatformIO projects](images/en-firmware.png)

**Recent Projects** stores paths to build configurations. Search by name, path, or note and pin frequent projects. Importing again reloads the build from disk. Removing an entry leaves the project files intact.

**Local Firmware** lists `.bin` files in the temporary `wheat-esp-tools/firmware/` directory. You can search, refresh, or open the directory. Deleting an entry also deletes the file from disk.

### Quick Flash

Both shortcuts write at `0x0`. Use a complete image built for that address. For a standalone application or partition image with a different offset, use [Firmware Flash](#firmware-flash).

- **Quick Flash** in **Local Firmware** uses the baud rate, SPI mode, and erase-all setting from the main flash page.
- In **Windows File Explorer**, right-click a `.bin` file and choose **快速烧录** (Quick Flash). This window uses `460800` baud and `DIO`, skips the full-chip erase, and follows the same verification rules as the main flash page. Select a port with ↑ or ↓ and press `Enter`, or click a port to start immediately. Pressing `Esc` closes the window and requests cancellation if a write is in progress.

On Windows, the app registers both context menu entries for the current user at startup. Right-click `flasher_args.json` and choose **导入到 Wheat ESP Tools** (Import into Wheat ESP Tools) to review the offsets in the main window before flashing.

![Quick Flash window showing a simulated transfer to COM7](images/en-quick-flash.png)

## Partition Table

### From Device

The partition table offset defaults to `0x8000`. Set the offset and read baud rate for your project, then click **Read Table**. The charts show the flash layout and relative partition sizes. The table lists type, subtype, offset, size and flags, and can be copied as CSV.

![ESP32-S3 flash layout, size comparison and seven partition entries](images/en-partition1.png)

Each row offers a backup, write or erase operation. A binary must fit in the target partition. The board resets after writing. Check the target and save a backup before writing or erasing.

### Offset Align

Paste an ESP-IDF partition CSV on the left. Keep known offsets and leave the rest blank. The tool aligns application partitions to 64 KiB and data partitions to 4 KiB. The displayed total adds up partition sizes and excludes leading space and alignment gaps. To check whether the layout fits, add the last partition’s offset and size.

![Input CSV with blank offsets and the aligned partition table](images/en-partition2.png)

```csv
# Name, Type, SubType, Offset, Size, Flags
nvs,      data, nvs,      0x9000, 16K,
otadata,  data, ota,            , 8K,
phy_init, data, phy,            , 4K,
ota_0,    app,  ota_0,          , 3M,
ota_1,    app,  ota_1,          , 3M,
assets,   data, spiffs,         , 1920K,
coredump, data, coredump,       , 64K,
```

With the default partition table offset of `0x8000`, `ota_0` starts at `0x10000`. The 64 KiB `coredump` partition starts at `0x7F0000` and ends at byte `0x7FFFFF`, so this layout fits exactly in 8 MiB of flash.

## OTA Partitions

Read the OTA information to compare the sequence numbers, CRCs, and validity of the two `otadata` records. The left panel shows the boot slot inferred from those records. Check the target on the right before proceeding. The current boot slot may be selected by default.

![Two OTA metadata records, active boot slot and target partition controls](images/en-ota.png)

1. To update the inactive slot, select it and back up its contents. Check that the application `.bin` fits the partition. Use a standalone application image here. A merged flash image can overwrite other partitions.
2. Writing the application resets the board and leaves the boot selection unchanged. Once the write succeeds, switch boot slots. The tool updates and reads back `otadata`, then resets the board.
3. Erasing `otadata` clears the boot selection records. Erasing an OTA application partition removes the image in that slot.

## NVS Partition

Reading from the board locates NVS through the partition table. You can also open a local `.bin` image and filter by namespace, key or value.

![NVS key-value list with display brightness changed from 78 to 85, pending write-back](images/en-nvs.png)

Edit non-binary values inline, mark entries for deletion, or revert individual rows or all changes. Export creates a new `.bin` in the temporary `nvs/` directory and leaves the original intact. Only data read from a device can be written back directly. Read again after changing boards or ports, then confirm the offset, size, and change count. Encrypted or empty partitions may have no readable entries.

## Crash Analysis

Read the board’s `coredump` partition or open a local dump (`.bin`, `.core`, or `.elf`). Then load the application `.elf` from **the exact build that crashed**. A mismatched ELF can point to the wrong functions and line numbers. Inspect the backtrace, registers, and tasks, or export a `.txt` report.

![Crash report showing a LoadProhibited exception in display_task and its source location](images/en-crash.png)

## Bluetooth

### BLE advertisements

Click **Start Scanning** to use your computer’s Bluetooth adapter. Devices are sorted by signal strength. Filter by name, address, service UUID, hexadecimal data, or minimum RSSI. Expand a card to see the manufacturer and service data reported by the system and the update count. The scanner does not capture complete raw advertising packets.

![Nearby BLE devices with Studio-S3 advertisement data and service UUIDs expanded](images/en-ble.png)

### GATT communication

Click **Connect** on a device card to stop scanning and discover its services. Read, write, or subscribe to notifications as allowed by each characteristic. Service `0x00FF` and characteristics `0xFF01` and `0xFF02` belong to the example peripheral. Your device determines the available UUIDs and operations.

![GATT characteristic controls, counter notifications and a message echo](images/en-gatt.png)

### Classic Bluetooth

Classic Bluetooth scanning is available on Windows only. Discover BR/EDR devices and filter by name, address, pairing, or connection state. Device cards show the device class and signal strength when Windows provides RSSI.

![Classic Bluetooth scan with headphones, keyboard, laptop and pairing details](images/en-classic.png)

## Chip Pinout

Pin diagrams are available for ESP32, ESP32-S3, ESP32-C3, ESP32-C5, ESP32-C6, ESP32-P4, and ESP32-S31. The [serial flasher](./src-tauri/crates/wheat-esptool/README.md) supports additional chips.

Choose the chip and package revision. Hover to preview a pin or click to lock the details. Search for `GPIO13`, `UART` or `ADC` to highlight matches. The side panel lists supply, reset state, IO MUX and analog functions.

Select **Datasheet** next to the chip selector to open the official datasheet in your default browser. The datasheet follows the app language. For ESP32-P4, `v3.x` opens the series datasheet and `v1.x` opens the datasheet for chip revision v1.3. The footer shows the CPU, package, and pin count.

![ESP32-S3 pinout with GPIO13 selected and its alternate functions displayed](images/en-pinout.png)

## Image Tools

[Still images](#jpg-to-sjpg) · [GIF to EAF](#gif-to-eaf) · [EAF to GIF](#eaf-to-gif) · [MP4 to EAF](#mp4-to-eaf) · [GIF compression](#gif-compression)

Choose a tool at the top, drop in your files, and set output options on the right. The round-display examples use 360 × 360 pixel frames.

### JPG to SJPG

Import JPG, PNG, WebP, BMP, or GIF files, resize them for the display, and export LVGL `.sjpg` files or C arrays in batches. JPEG quality defaults to 90 and strip height to 16 pixels. To preserve animation, use [GIF to EAF](#gif-to-eaf).

![Nine expression images with SJPG slice height, quality and output size settings](images/en-jpg-to-sjpg.png)

### GIF to EAF

Encode GIFs as `.eaf` animations for `esp_lv_eaf_player`. Select a result to preview it or open an existing EAF file.

![Heart eyes in the GIF to EAF preview with encoding options](images/en-gif-to-eaf.png)

| Option | Behavior |
| --- | --- |
| Encoding | JPEG uses 24-bit color. RLE and RLE + Huffman support 4-bit and 8-bit indexed color |
| JPEG quality | Defaults to 85. Higher quality usually increases file size |
| Strip height | Defaults to 32 pixels. Set to 0 for a single full-frame JPEG strip to reduce overhead |
| Frame step | Keep N frames and skip one. Use 0 to keep all frames |
| Similar frame merging | The default threshold is 1. Use 0 to reuse identical frames only |

### EAF to GIF

EAF omits frame delays, so choose an output frame rate. The default is 10 FPS. Adjust size, palette, dithering and frame differencing, then check playback before saving.

![Winking cat in the EAF to GIF preview](images/en-eaf-to-gif.png)

### MP4 to EAF

Choose a target resolution, sampling rate, and EAF encoding options. Sampling stops after 600 frames per video, covering about 60 seconds at the default 10 FPS. For longer videos, lower the sampling rate or split the video first.

![Star-eyed expression with MP4 sampling controls and EAF preview](images/en-mp4-to-eaf.png)

### GIF compression

Reduce file size by resizing, skipping frames, sharing a palette or encoding frame differences. Defaults are 64 colors, dithering off, frame differencing on and a lossy setting of 40. Keep the original delays or use a fixed delay.

![Smiling cat preview and GIF compression size comparison](images/en-gif-compress.png)

## Audio Tools

### WAV to OGG

Convert PCM or IEEE Float WAV files to Ogg Opus in batches. Select a sound to inspect the waveform or listen to the result. Trim the duration and keep the input channels or choose mono or stereo. The built-in `libopus-wasm` encoder works without an FFmpeg installation.

![Five notification sounds with waveforms, playback controls and Ogg Opus preview](images/en-wav-to-ogg.png)

| Parameter | Options |
| --- | --- |
| Sample rate | 8, 12, 16, 24 or 48 kHz. Default 16 kHz |
| Target bitrate | Default 16 kbps |
| Intermediate PCM bit depth | 16, 24 or 32 bits. Default 16 bits |
| Encoder complexity | 0–10. Default 10 |
| Frame duration | 20, 40 or 60 ms. Default 60 ms |

Open `.ogg`, `.opus` or `.oga` for preview and codec detection. The app can identify Opus, Vorbis and FLAC. Conversion produces Opus. An external tool may report the Opus decoding clock of 48 kHz.

## Font Tools

Select a TTF or OTF file, enter the desired sizes, character ranges and extra symbols, then inspect the preview. Generate several sizes at once or import characters from an existing LVGL C font. C arrays support 1, 2, 4 or 8 bpp. Binary output supports 1, 2 or 4 bpp.

![LVGL font settings with three output sizes and a control panel text preview](images/en-font.png)

## File Tools

### mmap asset packing

Choose the asset root, review relative paths and sizes for images, audio and fonts, then pack them into an mmap `.bin` image. The firmware needs a reader for this indexed format.

![Asset folder, file list and packed mmap image details](images/en-mmap-assets.png)

- Each relative path must fit in 31 UTF-8 bytes. The packer skips `config.json`.
- An existing `index.json` is included. You can generate one if it is missing.
- Preview names, sizes and offsets in the map table, or open an existing image to inspect its contents and extract `index.json`.

## Settings and data directories

Open **Settings** to see the installed version, check for updates, switch between English and Simplified Chinese, remember window size and position, or clear the cache.

![Language selection, window preferences, cache management and updates](images/en-settings.png)

The app creates `wheat-esp-tools/` under the system temporary directory. On Windows this is usually `%TEMP%\wheat-esp-tools\`. Linux and macOS use their respective temporary directories.

> **Clearing the cache preserves only `firmware/`.** Partition backups, NVS exports, and crash dumps can be deleted. The operating system may also remove the entire temporary directory. Copy important files to your project directory.

| Subdirectory | Contents |
| --- | --- |
| `firmware/` | Local images, merged files and full flash backups |
| `partitions/` and `partition/` | Partition table backups and individual partition dumps |
| `ota/` and `nvs/` | OTA data, NVS reads, and exports |
| `coredump/` | Crash dumps read from the board |

## Build from source

Install Node.js, Yarn, Rust, and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. Run these commands from the repository root.

```bash
yarn install --frozen-lockfile
yarn tauri dev
```

| Command | Purpose |
| --- | --- |
| `yarn build` | Type-check and build the frontend |
| `node --test scripts/*.test.mjs` | Run the frontend regression tests with Node.js 24 (recommended) |
| `cargo test --manifest-path src-tauri/Cargo.toml --locked` | Run the Rust desktop tests |
| `yarn tauri build --no-bundle` | Build the desktop executable without generating installers or update packages |

For distribution, `yarn tauri build` writes installers to `src-tauri/target/release/bundle/`. This project enables [updater signing](https://v2.tauri.app/plugin/updater/). Signed builds require `TAURI_SIGNING_PRIVATE_KEY`. The application version comes from `version` in [`src-tauri/tauri.conf.json`](./src-tauri/tauri.conf.json).

## License

[MIT License](./LICENSE)
