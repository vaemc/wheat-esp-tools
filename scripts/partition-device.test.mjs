import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { beforeEach, test } from "node:test";
import { createPinia, setActivePinia } from "pinia";

const mocks = new Map([
  ["@tauri-apps/api/core", `
    export async function invoke(cmd, { args }) {
      const key = { espflash_read_flash: "reads", espflash_write_flash: "writes", espflash_erase_region: "erases" }[cmd];
      if (!key) throw new Error("Unexpected invoke: " + cmd);
      globalThis.io[key].push(args);
    }`],
  ["@/stores/espflash", "export const useEspflashStore = () => ({bind(){}, begin(){}, end(){}})"],
  ["@/utils/espflash/events", `
    export const newEspflashJobId = () => "test", formatEspflashErrorDetail = s => s,
      formatEspflashMessage = s => s, getEspflashErrorDetail = s => s;`],
  ["ant-design-vue", "export const message = {}"],
  ["@/locales/i18n", "export default {}"],
  ["@/utils/common", `
    export const openFileInExplorer = async () => {};
    export const getFileInfo = async () => ({ isFile: true, len: globalThis.io.size });`],
  ["@/utils/coredump", `
    export const parseCoredumpImage = () => ({ empty: true });
    export const diagnose = null, elfShaMatches = null, formatAddr2lineCmd = null,
      formatIdfPanicLog = null, formatPc = null, lookupAddr2line = null, lookupSymbol = null,
      parseFirmwareElf = null, processStackPc = null;`],
  ["@/utils/tempWorkDir", "export const joinTempWorkDir = async (_, name) => name"],
  ["@/utils/datetime", "export const nowMs = () => 1"],
  ["@tauri-apps/plugin-dialog", "export const open = async () => null, save = async () => null"],
  ["@tauri-apps/plugin-fs", `
    export const readFile = path => path.startsWith("pt-read-") ? globalThis.io.binaryTable() : globalThis.io.read();
    export const writeFile = async () => {};`],
  ["@/utils/nvs", `
    export const parseNvsPartition = async () => [{namespace:'ui', key:'level', value:'1', value_type:'u8'}];
    export const rebuildNvsPartition = () => globalThis.io.rebuild();`],
]);
const hooks = registerHooks({
  resolve(id, context, next) {
    if (mocks.has(id)) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks.get(id)) };
    if (id === "@/utils/espflash") id += "/index";
    if (id.startsWith("@/")) return next(new URL("../src/" + id.slice(2) + ".ts", import.meta.url).href, context);
    return next(id, context);
  },
});
const { usePortStore } = await import("../src/stores/port.ts");
const { usePartitionTableStore } = await import("../src/stores/partitionTable.ts");
const { usePartitionFromDevice } = await import("../src/views/tools/partition/composables/usePartitionFromDevice.ts");
const { usePartitionOps } = await import("../src/views/tools/partition/composables/usePartitionOps.ts");
const { useOtaTool } = await import("../src/views/tools/ota/composables/useOtaTool.ts");
const { useNvsReader } = await import("../src/views/tools/nvs/composables/useNvsReader.ts");
const { useCoredumpAnalyzer } = await import("../src/views/tools/coredump/composables/useCoredumpAnalyzer.ts");
const { useFlashQuickActions } = await import("../src/views/tools/flash/composables/useFlashQuickActions.ts");
const { buildSwitchedOtadata, parseOtadata, findOtadataPartition } = await import("../src/utils/otadata.ts");
const { buildPartitionTableFromFlash } = await import("../src/utils/partitionDeviceTable.ts");
const { parsePartitionTableBinary, findNvsPartition, findCoredumpPartition } = await import("../src/utils/partitionBin.ts");
hooks.deregister();

beforeEach(() => {
  setActivePinia(createPinia());
  usePortStore().selectedPort = "COM1";
  globalThis.io = {
    size: 4096, reads: [], writes: [], erases: [],
    read: () => new Uint8Array(8192).fill(255),
    table: () => [
      { name: "nvs", type: 1, subtype: 2, offset: 0x9000, size: 0x4000 },
      { name: "otadata", type: 1, subtype: 0, offset: 0xd000, size: 0x2000 },
      { name: "ota_0", type: 0, subtype: 16, offset: 0x10000, size: 0x10000 },
      { name: "ota_1", type: 0, subtype: 17, offset: 0x20000, size: 0x10000 },
      { name: "coredump", type: 1, subtype: 3, offset: 0x30000, size: 0x2000 },
    ],
    binaryTable() {
      const data = Buffer.alloc(4096, 255);
      this.table().forEach(({type, subtype, offset, size, name}, index) => {
        const entry = data.subarray(index * 32, index * 32 + 32);
        entry.fill(0);
        entry.writeUInt16LE(0x50aa);
        entry[2] = type;
        entry[3] = subtype;
        entry.writeUInt32LE(offset, 4);
        entry.writeUInt32LE(size, 8);
        entry.write(name, 12);
      });
      return data;
    },
    rebuild: () => ({ written_size: 0x4000, save_path: "edited.bin" }),
  };
});

