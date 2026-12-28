<template>
  <section class="terminal-wrap">
    <div class="log-bar">
      <button class="log-label" :aria-expanded="expanded" @click="expanded = !expanded">
        <CodeOutlined />
        {{ t("workspace.output") }}
        <span v-if="!expanded && unread" class="unread">{{ unread }}</span>
      </button>
      <button class="icon-button" :title="t('workspace.copy')" :disabled="!hasOutput" @click="copyLog">
        <CopyOutlined />
      </button>
      <button class="icon-button" :title="t('workspace.clear')" :disabled="!hasOutput" @click="clearLog">
        <ClearOutlined />
      </button>
      <button class="icon-button" :title="t(expanded ? 'workspace.hide' : 'workspace.show')" @click="expanded = !expanded">
        <DownOutlined v-if="expanded" />
        <UpOutlined v-else />
      </button>
    </div>
    <div v-show="expanded" class="log-body">
      <div v-show="!hasOutput" class="log-placeholder">{{ t("workspace.waiting") }}</div>
      <div ref="host" class="terminal-host" :class="{ idle: !hasOutput }" />
    </div>
  </section>
</template>
<script setup lang="ts">
import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import { CodeOutlined, ClearOutlined, CopyOutlined, DownOutlined, UpOutlined } from "@ant-design/icons-vue";
import { message } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import bus from "@/bus/terminal";
import {
  formatTerminalLine,
  type TerminalLine,
} from "@/utils/terminalLog";

const { t } = useI18n();
const host = ref<HTMLDivElement>();
const hasOutput = ref(false);
const expanded = ref(true);
const unread = ref(0);
watch(expanded, (open) => {
  if (open) unread.value = 0;
});

const fitAddon = new FitAddon();

const terminal = new Terminal({
  fontSize: 13,
  fontFamily:
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
  lineHeight: 1.35,
  allowProposedApi: true,
  cursorStyle: "bar",
  cursorBlink: false,
  scrollback: 4000,
  theme: {
    background: "#0b1016",
    foreground: "#e5e7eb",
    cursor: "#93c5fd",
    selectionBackground: "rgba(59, 130, 246, 0.35)",
    black: "#1f2937",
    red: "#f87171",
    green: "#4ade80",
    yellow: "#fbbf24",
    blue: "#60a5fa",
    magenta: "#e879f9",
    cyan: "#22d3ee",
    white: "#f3f4f6",
    brightBlack: "#6b7280",
    brightRed: "#fca5a5",
    brightGreen: "#86efac",
    brightYellow: "#fde68a",
    brightBlue: "#93c5fd",
    brightMagenta: "#f0abfc",
    brightCyan: "#67e8f9",
    brightWhite: "#ffffff",
  },
});

terminal.attachCustomKeyEventHandler((arg) => {
  if (arg.ctrlKey && arg.code === "KeyC" && arg.type === "keydown") {
    const selection = terminal.getSelection();
    if (selection) {
      void copyText(selection);
      return false;
    }
  }
  return true;
});

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success(t("common.copied"));
  } catch {
    message.warning(t("common.copyFailed"));
  }
}

function copyLog() {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    if (i && !line.isWrapped) lines.push("\n");
    lines.push(line.translateToString(true));
  }
  void copyText(lines.join("").trimEnd());
}

function clearLog() {
  terminal.reset();
  hasOutput.value = false;
  unread.value = 0;
}

function onWriteLn(data: string | TerminalLine) {
  hasOutput.value = true;
  if (!expanded.value) unread.value++;
  terminal.writeln(formatTerminalLine(data));
}

const observer = new ResizeObserver(() => {
  if (host.value?.clientWidth && host.value.clientHeight) fitAddon.fit();
});

onMounted(() => {
  if (!host.value) return;
  terminal.loadAddon(fitAddon);
  terminal.open(host.value);
  observer.observe(host.value);
  bus.on("writeln", onWriteLn);
});

onBeforeUnmount(() => {
  observer.disconnect();
  bus.off("writeln", onWriteLn);
  terminal.dispose();
});
</script>
<style scoped>
.log-bar, .log-label { display: flex; align-items: center; }
.log-bar {
  gap: 4px;
  height: 44px;
  padding: 0 var(--gutter);
  background: var(--rail);
  border-bottom: 1px solid var(--line);
}
.log-label {
  background: transparent;
  border: none;
  color: var(--text);
  font-weight: 600;
  gap: 9px;
  margin-right: auto;
}
.log-label .anticon { color: var(--accent); font-size: 17px; }
.unread { color: var(--accent); font: 12px var(--mono); }
.log-body {
  position: relative;
  padding: 12px var(--gutter) 8px;
  height: clamp(110px, 16vh, 210px);
}
.log-placeholder {
  position: absolute;
  font: 13px var(--mono);
  color: var(--muted);
}
.log-placeholder::before { content: "❯"; margin-right: 10px; color: var(--accent); }
.terminal-host { height: 100%; }
.idle { visibility: hidden; }
</style>
