<template>
  <div class="flash-page">
    <section class="flash-toolbar">
      <FlashOptionsBar
        v-model:baud-rate="selectedBaud"
        v-model:spi-mode="selectedMode"
        v-model:erase-before-flash="eraseChecked"
      >
        <template #actions>
          <a-button :disabled="busy" :loading="busy" @click="runEraseFlash">
            {{ $t("flash.eraseAllFlash") }}
          </a-button>
          <a-button :disabled="busy" :loading="busy" @click="runReadFlash">
            {{ $t("flash.readFlash") }}
          </a-button>
        </template>
      </FlashOptionsBar>
    </section>

    <Upload
      :title="$t('flash.dropTitle')"
      :subtitle="$t('flash.dropSubtitle')"
      @open="uploadHandle"
      @drop="uploadHandle"
      :isDirectory="false"
      :isMultiple="true"
      :filters="uploadFilters"
    />
    <a-table
      style="margin: 5px 0"
      :bordered="true"
      :pagination="false"
      :dataSource="firmwareList"
      :columns="columns"
      size="small"
      class="scroll"
    >
      <template #headerCell="{ column }">
        <template v-if="column.key === 'check'">
          <a-checkbox
            v-model:checked="flashCheckOption.selectAll"
            :indeterminate="flashCheckOption.indeterminate"
            @change="flashCheckAllChange"
          />
        </template>
      </template>
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'check'">
          <a-checkbox v-model:checked="record.check" />
        </template>
        <template v-if="column.key === 'address'">
          <a-input
            :bordered="false"
            v-model:value="record.address"
            :class="{
              'address-input--alert': highlightedAddressPaths.has(record.path),
            }"
            @animationend="clearAddressHighlight(record.path)"
          />
        </template>
        <template v-if="column.key === 'action'">
          <span class="flash-row-actions">
            <a
              :class="{ 'is-disabled': busy }"
              @click="!busy && flashFirmwareBtn(record)"
            >
              {{ $t("flash.flashRow") }}
            </a>
            <span class="flash-row-actions__sep" aria-hidden="true">|</span>
            <a
              :class="{ 'is-disabled': busy }"
              @click="!busy && removeFirmwareBtn(record)"
            >
              {{ $t("flash.remove") }}
            </a>
          </span>
        </template>
      </template>
    </a-table>
    <section class="flash-footer">
      <a-button block :disabled="busy" :loading="exporting" @click="exportAll">
        {{ $t("flash.export") }}
      </a-button>
      <a-button block :disabled="busy" @click="handle(merge)">
        {{ $t("flash.merge") }}
      </a-button>
      <a-button
        block
        type="primary"
        :disabled="busy"
        :loading="flashing"
        @click="handle(flash)"
      >
        {{ $t("flash.flash") }}
      </a-button>
    </section>

    <a-modal
      v-model:open="mergeModalOpen"
      :title="$t('flash.mergeNameTitle')"
      :ok-text="$t('flash.mergeNameOk')"
      :cancel-text="$t('flash.mergeNameCancel')"
      :confirm-loading="merging"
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
import { computed, onMounted, ref, watch } from "vue";
import FlashOptionsBar from "@/components/FlashOptionsBar.vue";
import Upload from "@/components/Upload.vue";
import { Firmware } from "@/model/model";
import i18n from "@/locales/i18n";
import {
  getCurrentDir,
  getFileInfo,
  openDirectoryInExplorer,
  openFileInExplorer,
} from "@/utils/common";
import { mergeBin, reportEspflashError } from "@/utils/espflash";
import { runEsptoolWriteFlash } from "@/utils/esptoolWrite";
import { useFlashOptions } from "@/composables/useFlashOptions";
import { message } from "ant-design-vue";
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
import { CONFIG_FILENAMES } from "@/utils/path";

const uploadFilters = [
  { name: "Firmware / Config", extensions: ["bin", "json"] },
  { name: "All", extensions: ["*"] },
];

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
const flashCheckOption = ref({ indeterminate: false, selectAll: false });
const currentDir = ref("");
const exporting = ref(false);
const flashing = ref(false);
const mergeModalOpen = ref(false);
const mergeFileName = ref("");
const merging = ref(false);
const highlightedAddressPaths = ref(new Set<string>());
const busy = computed(
  () =>
    flashing.value ||
    exporting.value ||
    merging.value ||
    espflashStore.busy
);

function highlightEmptyAddresses(items: Firmware[]) {
  const paths = items
    .filter((x) => x.address === "")
    .map((x) => x.path);
  if (paths.length === 0) {
    return;
  }
  // 先清空再赋值，确保重复触发时能重新播动画
  highlightedAddressPaths.value = new Set();
  requestAnimationFrame(() => {
    highlightedAddressPaths.value = new Set(paths);
  });
}

function clearAddressHighlight(path: string) {
  if (!highlightedAddressPaths.value.has(path)) {
    return;
  }
  const next = new Set(highlightedAddressPaths.value);
  next.delete(path);
  highlightedAddressPaths.value = next;
}