test("all device reads enter download mode, including second reads after table, write and erase", async () => {
  const ota = useOtaTool();
  const table = usePartitionFromDevice();
  await useNvsReader().readFromDevice();
  await ota.loadFromDevice();
  await ota.switchToSelected(ota.selectedPartition.value);
  await ota.eraseOtadata(ota.otadataPart.value);
  await ota.readOtaPartition();
  await useCoredumpAnalyzer().readFromDevice();
  await table.readFromDevice("460800");
  await usePartitionOps(table.partitions).readPartition("460800", table.partitions.value[0]);
  await useFlashQuickActions({ value: "460800" }).readFlash("COM1");
  assert.deepEqual(io.reads.map(({ offset, size }) => [offset, size]), [
    ["0x8000", "0x1000"], ["0x9000", "0x4000"],
    ["0x8000", "0x1000"], ["0xd000", "0x2000"],
    ["0xd000", "0x2000"], ["0xd000", "0x2000"], ["0x10000", "0x10000"],
    ["0x8000", "0x1000"], ["0x30000", "0x2000"],
    ["0x8000", "0x1000"], ["0x9000", "0x4000"], ["0", "ALL"],
  ]);
  for (const read of io.reads) {
    assert.equal(read.port, "COM1");
    assert.equal(read.before, "default-reset");
    if (read.offset !== "0x8000") assert.equal(read.after, "hard-reset");
  }
});

test("a truncated partition table cannot authorize a second read", async () => {
  const partial = io.binaryTable().subarray(0, 64);
  io.binaryTable = () => partial;
  await assert.rejects(useNvsReader().readFromDevice(), /read_corrupt/);
  assert.equal(io.reads.length, 1);
});

test("a port change invalidates the crash report and pending erase confirmation", async () => {
  const crash = useCoredumpAnalyzer();
  await crash.readFromDevice();
  const source = crash.captureDevice();
  assert.ok(crash.report.value);
  usePortStore().selectedPort = "COM2";
  usePortStore().selectedPort = "COM1";
  assert.equal(crash.report.value, null);
  assert.equal(crash.detectedInfo.value, "");
  await assert.rejects(crash.eraseCoredumpPartition(source), /STALE_PARTITION/);
  assert.equal(io.erases.length, 0);
});

test("switching ports during a crash read discards the result", async () => {
  const crash = useCoredumpAnalyzer();
  io.read = () => {
    usePortStore().selectedPort = "COM2";
    return new Uint8Array(8192);
  };
  await assert.rejects(crash.readFromDevice(), /STALE_PARTITION/);
  assert.equal(crash.report.value, null);
  assert.equal(crash.loading.value, false);
});

test("OTA rejects an oversized image, but allows exactly the slot size", async () => {
  const ota = useOtaTool();
  await ota.loadFromDevice();
  const target = ota.selectedPartition.value;
  io.size = target.size + 1;
  await assert.rejects(ota.writeOtaPartition("large.bin", target), /FILE_TOO_LARGE/);
  assert.equal(io.writes.length, 0);
  io.size = target.size;
  await ota.writeOtaPartition("fits.bin", target);
  assert.equal(io.writes[0].items[0].partitionSize, target.size);
});

test("switching ports invalidates partition actions including pending confirmations", async () => {
  const table = usePartitionFromDevice();
  const ops = usePartitionOps(table.partitions);
  await table.readFromDevice("460800");
  const old = table.partitions.value[0];
  usePortStore().selectedPort = "COM2";
  assert.equal(table.result.value, null);
  await assert.rejects(ops.erasePartition("460800", old));
  await assert.rejects(ops.writePartition("460800", old, "a.bin"));
  assert.equal(io.erases.length + io.writes.length, 0);
});

