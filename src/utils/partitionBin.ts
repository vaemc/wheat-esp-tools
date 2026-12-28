/** ESP-IDF 分区表二进制解析（单条 32 字节） */

const PARTITION_ENTRY_SIZE = 32;
const PARTITION_MAGIC = 0x50aa;
const DATA_TYPE = 0x01;
const NVS_SUBTYPE = 0x02;
const COREDUMP_SUBTYPE = 0x03;

export interface FlashPartition {
  name: string;
  type: number;
  subtype: number;
  offset: number;
  size: number;
  flags?: string;
}

function readU32LE(data: Uint8Array, offset: number): number {
  return (
    data[offset] |
    (data[offset + 1] << 8) |
    (data[offset + 2] << 16) |
    (data[offset + 3] << 24)
  ) >>> 0;
}

/** 解析从 Flash 读取的分区表二进制 */
export function parsePartitionTableBinary(buffer: Uint8Array): FlashPartition[] {
  const partitions: FlashPartition[] = [];

  for (let i = 0; i + PARTITION_ENTRY_SIZE <= buffer.length; i += PARTITION_ENTRY_SIZE) {
    const magic = buffer[i] | (buffer[i + 1] << 8);
    // The checksum record and erased space both terminate the entry list.
    if (magic === 0xffff || magic === 0xebeb) break;
    if (magic !== PARTITION_MAGIC) throw new Error("INVALID_PARTITION_TABLE");

    const type = buffer[i + 2];
    const subtype = buffer[i + 3];
    const offset = readU32LE(buffer, i + 4);
    const size = readU32LE(buffer, i + 8);
    const nameBytes = buffer.slice(i + 12, i + 28);
    const nameEnd = nameBytes.indexOf(0);
    const name = new TextDecoder()
      .decode(nameEnd >= 0 ? nameBytes.slice(0, nameEnd) : nameBytes)
      .trim();

    const end = offset + size;
    if (!size || end > 0x100000000 ||
        partitions.some(p => offset < p.offset + p.size && p.offset < end)) {
      throw new Error("INVALID_PARTITION_TABLE");
    }

    const bits = readU32LE(buffer, i + 28);
    const flags = ["encrypted", "readonly"].filter((_, bit) => bits & (1 << bit)).join(":");
    partitions.push({ name, type, subtype, offset, size, flags });
  }

  return partitions;
}

/** Labels are user-defined. Only use them to disambiguate matching data partitions. */
export function findDataPartition(
  partitions: FlashPartition[],
  subtype: number,
  names: string[]
): FlashPartition | null {
  const matches = partitions.filter(p => p.type === DATA_TYPE && p.subtype === subtype);
  return matches.find(p => names.includes(p.name.toLowerCase())) ?? matches[0] ?? null;
}

export function findNvsPartition(
  partitions: FlashPartition[]
): FlashPartition | null {
  return findDataPartition(partitions, NVS_SUBTYPE, ["nvs"]);
}

export function findCoredumpPartition(
  partitions: FlashPartition[]
): FlashPartition | null {
  return findDataPartition(partitions, COREDUMP_SUBTYPE, ["coredump"]);
}

/** 格式化为 esptool 参数（v5+ 要求整数/0x 十六进制，不支持 32K 简写） */
export function formatHexForEsptool(value: number): string {
  return `0x${value.toString(16)}`;
}

/** 解析 0x / K / M 等为字节数 */
export function parseSizeParam(value: string): number {
  const v = value.trim().toLowerCase();
  if (!v) {
    return 0;
  }
  const match = /^(0x[0-9a-f]+|[0-9]+)([km]b?)?$/.exec(v);
  if (!match) return NaN;
  const unit = match[2]?.[0];
  const bytes = Number(match[1]) * (unit === "m" ? 1024 ** 2 : unit === "k" ? 1024 : 1);
  return bytes <= 0xffffffff ? bytes : NaN;
}

/** 界面展示用（可读性更好的 K/M 简写） */
export function formatHexDisplay(value: number): string {
  if (value >= 0x100000 && value % 0x100000 === 0) {
    return `${value / 0x100000}M`;
  }
  if (value >= 0x400 && value % 0x400 === 0) {
    return `${value / 0x400}K`;
  }
  return formatHexForEsptool(value);
}
