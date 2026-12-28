import { computed, onActivated, ref } from "vue";
import { message } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import { isTauri } from "@tauri-apps/api/core";
import { formatBytes } from "@/utils/formatBytes";
import {
  getFirmwareList,
  getFileInfo,
  removeFile,
} from "@/utils/common";
import { getFirmwareDir } from "@/utils/tempWorkDir";
import { basename } from "@/utils/path";

export interface LocalFirmwareItem {
  key: string;
  path: string;
  title: string;
  sizeLabel: string;
}

async function toListItem(path: string): Promise<LocalFirmwareItem> {
  let sizeLabel = "";
  try {
    const info = await getFileInfo(path);
    sizeLabel = formatBytes(info.len);
  } catch {
    sizeLabel = "";
  }
  return {
    key: path,
    path,
    title: basename(path),
    sizeLabel,
  };
}

export function useLocalFirmware() {
  const { t } = useI18n();
  let generation = 0;
  const items = ref<LocalFirmwareItem[]>([]);
  const keyword = ref("");
  const loading = ref(true);
  const firmwareDir = ref("");

  const filteredItems = computed(() => {
    const q = keyword.value.trim().toLowerCase();
    if (!q) {
      return items.value;
    }
    return items.value.filter((item) =>
      item.title.toLowerCase().includes(q)
    );
  });

  async function refresh() {
    const request = ++generation;
    loading.value = true;
    try {
      const dir = await getFirmwareDir();
      const paths = await getFirmwareList(dir);
      const next = await Promise.all(paths.map(toListItem));
      if (request === generation) {
        firmwareDir.value = dir;
        items.value = next;
      }
    } catch {
      if (request === generation) message.error(t("workspace.listError"));
    } finally {
      if (request === generation) loading.value = false;
    }
  }

  async function remove(path: string) {
    try {
      await removeFile(path);
      await refresh();
    } catch {
      message.error(t("workspace.removeError"));
    }
  }

  onActivated(() => {
    if (isTauri()) void refresh();
    else loading.value = false;
  });

  return {
    items,
    keyword,
    filteredItems,
    loading,
    firmwareDir,
    refresh,
    remove,
  };
}