async function revealFirmwarePath(path: string) {
  try {
    await getFileInfo(path);
  } catch {
    message.warning(i18n.global.t("flash.dialog.pathNotFound"));
    return;
  }
  await openFileInExplorer(path);
}

const columns = ref([
  {
    title: i18n.global.t("flash.select"),
    dataIndex: "check",
    key: "check",
    width: 35,
  },
  {
    title: i18n.global.t("flash.path"),
    dataIndex: "path",
    key: "path",
    ellipsis: true,
    customCell: (record: Firmware) => ({
      style: { userSelect: "none" },
      onDblclick: () => revealFirmwarePath(record.path),
    }),
  },
  {
    title: i18n.global.t("flash.address"),
    dataIndex: "address",
    key: "address",
    width: 110,
  },
  {
    title: i18n.global.t("flash.size"),
    dataIndex: "size",
    key: "size",
    width: 80,
  },
  {
    title: i18n.global.t("flash.action"),
    key: "action",
    width: 150,
  },
]);

if (firmwareList.value.length > 0) {
  flashCheckOption.value.selectAll = true;
}

watch(
  () => firmwareList.value.map((i) => i.check),
  (checks) => {
    const checkedCount = checks.filter(Boolean).length;
    const total = checks.length;

    if (total === 0) {
      flashCheckOption.value.selectAll = false;
      flashCheckOption.value.indeterminate = false;
      return;
    }

    if (checkedCount === total) {
      flashCheckOption.value.selectAll = true;
      flashCheckOption.value.indeterminate = false;
    } else if (checkedCount === 0) {
      flashCheckOption.value.selectAll = false;
      flashCheckOption.value.indeterminate = false;
    } else {
      flashCheckOption.value.selectAll = false;
      flashCheckOption.value.indeterminate = true;
    }
  },
  { immediate: true }
);

function getPort(): string | null {
  const port = usePortStore().selectedPort;
  if (!port) {
    message.warning(i18n.global.t("flash.noPort"));
    return null;
  }
  return port;
}

const flash = async () => {
  if (busy.value) {
    return;
  }
  const port = getPort();
  if (!port) {
    return;
  }

  const items = firmwareList.value
    .filter((x) => x.check)
    .map((x) => ({ offset: x.address, path: x.path }));

  flashing.value = true;
  try {
    await runEsptoolWriteFlash(port, selectedBaud.value, items, {
      flashMode: selectedMode.value,
      eraseAll: eraseChecked.value,
    });
  } catch (e) {
    reportEspflashError(e, "flash.flashFailed");
  } finally {
    flashing.value = false;
  }
};

async function runEraseFlash() {
  if (busy.value) return;
  flashing.value = true;
  try {
    await eraseFlash();
  } finally {
    flashing.value = false;
  }
}

async function runReadFlash() {
  if (busy.value) return;
  flashing.value = true;
  try {
    await readFlash();
  } finally {
    flashing.value = false;
  }
}

const merge = async () => {
  mergeFileName.value = `merge-bin-${formatCompactTimestamp()}.bin`;
  mergeModalOpen.value = true;
};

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
  if (flashing.value || exporting.value || merging.value) {
    return Promise.reject();
  }
  const name = normalizeMergeFileName(mergeFileName.value);
  if (!name) {
    message.warning(i18n.global.t("flash.dialog.inputMergeName"));
    return Promise.reject();
  }

  merging.value = true;
  try {
    const { joinTempWorkDir } = await import("@/utils/tempWorkDir");
    const filename = await joinTempWorkDir("firmware", name);

    await mergeBin(
      filename,
      firmwareList.value
        .filter((x) => x.check)
        .map((x) => ({ offset: x.address, path: x.path }))
    );
    await openFileInExplorer(filename);
    mergeModalOpen.value = false;
  } catch (e) {
    reportEspflashError(e, "flash.mergeFailed");
    return Promise.reject();
  } finally {
    merging.value = false;
  }
};

function assertReadySelection(): Firmware[] | null {
  if (firmwareList.value.length === 0) {
    message.warning(i18n.global.t("flash.dialog.addFirmware"));
    return null;
  }

  const selected = firmwareList.value.filter((x) => x.check);
  if (selected.length === 0) {
    message.warning(i18n.global.t("flash.dialog.selectOneFirmware"));
    return null;
  }

  const missingAddress = selected.filter((x) => x.address === "");
  if (missingAddress.length > 0) {
    message.warning(i18n.global.t("flash.dialog.inputAddress"));
    highlightEmptyAddresses(missingAddress);
    return null;
  }

  if (selected.some((x) => x.path === "")) {
    message.warning(i18n.global.t("flash.dialog.inputPath"));
    return null;
  }

  return selected;
}

