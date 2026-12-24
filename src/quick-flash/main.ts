import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

interface PortEntry {
  portName: string;
  friendlyName?: string | null;
  description?: string | null;
  serialNumber?: string | null;
}

interface ProgressPayload {
  jobId: string;
  percent: number;
  messageKey: string;
  params?: Record<string, string>;
}

interface LogPayload {
  jobId: string;
  messageKey: string;
  params?: Record<string, string>;
}

const MSG: Record<string, string> = {
  writeStarting: "准备烧录…",
  openPort: "打开串口 {port}…",
  connectingStub: "连接芯片并加载 stub…",
  connectingRom: "连接芯片（ROM bootloader）…",
  segmentInfo: "段 {addr} ← {path}（{bytes}）",
  chipInfo: "芯片 {chip}，Flash {flash}",
  writeInit: "写入 {addr}（共 {blocks} 块）",
  writeProgress: "写入 {addr}：{current}/{total}",
  writeVerifying: "校验 {addr}…",
  writeSkipped: "跳过 {addr}（校验一致）",
  writeSegmentDone: "完成 {addr}",
  writeDone: "烧录完成",
  writeBaudCapped: "原生 USB 烧录已限制波特率为 {baud}（原 {requested}）",
  writeRetryBaud: "烧录超时，降速重试 {baud}…",
  failed: "失败: {error}",
  cancelled: "已停止",
};

const ERR: Record<string, string> = {
  open_port_failed: "无法打开串口（可能被占用或已拔出）",
  serial_error: "串口通信错误",
  io_error: "串口通信错误",
  serial_timeout: "设备响应超时，请检查连接后重试",
  command_timeout: "设备响应超时，请检查连接后重试",
  connect_failed: "无法连接芯片，请确认设备已进入下载模式（按住 BOOT 键上电/复位）",
  stub_handshake_failed: "无法连接芯片，请确认设备已进入下载模式（按住 BOOT 键上电/复位）",
  chip_detect_failed: "无法识别芯片型号",
  flash_connect_failed: "无法连接 SPI Flash",
  verify_failed: "烧录校验失败，请重试",
  cancelled: "操作已停止",
  read_file_failed: "读取固件文件失败",
  empty_file: "固件文件为空",
  ESPFLASH_BUSY: "串口正被占用",
};

const root = document.getElementById("app") as HTMLElement;
const fileNameEl = document.getElementById("fileName") as HTMLElement;
const emptyPortsEl = document.getElementById("emptyPorts") as HTMLElement;
const portListEl = document.getElementById("portList") as HTMLUListElement;
const barFillEl = document.getElementById("barFill") as HTMLElement;
const statusEl = document.getElementById("status") as HTMLElement;
const logEl = document.getElementById("log") as HTMLElement;

let binPath = "";
let ports: PortEntry[] = [];
let selectedIndex = 0;
let busy = false;
let jobId = "";
let closeTimer: number | null = null;
let queuedBinPath: string | null = null;

function cancelAutoClose() {
  if (closeTimer != null) {
    window.clearTimeout(closeTimer);
    closeTimer = null;
  }
}

function scheduleAutoClose() {
  cancelAutoClose();
  closeTimer = window.setTimeout(() => {
    closeTimer = null;
    void closeWindow();
  }, 3000);
}

function formatMsg(key: string, params: Record<string, string> = {}): string {
  const tpl = MSG[key] || key;
  return tpl.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? "");
}

function formatError(raw: string): string {
  const text = String(raw || "").trim();
  const sep = text.indexOf(":");
  const code = (sep >= 0 ? text.slice(0, sep) : text).trim();
  const detail = sep >= 0 ? text.slice(sep + 1).trim() : "";
  const mapped = ERR[code];
  if (!mapped) {
    return text || "烧录失败";
  }
  return detail ? `${mapped} (${detail})` : mapped;
}

function fileNameOf(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.split("/").pop() || path;
}

function portLabel(port: PortEntry): string {
  return port.friendlyName || port.description || port.serialNumber || "";
}

function setStatus(text: string, kind: "idle" | "ok" | "error" = "idle") {
  statusEl.textContent = text;
  statusEl.classList.toggle("ok", kind === "ok");
  statusEl.classList.toggle("error", kind === "error");
}

function setPercent(value: number) {
  const pct = Math.max(0, Math.min(100, value || 0));
  barFillEl.style.width = `${pct}%`;
}

function appendLog(text: string, kind = "info") {
  if (!text) {
    return;
  }
  const line = document.createElement("div");
  line.className = `qf-log__line${kind === "info" ? "" : ` ${kind}`}`;
  line.textContent = text;
  logEl.appendChild(line);
  while (logEl.childElementCount > 200) {
    logEl.removeChild(logEl.firstElementChild as Node);
  }
  logEl.scrollTop = logEl.scrollHeight;
}

