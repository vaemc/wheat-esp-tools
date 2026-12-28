import { eraseRegion, readFlash, writeFlash } from "@/utils/espflash";
import { ref, type Ref } from "vue";
import { open } from "@tauri-apps/plugin-dialog";
import { openFileInExplorer } from "@/utils/common";
import { partitionImage } from "@/utils/partitionImage";
import { nowMs } from "@/utils/datetime";
import {
  formatHexDisplay,
  formatHexForEsptool,
  type FlashPartition,
} from "@/utils/partitionBin";
import { joinTempWorkDir } from "@/utils/tempWorkDir";
import { usePortStore } from "@/stores/port";

function safeFileStem(name: string): string {
  const stem = name.trim().replace(/[^\w.-]+/g, "_") || "part";
  return stem.slice(0, 48);
}

/** 设备分区：按条读取 / 擦除 / 写入 */
export function usePartitionOps(partitions: Ref<FlashPartition[]>) {
  const busy = ref(false);
  const busyKey = ref("");

  function requirePort(partition: FlashPartition) {
    const port = usePortStore().selectedPort;
    if (!port) throw new Error("NO_PORT");
    if (!partitions.value.includes(partition)) throw new Error("STALE_PARTITION");
    return port;
  }

  function partitionKey(p: FlashPartition): string {
    return `${p.name}@${p.offset}`;
  }

  function formatPartitionLabel(p: FlashPartition): string {
    return `${p.name} @ ${formatHexDisplay(p.offset)}, ${formatHexDisplay(p.size)}`;
  }

  async function readPartition(
    portBaud: string,
    partition: FlashPartition
  ): Promise<string> {
    if (busy.value) {
      throw new Error("BUSY");
    }
    const port = requirePort(partition);
    const key = partitionKey(partition);
    busy.value = true;
    busyKey.value = key;
    try {
      const path = await joinTempWorkDir(
        "partition",
        `${safeFileStem(partition.name)}-${nowMs()}.bin`
      );
      requirePort(partition);
      await readFlash(
        port,
        portBaud,
        formatHexForEsptool(partition.offset),
        formatHexForEsptool(partition.size),
        path
      );
      requirePort(partition);
      await openFileInExplorer(path);
      return path;
    } finally {
      busy.value = false;
      busyKey.value = "";
    }
  }

  async function erasePartition(
    portBaud: string,
    partition: FlashPartition
  ): Promise<void> {
    if (busy.value) {
      throw new Error("BUSY");
    }
    const port = requirePort(partition);
    const key = partitionKey(partition);
    busy.value = true;
    busyKey.value = key;
    try {
      await eraseRegion(
        port,
        portBaud,
        formatHexForEsptool(partition.offset),
        formatHexForEsptool(partition.size)
      );
    } finally {
      busy.value = false;
      busyKey.value = "";
    }
  }

  async function pickBinaryFile(): Promise<string | null> {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Binary", extensions: ["bin"] }],
    });
    if (!selected || Array.isArray(selected)) {
      return null;
    }
    return selected;
  }

  async function writePartition(
    portBaud: string,
    partition: FlashPartition,
    inputPath: string
  ): Promise<void> {
    if (busy.value) {
      throw new Error("BUSY");
    }
    const port = requirePort(partition);
    const key = partitionKey(partition);
    busy.value = true;
    busyKey.value = key;
    try {
      const item = await partitionImage(partition, inputPath);
      requirePort(partition);
      await writeFlash(port, portBaud, [item]);
    } finally {
      busy.value = false;
      busyKey.value = "";
    }
  }

  return {
    busy,
    busyKey,
    partitionKey,
    formatPartitionLabel,
    readPartition,
    erasePartition,
    writePartition,
    pickBinaryFile,
  };
}
