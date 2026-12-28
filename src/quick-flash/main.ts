import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import i18n from "@/locales/i18n";
import { formatEspflashErrorDetail, formatEspflashMessage } from "@/utils/espflash/events";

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

const { t, locale } = i18n.global;
document.documentElement.lang = locale.value === "en" ? "en" : "zh-CN";
document.title = t("quickBin.title");
document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
  el.textContent = t("quickBin." + el.dataset.i18n);
});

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

let refreshingPorts = false;

async function refreshPorts() {
  if (refreshingPorts || busy) return;
  refreshingPorts = true;
  try {
    const list = await invoke<PortEntry[]>("get_serial_port_details");
    if (busy) return;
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
    appendLog(`${t("quickBin.readPortsFailed")}: ${String(err)}`, "error");
  } finally {
    refreshingPorts = false;
  }
}

async function startFlash(portName: string) {
  if (busy) {
    return;
  }
  if (!binPath) {
    setStatus(t("quickBin.missingBin"), "error");
    return;
  }
  cancelAutoClose();
  busy = true;
  setPercent(0);
  setStatus(t("quickBin.flashing", { port: portName }));
  appendLog(`${t("quickBin.start")} ${fileNameOf(binPath)} → ${portName} @ 0x0`);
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
    setStatus(t("quickBin.done"), "ok");
    appendLog(t("espflash.msg.writeDone"), "ok");
    scheduleAutoClose();
  } catch (err) {
    const raw =
      typeof err === "string"
        ? err
        : err instanceof Error
          ? err.message
          : String(err ?? t("quickBin.failed"));
    const message = formatEspflashErrorDetail(raw) || t("quickBin.failed");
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
  try {
    await getCurrentWindow().close();
  } catch (error) {
    setStatus(t("quickBin.closeFailed"), "error");
    appendLog(String(error), "error");
  }
}

function applyBinPath(path: string | null) {
  if (busy) {
    queuedBinPath = path;
    appendLog(t("quickBin.queued"));
    return;
  }
  cancelAutoClose();
  binPath = path || "";
  fileNameEl.textContent = binPath ? fileNameOf(binPath) : t("quickBin.noFile");
  fileNameEl.title = binPath;
  if (binPath) {
    appendLog(t("quickBin.loaded", { path: binPath }));
    setStatus(t("quickBin.ready"));
    setPercent(0);
  } else {
    setStatus(t("quickBin.missingBin"), "error");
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
    if (event.repeat) return;
    const port = ports[selectedIndex];
    if (port) {
      void startFlash(port.portName);
    }
  }
});

async function boot() {
  root.focus();
  let receivedFile = false;
  await listen<string>("quick-flash-bin", (event) => {
    receivedFile = true;
    applyBinPath(event.payload);
  });
  await listen<ProgressPayload>("espflash_progress", (event) => {
    const payload = event.payload;
    if (!jobId || payload.jobId !== jobId) {
      return;
    }
    setPercent(payload.percent || 0);
    setStatus(formatEspflashMessage(payload.messageKey, payload.params ?? {}));
  });
  await listen<LogPayload>("espflash_log", (event) => {
    const payload = event.payload;
    // startFlash logs completion once the write command resolves.
    if (!jobId || payload.jobId !== jobId || payload.messageKey === "writeDone") {
      return;
    }
    appendLog(formatEspflashMessage(payload.messageKey, payload.params ?? {}));
  });

  // Title bar, Escape and the success timer all pass through this handler.
  // Tauri calls destroy() after it returns, using the quick-flash capability.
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

  const path = await invoke<string | null>("quick_flash_get_bin");
  if (!receivedFile) applyBinPath(path);
  await refreshPorts();
  window.setInterval(refreshPorts, 1200);
}

void boot().catch((error) => {
  setStatus(t("quickBin.initFailed"), "error");
  appendLog(String(error), "error");
});
