import { readFlash, type WriteFlashOptions } from "@/utils/espflash";
import { readFile } from "@tauri-apps/plugin-fs";
import {
  formatHexForEsptool,
  parsePartitionTableBinary,
  type FlashPartition,
} from "@/utils/partitionBin";
import { PARTITION_TABLE_SIZE } from "@/utils/partitionTable";
import { joinTempWorkDir } from "@/utils/tempWorkDir";

/** 从设备 Flash 读取并解析分区表 */
export async function readPartitionTableFromDevice(
  port: string,
  baudRate: string,
  tableOffset: number,
  options: Pick<WriteFlashOptions, "before" | "after"> = {}
): Promise<FlashPartition[]> {
  const ptPath = await joinTempWorkDir(
    "partitions",
    `pt-read-${Date.now()}.bin`
  );
  await readFlash(
    port,
    baudRate,
    formatHexForEsptool(tableOffset),
    formatHexForEsptool(PARTITION_TABLE_SIZE),
    ptPath,
    options
  );
  const buffer = await readFile(ptPath);
  if (buffer.byteLength !== PARTITION_TABLE_SIZE) throw new Error("read_corrupt");
  return parsePartitionTableBinary(buffer);
}
