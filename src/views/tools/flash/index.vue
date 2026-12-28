<template>
  <div class="flash-page">
    <div class="firmware-workspace">
      <section class="flash-panel queue-panel" :class="{ dragging }">
        <header class="flash-head">
          <FolderOpenOutlined />
          <h2>{{ t("workspace.queue") }}</h2>
          <span class="count">{{ firmwareList.length }}</span>
          <a-button class="add-btn" :disabled="busy" @click="browse">
            <template #icon><PlusOutlined /></template>
            {{ t("workspace.add") }}
          </a-button>
        </header>
        <button v-if="!firmwareList.length" type="button" class="drop-area" :disabled="busy" @click="browse">
          <ChipArtwork />
          <strong>{{ t("workspace.drop") }}</strong>
          <span class="formats">.bin <i /> flasher_args.json <i /> idedata.json</span>
          <span class="browse"><UploadOutlined /> {{ t("workspace.browse") }}</span>
          <span class="file-example">{{ t("workspace.example") }}</span>
        </button>
        <div v-else class="table-area">
          <table>
            <thead>
              <tr>
                <th>
                  <a-checkbox
                    :checked="selected.length === firmwareList.length"
                    :indeterminate="selected.length > 0 && selected.length < firmwareList.length"
                    :disabled="busy"
                    :aria-label="t('flash.select')"
                    @change="toggleAll"
                  />
                </th>
                <th>{{ t("flash.path") }}</th>
                <th class="address-col">{{ t("flash.address") }}</th>
                <th class="size-col">{{ t("flash.size") }}</th>
                <th>{{ t("flash.action") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(file, index) in firmwareList" :key="index">
                <td><a-checkbox v-model:checked="file.check" :disabled="busy" :aria-label="file.path" /></td>
                <td :title="file.path" @dblclick="revealFirmwarePath(file.path)">
                  <div class="file-cell">
                    <span class="bin-icon" :style="{ color: segmentColor(index) }">
                      <FileOutlined />
                    </span>
                    <div class="file-text">
                      <b>{{ basename(file.path) }}</b>
                      <span class="path">{{ file.path }}</span>
                    </div>
                  </div>
                </td>
                <td class="address-cell">
                  <a-input
                    v-model:value="file.address"
                    :aria-label="t('flash.address')"
                    :disabled="busy"
                    :status="validAddress(file.address) ? undefined : 'error'"
                    placeholder="0x…"
                  />
                </td>
                <td class="file-size">{{ file.size || "—" }}</td>
                <td>
                  <button class="icon-button" :disabled="busy" :title="t('flash.flashRow')" @click="flash([file])">
                    <ThunderboltOutlined />
                  </button>
                  <button class="icon-button remove" :disabled="busy" :title="t('flash.remove')" @click="firmwareList.splice(index, 1)">
                    <DeleteOutlined />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="dragging" class="drop-overlay">{{ t("common.upload.dropHere") }}</div>
        <footer class="queue-footer">
          <span>{{ t("workspace.count", { n: selected.length }) }}</span>
          <a-button :disabled="busy || !selected.length" :loading="exporting" @click="exportAll">
            <template #icon><ExportOutlined /></template>
            {{ t("flash.export") }}
          </a-button>
          <a-button :disabled="busy || !selected.length" @click="merge">
            <template #icon><MergeCellsOutlined /></template>
            {{ t("flash.merge") }}
          </a-button>
        </footer>
      </section>
      <FlashMap v-if="firmwareList.length" :files="firmwareList" />
    </div>

    <section class="flash-panel settings-panel">
      <header class="flash-head">
        <ControlOutlined />
        <h2>{{ t("workspace.options") }}</h2>
      </header>
      <FlashOptionsBar
        v-model:baud-rate="selectedBaud"
        v-model:spi-mode="selectedMode"
        v-model:erase-before-flash="eraseChecked"
        :disabled="busy"
        vertical
      />
      <div class="flash-actions">
        <a-button
          type="primary"
          :disabled="busy"
          :danger="eraseChecked"
          :loading="flashing"
          block
          @click="flash(selected)"
        >
          <template #icon><ThunderboltFilled /></template>
          {{ t(eraseChecked ? "workspace.eraseWrite" : "workspace.start") }}
        </a-button>
        <div class="flash-quick">
          <a-button :disabled="busy" :loading="quickAction === 'read'" @click="runQuickAction('read')">
            <template #icon><DownloadOutlined /></template>
            {{ t("flash.readFlash") }}
          </a-button>
          <a-button :disabled="busy" class="erase" :loading="quickAction === 'erase'" @click="runQuickAction('erase')">
            <template #icon><ClearOutlined /></template>
            {{ t("flash.eraseAllFlash") }}
          </a-button>
        </div>
      </div>
    </section>

    <a-modal
      v-model:open="mergeModalOpen"
      :title="$t('flash.mergeNameTitle')"
      :ok-text="$t('flash.mergeNameOk')"
      :cancel-text="$t('flash.mergeNameCancel')"
      :confirm-loading="merging"
      :closable="!merging"
      :mask-closable="!merging"
      :keyboard="!merging"
      :cancel-button-props="{ disabled: merging }"
      destroy-on-close
      @ok="confirmMerge"
    >
      <p class="merge-name-hint">{{ $t("flash.mergeNameHint") }}</p>
      <a-input
        v-model:value="mergeFileName"
        :placeholder="$t('flash.mergeNamePlaceholder')"
        allow-clear
        @pressEnter="confirmMerge"
      />
    </a-modal>
  </div>
</template>
<script setup lang="ts">
import { computed, onActivated, ref } from "vue";
import { useI18n } from "vue-i18n";
import { message } from "ant-design-vue";
import { confirmErase } from "@/utils/confirmErase";
import {
  ClearOutlined, ControlOutlined, DeleteOutlined, DownloadOutlined, ExportOutlined,
  FileOutlined, FolderOpenOutlined, MergeCellsOutlined, PlusOutlined, ThunderboltFilled,
  ThunderboltOutlined, UploadOutlined,
} from "@ant-design/icons-vue";
import { open } from "@tauri-apps/plugin-dialog";
import FlashOptionsBar from "@/components/FlashOptionsBar.vue";
import { isTauri } from "@tauri-apps/api/core";
import FlashMap from "./FlashMap.vue";
import ChipArtwork from "./ChipArtwork.vue";
import type { Firmware } from "@/model/model";
import { getFileInfo, openDirectoryInExplorer, openFileInExplorer } from "@/utils/common";
import { mergeBin, writeFlash, reportEspflashError } from "@/utils/espflash";
import { useFlashOptions } from "@/composables/useFlashOptions";
import { useTauriDragDrop } from "@/composables/useTauriDragDrop";
import { addressFromFile, validAddress, segmentColor } from "./firmwareInput";
import { formatCompactTimestamp } from "@/utils/datetime";
import { formatBytes } from "@/utils/formatBytes";
import { storeToRefs } from "pinia";
import { useToolsStore } from "@/stores/Tool";
import { useHistoryStore } from "@/stores/history";
import { usePortStore } from "@/stores/port";
import { useEspflashStore } from "@/stores/espflash";
import { useImportToFlash } from "@/views/tools/firmware/composables/useImportToFlash";
import { useFlashQuickActions } from "./composables/useFlashQuickActions";
import { exportFirmwareFilesToDir } from "./composables/useExportFirmware";
import { basename, CONFIG_FILENAMES } from "@/utils/path";

const { t } = useI18n();
const portStore = usePortStore();
const store = useToolsStore();
const historyStore = useHistoryStore();
const espflashStore = useEspflashStore();
const {
  baudRate: selectedBaud,
  spiMode: selectedMode,
  eraseBeforeFlash: eraseChecked,
} = useFlashOptions();
const { eraseFlash, readFlash } = useFlashQuickActions(selectedBaud);
const { applyFlashConfig } = useImportToFlash();

const { firmwareList } = storeToRefs(store);
const selected = computed(() => firmwareList.value.filter((file) => file.check));
const dragging = ref(false);
const importing = ref(false);
const quickAction = ref<"read" | "erase" | null>(null);
const exporting = ref(false);
const flashing = ref(false);
const mergeModalOpen = ref(false);
const mergeFileName = ref("");
const merging = ref(false);
const busy = computed(() =>
  Boolean(quickAction.value || flashing.value || exporting.value || merging.value ||
    importing.value || espflashStore.busy)
);

// Older persisted queues only stored rounded display sizes. Refresh metadata on return.
let metadataRequest = 0;
onActivated(() => {
  if (!isTauri()) return;
  const request = ++metadataRequest;
  for (const file of firmwareList.value) {
    void getFileInfo(file.path).then(
      (info) => {
        if (request !== metadataRequest) return;
        file.bytes = info.isFile ? info.len : undefined;
        file.size = info.isFile ? formatBytes(info.len) : "";
      },
      () => {
        if (request !== metadataRequest) return;
        file.bytes = undefined;
        file.size = "";
      }
    );
  }
});

function toggleAll() {
  const check = selected.value.length !== firmwareList.value.length;
  for (const file of firmwareList.value) file.check = check;
}

async function revealFirmwarePath(path: string) {
  try {
    await getFileInfo(path);
    await openFileInExplorer(path);
  } catch {
    message.warning(t("flash.dialog.pathNotFound"));
  }
}

function ready(files: Firmware[]) {
  if (busy.value) return false;
  if (!files.length) {
    message.warning(t(firmwareList.value.length ? "flash.dialog.selectOneFirmware" : "flash.dialog.addFirmware"));
    return false;
  }
  if (files.some((x) => !x.path.trim())) {
    message.warning(t("flash.dialog.inputPath"));
    return false;
  }
  if (files.some((x) => !validAddress(x.address))) {
    message.warning(t("workspace.invalid"));
    return false;
  }
  return true;
}

function segments(files: Firmware[]) {
  return files.map(({ path, address }) => ({ path, offset: address.trim() }));
}

async function withPort(erase: boolean, action: (port: string) => Promise<void>, writing = false) {
  if (busy.value) return;
  const port = portStore.selectedPort;
  if (!port) {
    message.warning(t("flash.noPort"));
    return;
  }
  if (erase && !(await confirmErase(port, writing))) return;
  if (port !== portStore.selectedPort || busy.value) return;
  await action(port);
}

function flash(files: Firmware[]) {
  if (!ready(files)) return;
  const items = segments(files);
  const baud = selectedBaud.value;
  const options = { flashMode: selectedMode.value, eraseAll: eraseChecked.value };
  return withPort(options.eraseAll, async (port) => {
    flashing.value = true;
    try {
      await writeFlash(port, baud, items, options);
    } catch (error) {
      reportEspflashError(error, "flash.flashFailed");
    } finally {
      flashing.value = false;
    }
  }, true);
}

function runQuickAction(action: "read" | "erase") {
  return withPort(action === "erase", async (port) => {
    quickAction.value = action;
    try {
      if (action === "erase") await eraseFlash(port);
      else await readFlash(port);
    } finally {
      quickAction.value = null;
    }
  });
}

function merge() {
  if (!ready(selected.value)) return;
  mergeFileName.value = `merge-bin-${formatCompactTimestamp()}.bin`;
  mergeModalOpen.value = true;
}

/** 规范化用户输入的合并文件名 */
function normalizeMergeFileName(raw: string): string | null {
  let name = raw.trim().replace(/[<>:"/\\|?*]/g, "_");
  if (!name) {
    return null;
  }
  if (!/\.bin$/i.test(name)) {
    name += ".bin";
  }
  return name;
}

const confirmMerge = async () => {
  if (!ready(selected.value)) return;
  const items = segments(selected.value);
  const name = normalizeMergeFileName(mergeFileName.value);
  if (!name) {
    message.warning(t("flash.dialog.inputMergeName"));
    return;
  }

  merging.value = true;
  try {
    const { joinTempWorkDir } = await import("@/utils/tempWorkDir");
    const filename = await joinTempWorkDir("firmware", name);

    await mergeBin(filename, items);
    await openFileInExplorer(filename);
    mergeModalOpen.value = false;
  } catch (e) {
    reportEspflashError(e, "flash.mergeFailed");
    return;
  } finally {
    merging.value = false;
  }
};

async function exportAll() {
  if (!ready(selected.value)) return;
  const files = selected.value.map((file) => ({ ...file }));
  exporting.value = true;
  try {
    const dir = await exportFirmwareFilesToDir(files);
    if (!dir) {
      return;
    }
    message.success(
      t("flash.exportSuccess", {
        n: files.length,
        path: dir,
      })
    );
    await openDirectoryInExplorer(dir);
  } catch {
    message.error(t("flash.exportFailed"));
  } finally {
    exporting.value = false;
  }
};

async function browse() {
  if (busy.value) return;
  try {
    const paths = await open({
      multiple: true,
      filters: [
        { name: "Firmware / Config", extensions: ["bin", "json"] },
        { name: "All", extensions: ["*"] },
      ],
    });
    if (paths) await uploadHandle(Array.isArray(paths) ? paths : [paths]);
  } catch {
    message.error(t("workspace.failed"));
  }
}

async function uploadHandle(paths: string[]) {
  dragging.value = false;
  if (!paths.length || busy.value) return;
  importing.value = true;
  try {
    const name = basename(paths[0]).toLowerCase();
    if (paths.length === 1 && (name === CONFIG_FILENAMES.idf || name === CONFIG_FILENAMES.platformio)) {
      if (await applyFlashConfig(paths[0])) historyStore.addPath(paths[0]);
      return;
    }
    if (paths.some((path) => /\.json$/i.test(path))) {
      message.warning(t("workspace.accept"));
      return;
    }
    const results = await Promise.allSettled(paths.map(async (path) => {
      const file = await getFileInfo(path);
      if (!file.isFile || !file.len) return null;
      return { path, bytes: file.len, size: formatBytes(file.len), check: true, address: addressFromFile(path) };
    }));
    const files = results.flatMap((result) =>
      result.status === "fulfilled" && result.value ? [result.value] : []
    );
    if (files.length !== paths.length) message.warning(t("workspace.failed"));
    firmwareList.value.push(...files);
  } catch {
    message.error(t("firmware.importFailed"));
  } finally {
    importing.value = false;
  }
}

useTauriDragDrop({
  onDrop: uploadHandle,
  onEnter: () => { dragging.value = !busy.value; },
  onLeave: () => { dragging.value = false; },
});
</script>
<style scoped src="./flash.css"></style>
