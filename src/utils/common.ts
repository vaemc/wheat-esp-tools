import { invoke } from "@tauri-apps/api/core";
import { dirname, join } from "@tauri-apps/api/path";
import { readTextFile, readDir, remove } from "@tauri-apps/plugin-fs";
import type { FileInfo, Firmware } from "@/model/model";
import type { SerialPortDetail } from "@/types/serial";
import { CONFIG_FILENAMES } from "@/utils/path";

interface RustFileInfo {
  name: string;
  is_dir: boolean;
  is_file: boolean;
  len: number;
  create_time: number;
}

interface FlashImageEntry {
  path?: string;
  offset?: string | number;
}

export async function getSerialPortList() {
  return (await invoke("get_serial_port_list")) as string[];
}

export async function getSerialPortDetails() {
  return (await invoke("get_serial_port_details")) as SerialPortDetail[];
}

export async function getFirmwareList(dir: string) {
  const entries = await readDir(dir);
  return Promise.all(entries.filter((entry) => entry.isFile).map((entry) => join(dir, entry.name)));
}

async function readFlashConfig(path: string, name: string): Promise<Record<string, unknown>> {
  try {
    const config = JSON.parse((await readTextFile(path)).replace(/^\uFEFF/, ""));
    if (!config || typeof config !== "object" || Array.isArray(config)) {
      throw new Error("配置根节点必须是对象");
    }
    return config;
  } catch (e) {
    throw new Error(`无法解析 ${name}: ${e}`);
  }
}

async function imagePath(folder: string, file: string) {
  if (typeof file !== "string" || !file.trim()) throw new Error("无效的固件路径");
  const normalized = file.replace(/\\/g, "/");
  if (/^[a-zA-Z]:\//.test(normalized) || normalized.startsWith("/")) return file;
  return join(folder, ...normalized.split("/").filter(Boolean));
}

export async function getIDFArgsConfig(path: string) {
  const config = await readFlashConfig(path, CONFIG_FILENAMES.idf);

  const app = config.app as { file?: string } | undefined;
  const extra = config.extra_esptool_args as { chip?: string } | undefined;
  const flashFiles = config.flash_files as Record<string, string> | undefined;
  if (typeof app?.file !== "string" || !app.file.trim() ||
      typeof extra?.chip !== "string" || !extra.chip.trim() ||
      !flashFiles || typeof flashFiles !== "object" || Array.isArray(flashFiles) ||
      !Object.keys(flashFiles).length) {
    throw new Error("flasher_args.json 缺少 app / extra_esptool_args / flash_files");
  }

  const folderPath = await dirname(path);
  const list = {
    appName: app.file.split(".")[0],
    chip: extra.chip.toUpperCase(),
    flashFiles: [] as Firmware[],
  };

  for (const item of Object.keys(flashFiles)) {
    list.flashFiles.push({
      check: true,
      path: await imagePath(folderPath, flashFiles[item]),
      address: item,
    });
  }

  return list;
}

export async function getPlatformIOArgsConfig(path: string) {
  const config = await readFlashConfig(path, CONFIG_FILENAMES.platformio);

  const extra = config.extra as {
    application_offset?: string | number;
    flash_images?: FlashImageEntry[];
  } | undefined;
  if (!config.env_name || extra?.application_offset == null || !String(extra.application_offset).trim()) {
    throw new Error("idedata.json 缺少 env_name / extra.application_offset");
  }

  const folderPath = await dirname(path);
  const list = {
    appName: String(config.env_name),
    chip: "",
    flashFiles: [] as Firmware[],
  };

  list.flashFiles.push({
    check: true,
    path: await join(folderPath, "firmware.bin"),
    address: String(extra.application_offset),
  });

  const images = extra.flash_images ?? [];
  if (!Array.isArray(images)) throw new Error("idedata.json 的 flash_images 必须是数组");
  for (const item of images) {
    if (!item?.path || item.offset == null) {
      throw new Error("idedata.json 中的固件条目缺少路径或地址");
    }
    list.flashFiles.push({
      check: true,
      path: await imagePath(folderPath, item.path),
      address: String(item.offset),
    });
  }

  return list;
}

export async function openFileInExplorer(path: string) {
  try {
    await invoke("open_file_in_explorer", { path });
  } catch (err) {
    console.error("[openFileInExplorer]", err);
  }
}

export async function openDirectoryInExplorer(path: string) {
  try {
    await invoke("open_directory_in_explorer", { path });
  } catch (err) {
    console.error("[openDirectoryInExplorer]", err);
  }
}

export async function getFileInfo(path: string) {
  const info = (await invoke("get_file_info", { path })) as RustFileInfo;
  return {
    name: info.name,
    isFile: info.is_file,
    isDir: info.is_dir,
    len: info.len,
    createTime: info.create_time,
  } as FileInfo;
}

export async function removeFile(path: string) {
  await remove(path);
}

export { CONFIG_FILENAMES };
