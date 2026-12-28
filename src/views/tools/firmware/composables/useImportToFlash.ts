import { useRouter } from "vue-router";
import { formatBytes } from "@/utils/formatBytes";
import { useToolsStore } from "@/stores/Tool";
import {
  getFileInfo,
  getIDFArgsConfig,
  getPlatformIOArgsConfig,
} from "@/utils/common";
import { basename } from "@/utils/path";

export function useImportToFlash() {
  const router = useRouter();
  const store = useToolsStore();

  async function applyFlashConfig(path: string): Promise<boolean> {
    const filename = basename(path).toLowerCase();
    let config;

    if (filename === "flasher_args.json") {
      config = await getIDFArgsConfig(path);
    } else if (filename === "idedata.json") {
      config = await getPlatformIOArgsConfig(path);
    } else {
      return false;
    }

    await Promise.all(
      config.flashFiles.map(async (item) => {
        try {
          const fileInfo = await getFileInfo(item.path);
          item.bytes = fileInfo.len;
          item.size = formatBytes(fileInfo.len);
        } catch {
          item.size = "";
        }
      })
    );

    store.firmwareList = config.flashFiles;
    return true;
  }

  async function importConfig(path: string): Promise<boolean> {
    const ok = await applyFlashConfig(path);
    if (ok) {
      await router.push({ name: "flash" });
    }
    return ok;
  }

  return { applyFlashConfig, importConfig };
}
