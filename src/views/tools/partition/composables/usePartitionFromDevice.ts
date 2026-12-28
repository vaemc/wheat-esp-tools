import { ref } from "vue";
import { buildPartitionTableFromFlash } from "@/utils/partitionDeviceTable";
import { readPartitionTableFromDevice } from "@/utils/partitionDeviceRead";
import { resolvePartitionTableOffset, type PartitionTableResult } from "@/utils/partitionTable";
import type { FlashPartition } from "@/utils/partitionBin";
import { usePartitionSource } from "@/composables/usePartitionSource";
import { usePartitionTableStore } from "@/stores/partitionTable";

/** 从设备 Flash 读取分区表二进制并展示 */
export function usePartitionFromDevice() {
  const loading = ref(false);
  const partitions = ref<FlashPartition[]>([]);
  const result = ref<PartitionTableResult | null>(null);
  const partTableStore = usePartitionTableStore();
  function clear() {
    partitions.value = [];
    result.value = null;
  }
  const capture = usePartitionSource(clear);

  async function readFromDevice(baudRate: string): Promise<void> {
    if (loading.value) throw new Error("BUSY");
    clear();
    const { port, check } = capture();
    const tableOffset = resolvePartitionTableOffset(partTableStore.tableOffset);

    loading.value = true;
    try {
      const parsed = await readPartitionTableFromDevice(
        port,
        baudRate,
        tableOffset
      );
      check();
      if (parsed.length === 0) {
        throw new Error("EMPTY_PARTITION");
      }

      // 按偏移排序，保证表格行序与图、读写操作 index 一致
      const sorted = [...parsed].sort((a, b) => a.offset - b.offset);
      partitions.value = sorted;
      result.value = buildPartitionTableFromFlash(sorted);
    } finally {
      loading.value = false;
    }
  }

  return { loading, partitions, result, readFromDevice };
}