function renderPorts() {
  portListEl.innerHTML = "";
  if (ports.length === 0) {
    emptyPortsEl.hidden = false;
    portListEl.hidden = true;
    return;
  }
  emptyPortsEl.hidden = true;
  portListEl.hidden = false;
  ports.forEach((port, index) => {
    const li = document.createElement("li");
    li.className = [
      index === selectedIndex ? "active" : "",
      busy ? "disabled" : "",
    ]
      .filter(Boolean)
      .join(" ");
    li.innerHTML = `<span class="qf-port"></span><span class="qf-desc"></span>`;
    (li.querySelector(".qf-port") as HTMLElement).textContent = port.portName;
    (li.querySelector(".qf-desc") as HTMLElement).textContent = portLabel(port);
    li.addEventListener("click", () => {
      if (busy) {
        return;
      }
      selectedIndex = index;
      renderPorts();
      void startFlash(port.portName);
    });
    portListEl.appendChild(li);
  });
  const active = portListEl.children[selectedIndex] as HTMLElement | undefined;
  active?.scrollIntoView({ block: "nearest" });
}

async function refreshPorts() {
  try {
    const list = await invoke<PortEntry[]>("get_serial_port_details");
    const prev = ports[selectedIndex]?.portName;
    ports = list;
    if (list.length === 0) {
      selectedIndex = 0;
    } else {
      const keep = prev ? list.findIndex((p) => p.portName === prev) : -1;
      selectedIndex = keep >= 0 ? keep : Math.min(selectedIndex, list.length - 1);
    }
    renderPorts();
  } catch (err) {
    appendLog(`刷新串口失败: ${String(err)}`, "error");
  }
}

async function startFlash(portName: string) {
  if (busy) {
    return;
  }
  if (!binPath) {
    setStatus("没有可烧录的 BIN 文件", "error");
    return;
  }
  cancelAutoClose();
  busy = true;
  setPercent(0);
  setStatus(`正在烧录到 ${portName}…`);
  appendLog(`开始烧录 ${fileNameOf(binPath)} → ${portName} @ 0x0`);
  jobId = `quick-${Date.now().toString(36)}`;
  renderPorts();

  try {
    await invoke("espflash_write_flash", {
      args: {
        port: portName,
        baud: 460800,
        items: [{ offset: "0", path: binPath }],
        flashMode: "dio",
        eraseAll: false,
        verify: true,
        before: "default-reset",
        after: "hard-reset",
        jobId,
      },
    });
    setPercent(100);
    setStatus("烧录完成，3 秒后关闭", "ok");
    appendLog("烧录完成", "ok");
    scheduleAutoClose();
  } catch (err) {
    const raw =
      typeof err === "string"
        ? err
        : err instanceof Error
          ? err.message
          : String(err ?? "烧录失败");
    const message = formatError(raw);
    setStatus(message, raw.includes("cancelled") ? "idle" : "error");
    appendLog(message, raw.includes("cancelled") ? "info" : "error");
  } finally {
    busy = false;
    jobId = "";
    renderPorts();
    root.focus();
    if (queuedBinPath) {
      const next = queuedBinPath;
      queuedBinPath = null;
      applyBinPath(next);
    }
  }
}

async function closeWindow() {
  cancelAutoClose();
  if (busy && jobId) {
    try {
      await invoke("espflash_cancel", { jobId });
    } catch {
      /* ignore */
    }
  }
  await getCurrentWindow().close();
}

function applyBinPath(path: string | null) {
  if (busy) {
    queuedBinPath = path;
    appendLog("正在烧录，完成后载入新文件");
    return;
  }
  cancelAutoClose();
  binPath = path || "";
  fileNameEl.textContent = binPath ? fileNameOf(binPath) : "未指定文件";
  fileNameEl.title = binPath;
  if (binPath) {
    appendLog(`已载入 ${binPath}`);
    setStatus("选择串口后回车或点击即可烧录");
    setPercent(0);
  } else {
    setStatus("没有可烧录的 BIN 文件", "error");
  }
}

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    void closeWindow();
    return;
  }
  if (busy) {
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (ports.length) {
      selectedIndex = (selectedIndex + 1) % ports.length;
      renderPorts();
    }
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    if (ports.length) {
      selectedIndex = (selectedIndex - 1 + ports.length) % ports.length;
      renderPorts();
    }
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    const port = ports[selectedIndex];
    if (port) {
      void startFlash(port.portName);
    }
  }
});

async function boot() {
  root.focus();
  const path = await invoke<string | null>("quick_flash_get_bin");
  applyBinPath(path);
  await refreshPorts();

  await listen<string>("quick-flash-bin", (event) => {
    applyBinPath(event.payload);
  });
  await listen<ProgressPayload>("espflash_progress", (event) => {
    const payload = event.payload;
    if (!jobId || payload.jobId !== jobId) {
      return;
    }
    setPercent(payload.percent || 0);
    setStatus(formatMsg(payload.messageKey, payload.params ?? {}));
  });
  await listen<LogPayload>("espflash_log", (event) => {
    const payload = event.payload;
    if (!jobId || payload.jobId !== jobId) {
      return;
    }
    appendLog(formatMsg(payload.messageKey, payload.params ?? {}));
  });

  await getCurrentWindow().onCloseRequested(async () => {
    cancelAutoClose();
    if (busy && jobId) {
      try {
        await invoke("espflash_cancel", { jobId });
      } catch {
        /* ignore */
      }
    }
  });

  window.setInterval(() => {
    if (!busy) {
      void refreshPorts();
    }
  }, 1200);
}

void boot();