const handle = (action: () => void | Promise<void>) => {
  if (!assertReadySelection()) {
    return;
  }
  void Promise.resolve(action()).catch(() => {
    /* errors surfaced by action */
  });
};

/** 导出勾选的固件到所选文件夹：文件名_{地址}.扩展名 */
const exportAll = async () => {
  const selected = assertReadySelection();
  if (!selected) {
    return;
  }

  exporting.value = true;
  try {
    const dir = await exportFirmwareFilesToDir(selected);
    if (!dir) {
      return;
    }
    message.success(
      i18n.global.t("flash.exportSuccess", {
        n: selected.length,
        path: dir,
      })
    );
    await openDirectoryInExplorer(dir);
  } catch {
    message.error(i18n.global.t("flash.exportFailed"));
  } finally {
    exporting.value = false;
  }
};

const removeFirmwareBtn = (item: Firmware) => {
  firmwareList.value = firmwareList.value.filter(
    (x: Firmware) => x.path != item.path
  );

  const checkedCount = firmwareList.value.filter((x) => x.check).length;
  const total = firmwareList.value.length;

  if (checkedCount === 0 || total === 0) {
    flashCheckOption.value.indeterminate = false;
    flashCheckOption.value.selectAll = false;
  } else if (checkedCount === total) {
    flashCheckOption.value.selectAll = true;
    flashCheckOption.value.indeterminate = false;
  }
};

const flashFirmwareBtn = async (item: Firmware) => {
  if (busy.value) {
    return;
  }
  if (item.address === "") {
    message.warning(i18n.global.t("flash.dialog.inputAddress"));
    highlightEmptyAddresses([item]);
    return;
  }
  const port = getPort();
  if (!port) {
    return;
  }

  flashing.value = true;
  try {
    await runEsptoolWriteFlash(
      port,
      selectedBaud.value,
      [{ offset: item.address, path: item.path }],
      {
        flashMode: selectedMode.value,
        eraseAll: eraseChecked.value,
      }
    );
  } catch (e) {
    reportEspflashError(e, "flash.flashFailed");
  } finally {
    flashing.value = false;
  }
};

async function ensureCurrentDir() {
  if (!currentDir.value) {
    currentDir.value = await getCurrentDir();
  }
  return currentDir.value;
}

onMounted(async () => {
  await ensureCurrentDir();
});

const uploadHandle = async (paths: string | string[]) => {
  const pathList = Array.isArray(paths) ? paths : [paths];
  if (pathList.length === 0) {
    return;
  }
  const filename = pathList[0].replace(/^.*[\\/]/, "").toLowerCase();

  if (
    pathList.length === 1 &&
    (filename === CONFIG_FILENAMES.idf ||
      filename === CONFIG_FILENAMES.platformio)
  ) {
    try {
      const ok = await applyFlashConfig(pathList[0]);
      if (ok) {
        historyStore.addPath(pathList[0]);
        flashCheckOption.value.selectAll = true;
      }
    } catch {
      message.error(i18n.global.t("firmware.importFailed"));
    }
    return;
  }

  await Promise.all(
    pathList.map(async (item) => {
      try {
        const fileInfo = await getFileInfo(item);
        if (!fileInfo.isFile) {
          return;
        }

        const address = item.match(/0x[\da-f]+/gi);
        firmwareList.value.push({
          size: formatBytes(fileInfo.len),
          check: true,
          path: item,
          address: address?.[0] ?? "",
        });
      } catch {
        /* skip unreadable path */
      }
    })
  );
};

const flashCheckAllChange = () => {
  if (firmwareList.value.length === 0) {
    flashCheckOption.value.selectAll = false;
    return;
  }

  const allChecked =
    firmwareList.value.filter((x) => x.check).length ===
    firmwareList.value.length;

  firmwareList.value.forEach((item) => {
    item.check = !allChecked;
  });
  flashCheckOption.value.selectAll = !allChecked;
  flashCheckOption.value.indeterminate = false;
};
</script>
<style scoped>
.flash-page {
  padding: 12px 16px;
}

.flash-toolbar {
  margin-bottom: 12px;
  padding: 12px 14px;
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
}

.flash-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.flash-row-actions a.is-disabled {
  opacity: 0.4;
  pointer-events: none;
  cursor: not-allowed;
}

.flash-row-actions__sep {
  color: rgba(255, 255, 255, 0.25);
  user-select: none;
}

.flash-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding: 10px 12px;
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 6px;
}

.flash-footer :deep(.ant-btn) {
  flex: 1;
  height: 36px;
  text-align: center;
}

.merge-name-hint {
  margin: 0 0 10px;
  color: rgba(255, 255, 255, 0.55);
  font-size: 13px;
}

.address-input--alert {
  animation: address-alert-blink 0.55s ease-in-out 3;
}

@keyframes address-alert-blink {
  0%,
  100% {
    background-color: rgba(255, 77, 79, 0);
  }
  50% {
    background-color: rgba(255, 77, 79, 0.45);
  }
}
</style>