test("returning to the original port cannot revive an in-flight read", async () => {
  const table = usePartitionFromDevice();
  const pending = table.readFromDevice("460800");
  usePortStore().selectedPort = "COM2";
  usePortStore().selectedPort = "COM1";
  await assert.rejects(pending, /STALE_PARTITION/);
  assert.equal(table.partitions.value.length, 0);
});

test("a failed OTA reload cannot mix the old slot records with a new table", async () => {
  const ota = useOtaTool();
  await ota.loadFromDevice();
  io.read = () => { throw Error("unplugged"); };
  await assert.rejects(ota.loadFromDevice(), /unplugged/);
  assert.equal(ota.otadataInfo.value, null);
  assert.equal(ota.selectedPartition.value, null);
});

test("changing the partition offset prevents NVS write-back but preserves edits", async () => {
  const nvs = useNvsReader();
  await nvs.readFromDevice();
  nvs.rows.value[0].value = "2";
  usePartitionTableStore().tableOffset = "0x9000";
  assert.equal(nvs.sourceIsDevice.value, false);
  assert.equal(nvs.rows.value[0].value, "2");
  await assert.rejects(nvs.writeBackToDevice());
  assert.equal(io.writes.length, 0);
});

test("port changes during NVS rebuild cancel the pending write", async () => {
  const nvs = useNvsReader();
  await nvs.readFromDevice();
  nvs.rows.value[0].value = "2";
  io.rebuild = () => {
    usePortStore().selectedPort = "COM2";
    return { written_size: 0x4000, save_path: "edited.bin" };
  };
  await assert.rejects(nvs.writeBackToDevice(), /STALE_PARTITION/);
  assert.equal(io.writes.length, 0);
  assert.equal(nvs.loading.value, false);
});

test("an OTA confirmation is only valid for its original slot and table", async () => {
  const ota = useOtaTool();
  await ota.loadFromDevice();
  const slot = ota.selectedPartition.value;
  const metadata = ota.otadataPart.value;
  ota.selectedKey.value = ota.partitionKey(ota.otaApps.value[1]);
  await assert.rejects(ota.switchToSelected(slot), /STALE_PARTITION/);
  await assert.rejects(ota.eraseOtaPartition(slot), /STALE_PARTITION/);
  await ota.loadFromDevice();
  await assert.rejects(ota.eraseOtadata(metadata), /STALE_PARTITION/);
  assert.equal(io.erases.length + io.writes.length, 0);
});

test("partition labels cannot override type and subtype", () => {
  for (const [lookup, name, subtype] of [
    [findOtadataPartition, "otadata", 0], [findNvsPartition, "nvs", 2],
    [findCoredumpPartition, "coredump", 3],
  ]) {
    const wrong = { type: 0, subtype, name };
    const right = { type: 1, subtype, name: "custom" };
    assert.equal(lookup([wrong]), null);
    assert.equal(lookup([wrong, right]), right);
  }
});

test("binary partition flags survive CSV export and overlapping entries are rejected", () => {
  const bytes = Buffer.alloc(64);
  bytes.writeUInt16LE(0x50aa);
  bytes[2] = 1;
  bytes[3] = 2;
  bytes.writeUInt32LE(0x9000, 4);
  bytes.writeUInt32LE(0x4000, 8);
  bytes.write("nvs", 12);
  bytes[28] = 3;
  bytes.writeUInt16LE(0xebeb, 32);
  const table = buildPartitionTableFromFlash(parsePartitionTableBinary(bytes));
  assert.match(table.csv, /encrypted:readonly/);
  bytes.copy(bytes, 32, 0, 32);
  assert.throws(() => parsePartitionTableBinary(bytes), /INVALID_PARTITION_TABLE/);
});

test("OTA switching updates the opposite copy and rejects sequence wraparound", () => {
  const apps = io.table().filter(p => p.type === 0);
  const raw = Buffer.alloc(8192, 255);
  const first = buildSwitchedOtadata(raw, apps[0], apps);
  const next = buildSwitchedOtadata(first, apps[1], apps);
  assert.equal(parseOtadata(next, 2).activeSlot, 1);
  assert.deepEqual(next.slice(0, 4096), first.slice(0, 4096));
  raw.writeUInt32LE(0xfffffffe, 0);
  raw.writeUInt32LE(0x99f8b879, 28);
  assert.throws(() => buildSwitchedOtadata(raw, apps[0], apps), /OTA_SEQUENCE_EXHAUSTED/);
});
