import { getFileInfo } from "@/utils/common";
import { formatHexForEsptool, type FlashPartition } from "@/utils/partitionBin";
import type { FlashItem } from "@/utils/espflash";

export async function partitionImage(partition: FlashPartition, path: string): Promise<FlashItem> {
  const file = await getFileInfo(path);
  if (!file.isFile || !file.len) throw new Error("empty_file");
  if (Math.ceil(file.len / 4) * 4 > partition.size) throw new Error("FILE_TOO_LARGE");
  return { offset: formatHexForEsptool(partition.offset), path, partitionSize: partition.size };
}
