import { readFlash, eraseRegion } from "@/utils/espflash";
import { computed, nextTick, ref, watch } from "vue";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";
import { nowMs } from "@/utils/datetime";
import {
  findCoredumpPartition,
  formatHexDisplay,
  formatHexForEsptool,
  type FlashPartition,
} from "@/utils/partitionBin";
import { readPartitionTableFromDevice } from "@/utils/partitionDeviceRead";
import { resolvePartitionTableOffset } from "@/utils/partitionTable";
import { joinTempWorkDir } from "@/utils/tempWorkDir";
import { usePartitionSource } from "@/composables/usePartitionSource";
import { usePartitionTableStore } from "@/stores/partitionTable";
import { useElfHistoryStore } from "@/stores/elfHistory";
import { storeToRefs } from "pinia";
import {
  diagnose,
  elfShaMatches,
  formatAddr2lineCmd,
  formatIdfPanicLog,
  formatPc,
  lookupAddr2line,
  lookupSymbol,
  parseCoredumpImage,
  parseFirmwareElf,
  processStackPc,
  type Addr2LineFrame,
  type CoredumpReport,
  type Diagnosis,
  type ElfParsePhase,
  type SymbolHit,
} from "@/utils/coredump";

export function useCoredumpAnalyzer() {
  const loading = ref(false);
  const elfLoading = ref(false);
  const elfPhase = ref<ElfParsePhase | "idle" | "reading">("idle");
  const elfProgress = ref(0);
  const { tableOffset } = storeToRefs(usePartitionTableStore());
  const elfHistory = useElfHistoryStore();
  const baudRate = ref("460800");
  const detectedInfo = ref("");
  const dumpPath = ref("");
  const elfPath = ref("");
  const report = ref<CoredumpReport | null>(null);
  const symbols = ref<SymbolHit[]>([]);
  const elfSha256 = ref("");
  const lineHits = ref<Record<number, Addr2LineFrame[]>>({});
  const lineLoading = ref(false);
  let lineSeq = 0;
  let localDump = false;

  function clearDeviceDump() {
    if (localDump) return;
    detectedInfo.value = "";
    dumpPath.value = "";
    report.value = null;
  }
  const captureDevice = usePartitionSource(clearDeviceDump);

  const diagnosis = computed<Diagnosis | null>(() => {
    const r = report.value;
    if (!r || r.empty) {
      return null;
    }
    return diagnose({
      panicDetails: r.panicDetails,
      exccause: r.exccause,
      excvaddr: r.excvaddr,
      pc: r.registers?.pc ?? 0,
      backtraceCorrupted: r.backtraceCorrupted,
      crashedTask: r.crashedTask,
      isrContext: r.isrContext,
    });
  });

  const shaMismatch = computed(() => {
    const dumpSha = report.value?.appElfSha256 || "";
    const fileSha = elfSha256.value;
    if (!dumpSha || !fileSha) {
      return false;
    }
    return !elfShaMatches(dumpSha, fileSha);
  });

  const symbolicated = computed(() => {
    const r = report.value;
    if (!r) {
      return [];
    }
    return r.backtrace.map((frame) => ({
      ...frame,
      symbol: lookupSymbol(symbols.value, frame.pc),
      source: lineHits.value[frame.pc >>> 0] ?? [],
    }));
  });

  const crashedPcSymbol = computed(() => {
    const pc = report.value?.registers?.pc;
    if (pc == null) {
      return undefined;
    }
    return lookupSymbol(symbols.value, pc);
  });

  const panicLogText = computed(() => {
    const r = report.value;
    if (!r || r.empty) {
      return "";
    }
    return formatIdfPanicLog(r);
  });

  const addr2lineCmd = computed(() => {
    const pcs = symbolicated.value.map((f) => f.pc);
    if (!pcs.length) {
      return "";
    }
    return formatAddr2lineCmd(elfPath.value, pcs);
  });

  const shaMatched = computed(() => {
    const dumpSha = report.value?.appElfSha256 || "";
    const fileSha = elfSha256.value;
    if (!dumpSha || !fileSha) {
      return false;
    }
    return elfShaMatches(dumpSha, fileSha);
  });

  const hasLineInfo = computed(() =>
    Object.values(lineHits.value).some((frames) =>
      frames.some((f) => !!f.file && f.line != null)
    )
  );

  const crashedPcSource = computed(
    () => lineHits.value[(report.value?.registers?.pc ?? 0) >>> 0] ?? []
  );

  const lookupKey = computed(() => {
    const r = report.value;
    if (!elfPath.value || !r || r.empty) {
      return "";
    }
    const pcs: number[] = [];
    for (const f of r.backtrace) {
      pcs.push(f.pc >>> 0);
    }
    if (r.registers) {
      pcs.push(r.registers.pc >>> 0);
      pcs.push(processStackPc(r.registers.a?.[0] ?? 0));
    }
    for (const t of r.tasks) {
      pcs.push(t.pc >>> 0);
    }
    return `${elfPath.value}\n${pcs.join(",")}`;
  });

  watch(lookupKey, async (key) => {
    const seq = ++lineSeq;
    lineHits.value = {};
    if (!key) {
      lineLoading.value = false;
      return;
    }
    const nl = key.indexOf("\n");
    const path = key.slice(0, nl);
    const addresses = key
      .slice(nl + 1)
      .split(",")
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n) && n > 0);
    lineLoading.value = true;
    try {
      const hits = await lookupAddr2line(path, addresses);
      if (seq !== lineSeq) {
        return;
      }
      const next: Record<number, Addr2LineFrame[]> = {};
      for (const hit of hits) {
        if (hit.frames?.length) {
          next[hit.address >>> 0] = hit.frames;
        }
      }
      lineHits.value = next;
    } catch (e) {
      if (seq !== lineSeq) {
        return;
      }
      console.warn("[coredump] addr2line failed:", e);
      lineHits.value = {};
    } finally {
      if (seq === lineSeq) {
        lineLoading.value = false;
      }
    }
  });

  function applyDump(bytes: Uint8Array, path: string): void {
    const parsed = parseCoredumpImage(bytes);
    report.value = parsed;
    dumpPath.value = path;
    if (!parsed.empty && symbols.value.length) {
      parsed.backtrace = parsed.backtrace.map((f) => ({
        ...f,
        symbol: lookupSymbol(symbols.value, f.pc),
      }));
    }
  }

  async function locateCoredumpPartition(source: ReturnType<typeof captureDevice>): Promise<FlashPartition> {
    source.check();
    const ptOffset = resolvePartitionTableOffset(tableOffset.value);
    const partitions = await readPartitionTableFromDevice(source.port, baudRate.value, ptOffset, {
      after: "no-reset",
    });
    source.check();
    const part = findCoredumpPartition(partitions);
    if (!part) throw new Error("NO_COREDUMP");
    return part;
  }

  async function readFromDevice(): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    const source = captureDevice();
    clearDeviceDump();
    loading.value = true;
    try {
      const part = await locateCoredumpPartition(source);
      const savePath = await joinTempWorkDir("coredump", `dump-${nowMs()}.bin`);
      source.check();
      await readFlash(
        source.port,
        baudRate.value,
        formatHexForEsptool(part.offset),
        formatHexForEsptool(part.size),
        savePath
      );
      const bytes = await readFile(savePath);
      source.check();
      if (bytes.length !== part.size) throw new Error("read_corrupt");
      applyDump(bytes, savePath);
      localDump = false;
      detectedInfo.value = `${part.name} @ ${formatHexDisplay(part.offset)}, ${formatHexDisplay(part.size)}`;
    } finally {
      loading.value = false;
    }
  }

  async function eraseCoredumpPartition(source: ReturnType<typeof captureDevice>): Promise<void> {
    if (loading.value) throw new Error("ESPFLASH_BUSY");
    loading.value = true;
    try {
      const part = await locateCoredumpPartition(source);
      source.check();
      await eraseRegion(
        source.port,
        baudRate.value,
        formatHexForEsptool(part.offset),
        formatHexForEsptool(part.size)
      );
      if (localDump || !source.isCurrent()) return;
      dumpPath.value = "";
      report.value = {
        header: { dataLen: 0, version: 0, chipRev: 0 },
        empty: true,
        panicDetails: "",
        appElfSha256: "",
        coreDumpVersion: 0,
        crashedTcb: 0,
        crashedTask: "",
        isrContext: false,
        exccause: 0,
        excvaddr: 0,
        registers: null,
        backtrace: [],
        backtraceCorrupted: false,
        tasks: [],
        loadSegments: [],
      };
    } finally {
      loading.value = false;
    }
  }

  async function openDumpFile(): Promise<boolean> {
    const selected = await open({
      multiple: false,
      filters: [
        { name: "Core dump", extensions: ["bin", "elf", "core"] },
        { name: "All", extensions: ["*"] },
      ],
    });
    if (!selected || Array.isArray(selected)) {
      return false;
    }
    loading.value = true;
    try {
      const bytes = await readFile(selected);
      applyDump(bytes, selected);
      localDump = true;
      detectedInfo.value = selected;
      return true;
    } finally {
      loading.value = false;
    }
  }

  async function loadFirmwareElf(path?: string): Promise<boolean> {
    let selected = path;
    if (!selected) {
      const picked = await open({
        multiple: false,
        filters: [
          { name: "ELF", extensions: ["elf"] },
          { name: "All", extensions: ["*"] },
        ],
      });
      if (!picked || Array.isArray(picked)) {
        return false;
      }
      selected = picked;
    }
    elfLoading.value = true;
    elfPhase.value = "reading";
    elfProgress.value = 8;
    try {
      await nextTick();
      const bytes = await readFile(selected);
      const buf = new Uint8Array(bytes);
      elfPhase.value = "symbols";
      elfProgress.value = 16;
      await nextTick();
      const parsed = await parseFirmwareElf(buf, (p) => {
        elfPhase.value = p.phase;
        elfProgress.value =
          p.phase === "symbols"
            ? 16 + Math.round(p.percent * 0.64)
            : 80 + Math.round(p.percent * 0.2);
      });
      symbols.value = parsed.symbols;
      elfSha256.value = parsed.sha256;
      elfPath.value = selected;
      elfHistory.addPath(selected);
      elfProgress.value = 100;
      return true;
    } catch (e) {
      if (e instanceof Error && (e.message === "NOT_ELF" || e.message === "ELF_NOT_32")) {
        throw e;
      }
      if (path) {
        elfHistory.removePath(path);
        if (elfPath.value === path) {
          clearElf();
        }
        throw new Error("ELF_MISSING");
      }
      throw e;
    } finally {
      elfLoading.value = false;
      elfPhase.value = "idle";
      elfProgress.value = 0;
    }
  }

  function clearElf(): void {
    symbols.value = [];
    elfSha256.value = "";
    elfPath.value = "";
    lineHits.value = {};
  }

  async function exportReport(text: string): Promise<string | null> {
    const dest = await save({
      defaultPath: `crash-report-${nowMs()}.txt`,
      filters: [{ name: "Text", extensions: ["txt"] }],
    });
    if (!dest) {
      return null;
    }
    await writeFile(dest, new TextEncoder().encode(text));
    return dest;
  }

  return {
    loading,
    elfLoading,
    elfPhase,
    elfProgress,
    baudRate,
    tableOffset,
    detectedInfo,
    dumpPath,
    elfPath,
    report,
    symbols,
    elfSha256,
    diagnosis,
    shaMismatch,
    shaMatched,
    symbolicated,
    crashedPcSymbol,
    crashedPcSource,
    hasLineInfo,
    lineLoading,
    lineHits,
    panicLogText,
    addr2lineCmd,
    formatPc,
    readFromDevice,
    captureDevice,
    eraseCoredumpPartition,
    openDumpFile,
    loadFirmwareElf,
    clearElf,
    exportReport,
  };
}
