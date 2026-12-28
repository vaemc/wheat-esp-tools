import type { Firmware } from "../../../model/model";

/** Only the file name can provide an address, never its parent directory. */
export function addressFromFile(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const matches = name.match(/0x[\da-f]+(?![a-z\d])/gi);
  return matches?.length === 1 ? matches[0] : "";
}

function parseAddress(raw: string): number {
  const match = /^(?:0x[\da-f]+|(\d+)([km]b?)?)$/i.exec(raw.trim());
  if (!match) return NaN;
  const unit = match[2]?.toLowerCase()[0];
  const value = Number(match[1] ?? match[0]) * (unit === "m" ? 1048576 : unit === "k" ? 1024 : 1);
  return value <= 0xffffffff ? value : NaN;
}

export function validAddress(raw: string): boolean {
  return Number.isFinite(parseAddress(raw));
}

const colors = ["#a98aff", "#f2b653", "#548eff", "#f5899b", "#61c8ef", "#8ad795"];

export function segmentColor(index: number) {
  return colors[index % colors.length];
}

function capacityBytes(label: string) {
  const match = /^(\d+)\s*(MB|KB|B)$/i.exec(label.trim());
  if (!match) return 0;
  const unit = match[2].toUpperCase();
  return Number(match[1]) * (unit === "MB" ? 1048576 : unit === "KB" ? 1024 : 1);
}

export interface FlashSegment {
  index: number;
  start: number;
  end: number;
  bytes: number;
  path: string;
}

export function flashLayout(files: Firmware[], flashSize: string) {
  const capacity = capacityBytes(flashSize);
  const segments: FlashSegment[] = [];
  let total = 0;
  for (const [index, file] of files.entries()) {
    if (!file.check) continue;
    const start = parseAddress(file.address);
    if (!Number.isFinite(start)) return { error: "workspace.invalid" } as const;
    const bytes = file.bytes;
    if (!bytes || bytes < 0 || !Number.isSafeInteger(bytes)) {
      return { error: "workspace.missingSize" } as const;
    }
    // The writer rounds each segment up to a multiple of four bytes.
    const end = start + Math.ceil(bytes / 4) * 4;
    if (end > (capacity || 2 ** 32)) return { error: "espflash.err.offsetOob" } as const;
    segments.push({ index, start, end, bytes, path: file.path });
    total += bytes;
  }
  if (!segments.length) return { error: "flash.dialog.selectOneFirmware" } as const;
  segments.sort((a, b) => a.start - b.start);
  if (segments.some((segment, i) => i > 0 && segment.start < segments[i - 1].end)) {
    return { error: "espflash.err.segmentOverlap" } as const;
  }
  const limit = capacity || segments[segments.length - 1].end;
  return { error: null, capacity, segments, total, limit } as const;
}
