import { eraseRegion, readFlash, writeFlash } from "@/utils/espflash";
import { computed, ref, shallowRef } from "vue";
import { open } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { nowMs } from "@/utils/datetime";
import { openFileInExplorer } from "@/utils/common";
import {
  findOtaAppPartitions,
  findOtadataPartition,
  otaSlotOf,
  parseOtadata,
  buildSwitchedOtadata,
  type OtadataInfo,
} from "@/utils/otadata";
import {
  formatHexDisplay,
  formatHexForEsptool,
  type FlashPartition,
} from "@/utils/partitionBin";
import { readPartitionTableFromDevice } from "@/utils/partitionDeviceRead";
import { resolvePartitionTableOffset } from "@/utils/partitionTable";
import { joinTempWorkDir } from "@/utils/tempWorkDir";
import { usePartitionSource } from "@/composables/usePartitionSource";
import { partitionImage } from "@/utils/partitionImage";
import { usePartitionTableStore } from "@/stores/partitionTable";
import { storeToRefs } from "pinia";

function partitionKey(p: FlashPartition): string {
  return `${p.name}@${p.offset}`;
}

export function useOtaTool() {
  const loading = ref(false);
  const baudRate = ref("460800");
  const { tableOffset } = storeToRefs(usePartitionTableStore());
  const otadataPart = ref<FlashPartition | null>(null);
  const otaApps = ref<FlashPartition[]>([]);
  /** TypedArray 必须用 shallowRef，否则 Vue 深代理会卡死/白屏 */
  const otadataRaw = shallowRef<Uint8Array | null>(null);
  const otadataInfo = ref<OtadataInfo | null>(null);
  const selectedKey = ref("");

  function reset() {
    otadataPart.value = null;
    otaApps.value = [];
    otadataRaw.value = null;
    otadataInfo.value = null;
    selectedKey.value = "";
  }
  const capture = usePartitionSource(reset);

  const selectedPartition = computed(() => {
    const key = selectedKey.value;
    if (!key) {
      return null;
    }
    return otaApps.value.find((p) => partitionKey(p) === key) ?? null;
  });

  async function tempPath(name: string): Promise<string> {
    return joinTempWorkDir("ota", name);
  }

  async function refreshOtadata(
    source: ReturnType<typeof capture>,
    otadata: FlashPartition,
    apps: FlashPartition[]
  ): Promise<void> {
    try {
      const path = await tempPath(`otadata-${nowMs()}.bin`);
      source.check();
      // 前一次操作已关闭串口，使用默认复位重新进入下载模式。
      await readFlash(
        source.port,
        baudRate.value,
        formatHexForEsptool(otadata.offset),
        formatHexForEsptool(otadata.size),
        path
      );
      const raw = await readFile(path);
      source.check();
      if (raw.length !== otadata.size || raw.length < 0x2000) throw new Error("NO_OTADATA");
      otadataRaw.value = raw;
      otadataInfo.value = parseOtadata(raw, apps.length);
    } catch (error) {
      reset();
      throw error;
    }
  }

  async function loadFromDevice(): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const source = capture();
    const previousKey = selectedKey.value;
    reset();
    loading.value = true;
    try {
      const parsed = await readPartitionTableFromDevice(
        source.port,
        baudRate.value,
        resolvePartitionTableOffset(tableOffset.value),
        { after: "no-reset" }
      );
      source.check();
      if (parsed.length === 0) {
        throw new Error("EMPTY_PARTITION");
      }

      const otadata = findOtadataPartition(parsed);
      if (!otadata || otadata.size < 0x2000) throw new Error("NO_OTADATA");

      const apps = findOtaAppPartitions(parsed);
      if (apps.length === 0) throw new Error("NO_OTA_APP");

      await refreshOtadata(source, otadata, apps);
      source.check();
      otadataPart.value = otadata;
      otaApps.value = apps;
      const active = otadataInfo.value?.activeSlot;
      const preferred = apps.find(p => partitionKey(p) === previousKey)
        ?? apps.find(p => otaSlotOf(p) === active) ?? apps[0];
      selectedKey.value = partitionKey(preferred);
    } finally {
      loading.value = false;
    }
  }

  async function eraseOtadata(expected: FlashPartition): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const source = capture();
    const otadata = otadataPart.value;
    if (!otadata || otadata !== expected) throw new Error("STALE_PARTITION");
    loading.value = true;
    try {
      await eraseRegion(
        source.port,
        baudRate.value,
        formatHexForEsptool(otadata.offset),
        formatHexForEsptool(otadata.size),
        { after: "no-reset" }
      );
      await refreshOtadata(source, otadata, otaApps.value);
    } finally {
      loading.value = false;
    }
  }

  async function switchToSelected(target: FlashPartition): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const source = capture();
    const otadata = otadataPart.value;
    const raw = otadataRaw.value;
    if (!otadata) {
      throw new Error("NO_OTADATA");
    }
    if (target !== selectedPartition.value) throw new Error("STALE_PARTITION");
    if (!raw) {
      throw new Error("NO_OTADATA_RAW");
    }

    loading.value = true;
    try {
      const next = buildSwitchedOtadata(raw, target, otaApps.value);
      const path = await tempPath(`otadata-switch-${nowMs()}.bin`);
      await writeFile(path, next);
      source.check();
      if (target !== selectedPartition.value) throw new Error("STALE_PARTITION");
      await writeFlash(
        source.port,
        baudRate.value,
        [{ offset: formatHexForEsptool(otadata.offset), path, partitionSize: otadata.size }],
        { after: "no-reset" }
      );
      await refreshOtadata(source, otadata, otaApps.value);
    } finally {
      loading.value = false;
    }
  }

  async function readOtaPartition(): Promise<string> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const { port, check } = capture();
    const target = selectedPartition.value;
    if (!target) {
      throw new Error("NO_TARGET");
    }
    loading.value = true;
    try {
      const path = await tempPath(
        `ota_${otaSlotOf(target)}-${nowMs()}.bin`
      );
      check();
      await readFlash(
        port,
        baudRate.value,
        formatHexForEsptool(target.offset),
        formatHexForEsptool(target.size),
        path
      );
      check();
      await openFileInExplorer(path);
      return path;
    } finally {
      loading.value = false;
    }
  }

  async function writeOtaPartition(inputPath: string, target: FlashPartition): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const { port, check } = capture();
    if (target !== selectedPartition.value) throw new Error("STALE_PARTITION");
    loading.value = true;
    try {
      const item = await partitionImage(target, inputPath);
      check();
      if (target !== selectedPartition.value) throw new Error("STALE_PARTITION");
      await writeFlash(port, baudRate.value, [item]);
    } finally {
      loading.value = false;
    }
  }

  async function pickFirmwareFile(): Promise<string | null> {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Binary", extensions: ["bin"] }],
    });
    if (!selected || Array.isArray(selected)) {
      return null;
    }
    return selected;
  }

  async function eraseOtaPartition(target: FlashPartition): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const { port } = capture();
    if (target !== selectedPartition.value) throw new Error("STALE_PARTITION");
    loading.value = true;
    try {
      await eraseRegion(
        port,
        baudRate.value,
        formatHexForEsptool(target.offset),
        formatHexForEsptool(target.size)
      );
    } finally {
      loading.value = false;
    }
  }

  function formatPartitionLabel(p: FlashPartition): string {
    return `ota_${otaSlotOf(p)} (${p.name}) @ ${formatHexDisplay(p.offset)}, ${formatHexDisplay(p.size)}`;
  }

  return {
    loading,
    baudRate,
    tableOffset,
    otadataPart,
    otaApps,
    otadataInfo,
    selectedKey,
    selectedPartition,
    partitionKey,
    formatPartitionLabel,
    loadFromDevice,
    eraseOtadata,
    switchToSelected,
    readOtaPartition,
    writeOtaPartition,
    pickFirmwareFile,
    eraseOtaPartition,
  };
}
