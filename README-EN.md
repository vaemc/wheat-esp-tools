# ![Wheat ESP Tools](images/banner.jpg)

[简体中文](./README.md) · English · [Download](https://github.com/vaemc/wheat-esp-tools/releases)

Wheat ESP Tools is a desktop toolkit for ESP development boards on Windows, Linux, and macOS. Import an ESP-IDF or PlatformIO build, check where each image fits in flash, and program the board. The same workspace lets you inspect partitions, debug Bluetooth devices and analyze crashes.

> Both language editions use 1600 × 1000 screenshots captured in Ego Lite. Ports, firmware, partitions, Bluetooth devices, logs and conversion previews use demonstration data. Check your own build configuration and board capacity before flashing.

| Task | Pages |
| --- | --- |
| Get started | [Installation and connection](#installation-and-connection) · [Firmware Flash](#firmware-flash) · [Firmware Management](#firmware-management) · [Quick Flash](#quick-flash) |
| Storage and diagnostics | [Partition Table](#partition-table) · [OTA Partitions](#ota-partitions) · [NVS Partition](#nvs-partition) · [Crash Analysis](#crash-analysis) |
| Hardware | [Bluetooth](#bluetooth) · [GATT communication](#gatt-communication) · [Chip Pinout](#chip-pinout) |
| Prepare assets | [Image Tools](#image-tools) · [Audio Tools](#audio-tools) · [Font Tools](#font-tools) · [File Tools](#file-tools) |
| Application | [Settings and data directories](#settings-and-data-directories) · [Build from source](#build-from-source) · [License](#license) |

## Installation and connection

1. Install Wheat ESP Tools from [Releases](https://github.com/vaemc/wheat-esp-tools/releases). The installer includes the tools needed for flashing.
2. Connect your board with a USB data cable. Install the appropriate serial driver, such as CH340 or CP210x, if needed. Open the port list in the upper right to check the port name and USB device details.
3. Select the port and click **Read device info**. The header shows the chip, MAC address, flash capacity, PSRAM and crystal frequency when available. Click the MAC address to copy it. In a narrow window, open **…** to see all fields.
4. Read device info again after switching ports. Bluetooth scanning, pinout lookup, local file inspection and asset conversion work without an ESP serial connection.

## Firmware Flash

![Firmware queue with four selected images, a flash layout and device information](images/en-flash.png)

### Import files

| Source | Select or drop | What happens |
| --- | --- | --- |
| Binary images | One or more `.bin` files | A single hexadecimal address in the filename fills the address field. For example, `panel_0x10000.bin` maps to `0x10000`. You can edit the address manually |
| ESP-IDF | `build/flasher_args.json` | Loads the image paths and addresses and adds the configuration to recent projects |
| PlatformIO | `.pio/build/<environment>/idedata.json` | Loads the build environment and adds it to recent projects |

### Check the layout and flash

The screenshot above shows an ESP32-S3 with 8 MB of flash. The queue contains `bootloader.bin`, `partition-table.bin`, `studio-panel.bin` and `assets.bin`. The layout shows where each segment starts. The percentage compares the combined size of the selected files with flash capacity.

1. Check the rows to write. Verify the addresses, sizes and partition boundaries. The lightning button writes only its own row.
2. Choose a baud rate and SPI mode. The defaults are `921600` and `DIO`. Other modes are `QIO`, `QOUT` and `DOUT`. Lower the baud rate if the connection is unreliable.
3. Click **Start flashing**. The app verifies the write automatically and shows progress and logs at the bottom. Only one flash operation can run at a time.
4. Keep the board connected while reading or writing. If a job fails, check port availability, drivers, wiring and the output log. You can collapse the log, copy it in full or press `Ctrl+C` to copy a selection.

> **Erasing the entire flash removes the application, NVS settings and assets.** Back up any data you need before selecting **Erase all before flashing**.

### Merge, export and back up

| Action | Result |
| --- | --- |
| Merge | Combines selected images at their specified offsets. Confirm the output name to save it in the local firmware library. The default is `merge-bin-<timestamp>.bin`. No device is required |
| Export firmware | Copies the selected files individually to a directory of your choice, with addresses in their filenames |
| Read flash | Reads the entire chip from `0x0` and saves `read-<timestamp>.bin` in the local firmware library |

## Firmware Management

![Local test images, a pinned build and recent ESP-IDF and PlatformIO projects](images/en-firmware.png)

**Recent Projects** lets you search names, paths and notes, pin frequent builds and reload a configuration on the flash page.

**Local Firmware** lists `.bin` files in the temporary `wheat-esp-tools/firmware/` directory. Open the folder, refresh the list or search for an image. Quick Flash here uses the current flash settings and starts at `0x0`. Deleting a local image removes the file from disk. Removing a recent project only clears the history entry.

### Quick Flash

With the Windows Explorer integration installed, open a merged BIN image from its context menu. The separate window writes at `0x0` using `DIO` and `460800` baud, then verifies the write. Select the port with the arrow keys and press `Enter`, or click a port to start immediately. Press `Esc` to close. Use the main flash page for images that require another offset.

![Quick Flash window showing a simulated transfer to COM7](images/en-quick-flash.png)

## Partition Table

### From Device

The partition table offset defaults to `0x8000`. Set the offset and read baud rate for your project, then click **Read Table**. The charts show the flash layout and relative partition sizes. The table lists type, subtype, offset, size and flags, and can be copied as CSV.

![ESP32-S3 flash layout, size comparison and seven partition entries](images/en-partition1.png)

Each row offers a backup, write or erase operation. A binary must fit in the target partition. The board resets after writing. Check the target and save a backup before writing or erasing.

### Offset Align

Paste an ESP-IDF partition CSV on the left. Keep known addresses and leave the other offsets empty. The right pane fills the gaps using alignment rules and shows total space used. No board is required.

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

## OTA Partitions

Read the OTA information to compare the sequence numbers, CRCs and validity of the two `otadata` records. The example shows `ota_0` as the active slot with `ota_1` selected for the next operation.

![Two OTA metadata records, active boot slot and target partition controls](images/en-ota.png)

Writing an application and switching the boot slot are separate actions. Check the new image before switching slots and resetting. Erasing `otadata` changes the boot selection information. Erasing an OTA app partition removes its image.

## NVS Partition

Reading from the board locates NVS through the partition table. You can also open a local `.bin` image and filter by namespace, key or value.

![NVS key-value list with display brightness changed from 78 to 85, pending write-back](images/en-nvs.png)

Edit non-binary values inline, mark entries for deletion, revert one row or reset all changes. Export a new `.bin` to keep a separate copy. Only data read from a device can be written back directly. Check the target offset, size and change count before confirming. Encrypted or empty partitions may yield no readable entries.

## Crash Analysis

Read the `coredump` partition or open a local dump. Load the `.elf` from **the exact build that produced the running firmware**. Check the ELF match indicator before following the backtrace to functions, files and line numbers. Inspect registers and tasks or export the report for further investigation.

![Crash report showing a LoadProhibited exception in display_task and its source location](images/en-crash.png)

## Bluetooth

### BLE advertisements

Click **Start Scanning** to list devices by signal strength. Combine filters for name, MAC address, service UUID, advertisement data and RSSI. Expand a device card to inspect manufacturer data, service data, raw advertisements and reception counts.

![Nearby BLE devices with Studio-S3 advertisement data and service UUIDs expanded](images/en-ble.png)

### GATT communication

Click **Connect** on a device card to stop scanning and open its services. Depending on characteristic properties, you can read, write or subscribe to notifications. The sample peripheral exposes service `0x00FF` with message echo on `0xFF01` and counter updates on `0xFF02`. Other peripherals expose their own services and characteristics.

![GATT characteristic controls, counter notifications and a message echo](images/en-gatt.png)

### Classic Bluetooth

On Windows, discover BR/EDR devices and filter by name, address, pairing or connection state. Device cards show their class and signal strength when Windows provides RSSI.

![Classic Bluetooth scan with headphones, keyboard, laptop and pairing details](images/en-classic.png)

## Chip Pinout

Available chips include ESP32, ESP32-S3, ESP32-C3, ESP32-C5, ESP32-C6, ESP32-P4 and ESP32-S31.

Choose the chip and package revision. Hover to preview a pin or click to lock the details. Search for `GPIO13`, `UART` or `ADC` to highlight matches. The side panel lists supply, reset state, IO MUX and analog functions.

Select **Datasheet** next to the chip selector to open the official datasheet in your default browser. The datasheet follows the app language. For ESP32-P4, `v3.x` opens the series datasheet and `v1.x` opens the datasheet for chip revision v1.3. The footer shows the CPU, package, and pin count.

![ESP32-S3 pinout with GPIO13 selected and its alternate functions displayed](images/en-pinout.png)

## Image Tools

[Still images](#jpg-to-sjpg) · [GIF to EAF](#gif-to-eaf) · [EAF to GIF](#eaf-to-gif) · [MP4 to EAF](#mp4-to-eaf) · [GIF compression](#gif-compression)

Choose a tool at the top, drop a batch of assets into the workspace and set output options on the right. The animation examples feature eight original cat expressions designed for a 360 × 360 circular display.

### JPG to SJPG

Load JPG, PNG, WebP or BMP images and resize them to fit your display. JPEG quality defaults to 90 and strips default to 16 pixels high. Export LVGL `.sjpg` files or C arrays in batches.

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

Choose a short video, set the sampling rate and target resolution, then select the EAF encoding options. The star-eyed expression uses a sampling rate of 10 FPS.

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

Switch between English and Simplified Chinese, remember the window position and size, check for updates and clear cached files.

![Language selection, window preferences, cache management and updates](images/en-settings.png)

The working directory is `%TEMP%\wheat-esp-tools\`. The app preserves `firmware/` when clearing the cache. Copy any firmware and backups you need to keep into a permanent project directory.

| Subdirectory | Contents |
| --- | --- |
| `firmware/` | Local images, merged files and full flash backups |
| `partitions/` and `partition/` | Partition table backups and individual partition dumps |
| `ota/` and `nvs/` | OTA data, NVS reads and exports |

## Build from source

Install Node.js, Yarn, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Run the following commands in the repository root.

```bash
yarn install
yarn tauri dev
```

Use `yarn build` to check and build the frontend. Run `yarn tauri build` to produce desktop installers in `src-tauri/target/release/bundle/`.

## License

[MIT License](./LICENSE)
