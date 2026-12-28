<template>
  <div class="device-top-bar" :class="{ populated: allItems.length }">
    <div class="bar-title"><slot /></div>
    <div v-if="allItems.length" class="bar-stats">
      <div
        v-for="item in primaryItems"
        :key="item.key"
        class="stat-pill"
        :class="`stat-pill--${item.key}`"
        :title="item.value"
      >
        <span class="stat-label">{{ item.label }}</span>
        <button
          v-if="item.copy"
          v-copy="item.value"
          type="button"
          class="stat-value stat-value--mono stat-value--copy"
        >
          {{ item.value }}
        </button>
        <span
          v-else
          class="stat-value"
          :class="{ 'stat-value--mono': item.mono }"
        >
          {{ item.value }}
        </span>
      </div>
      <a-popover
        placement="bottomLeft"
        trigger="click"
        overlay-class-name="device-more-popover"
      >
        <template #content>
          <div class="more-panel">
            <div
              v-for="item in allItems"
              :key="item.key"
              class="more-row"
            >
              <span class="more-label">{{ item.label }}</span>
              <button
                v-if="item.copy"
                v-copy="item.value"
                type="button"
                class="more-value more-value--mono more-value--copy"
              >
                {{ item.value }}
              </button>
              <span
                v-else
                class="more-value"
                :class="{ 'more-value--mono': item.mono }"
              >
                {{ item.value }}
              </span>
            </div>
          </div>
        </template>
        <a-button type="text" class="more-btn" :title="$t('device.more')" :aria-label="$t('device.more')">
          <span class="more-label">{{ $t("device.more") }}</span>
          <DownOutlined class="more-btn-icon" />
          <EllipsisOutlined class="more-btn-compact" />
        </a-button>
      </a-popover>
    </div>
    <div class="bar-controls">
      <div class="port-state" :class="{ selected: selectedPort }">
        {{ $t(selectedPort ? "workspace.selected" : "workspace.disconnected") }}
      </div>
      <ApiOutlined class="port-icon" :title="$t('workspace.serial')" />
      <a-select
        :value="selectedPort || undefined"
        class="port-select"
        :placeholder="$t('device.selectPort')"
        :loading="store.loadingPorts"
        :options="store.portOptions"
        allow-clear
        show-search
        :filter-option="filterPort"
        @dropdown-visible-change="onDropdownOpen"
        @change="store.onPortChange($event ?? '')"
      />
      <SerialPortDetailsPopover />
      <a-button
        class="fetch-info-btn"
        :title="$t('device.refresh')"
        :disabled="!selectedPort || flash.busy"
        :loading="store.loadingInfo"
        @click="store.refreshDeviceInfo()"
      >
        <template #icon><ScanOutlined /></template>
        {{ $t("device.refresh") }}
      </a-button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted } from "vue";
import { useEspflashStore } from "@/stores/espflash";
import { isTauri } from "@tauri-apps/api/core";
import { ApiOutlined, ScanOutlined, DownOutlined, EllipsisOutlined } from "@ant-design/icons-vue";
import SerialPortDetailsPopover from "@/components/SerialPortDetailsPopover.vue";
import { useDeviceInfoDisplay } from "@/composables/useDeviceInfoDisplay";

const flash = useEspflashStore();
const { store, selectedPort, allItems, primaryItems } =
  useDeviceInfoDisplay();

function filterPort(input: string, option?: { label?: string; value?: string }) {
  const label = option?.label ?? option?.value ?? "";
  return label.toLowerCase().includes(input.toLowerCase());
}

function onDropdownOpen(open: boolean) {
  if (open) {
    store.refreshPortList();
  }
}

onMounted(() => {
  if (isTauri()) void store.refreshPortList(true);
});
</script>
<style scoped>
.device-top-bar {
  container: device / inline-size;
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 72px;
  padding: 10px var(--gutter);
  border-bottom: 1px solid var(--line);
}
.bar-title, .bar-controls, .bar-stats, .stat-pill, .port-state {
  display: flex;
  align-items: center;
  white-space: nowrap;
}
.bar-title, .bar-controls { flex: none; gap: 10px; }
.bar-controls { margin-left: auto; }
.port-state {
  gap: 9px;
  font-size: 12px;
  color: var(--muted);
  padding-right: 18px;
  border-right: 1px solid var(--line);
}
.port-state::before {
  content: "";
  height: 7px;
  width: 7px;
  border-radius: 50%;
  background: currentColor;
  box-shadow: 0 0 0 4px color-mix(in srgb, currentColor 9%, transparent);
}
.port-state.selected { color: var(--accent); }
.port-icon { margin-left: 6px; font-size: 17px; color: var(--subtle); }
.port-select { width: clamp(136px, 10vw, 190px); }
.port-select :deep(.ant-select-selector) { background: var(--field); }
.fetch-info-btn { font-size: 13px; }

.populated .bar-title {
  padding-right: 20px;
  margin-right: 4px;
  border-right: 1px solid var(--line);
}
.bar-stats {
  container: tags / inline-size;
  flex: 1;
  min-width: 0;
  gap: clamp(10px, 1.5cqi, 26px);
}
.stat-pill {
  gap: 8px;
  min-width: 0;
  line-height: 20px;
}
.stat-pill--chip { --tag: #86b7ff; }
.stat-pill--mac { --tag: #7bdaab; }
.stat-pill--flash { --tag: #ffc46b; }
.stat-pill--psram { --tag: #c6a3ff; }
.stat-pill--crystal { --tag: #71d4f0; }
.stat-label {
  padding: 2px 7px;
  border-radius: 6px;
  color: var(--tag);
  background: color-mix(in srgb, var(--tag) 13%, transparent);
  font-size: 12px;
  font-weight: 500;
}
.stat-value {
  color: var(--text);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  overflow: hidden;
}
.stat-value--mono { font: 13px var(--mono); }
.stat-value--copy { cursor: copy; background: none; border: 0; padding: 0; }
.stat-value--copy:is(:hover, :focus-visible) { color: var(--tag); }
.more-btn {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 5px;
  padding: 0 7px;
  height: 30px;
  font-size: 12px;
  color: var(--subtle);
}
.more-btn .more-btn-icon { font-size: 10px; margin: 0; }
.more-btn .more-btn-compact { display: none; }
@container device (max-width: 1250px) {
  .populated .bar-title { padding-right: 16px; margin-right: 0; }
  .populated .port-state { font-size: 0; gap: 0; padding: 0; border: 0; }
  .populated .port-icon { display: none; }
  .bar-controls { gap: 7px; }
  .bar-stats { gap: 10px; }
}
@container device (max-width: 1060px) {
  .populated .port-select { width: 110px; }
}
@container device (max-width: 850px) {
  .port-state, .port-icon { display: none; }
  .port-select { width: 118px; }
}
@container device (max-width: 740px) {
  .fetch-info-btn :deep(span:not(.anticon)) { display: none; }
  .fetch-info-btn { width: 34px; padding: 0; }
}
@container tags (max-width: 750px) {
  .stat-pill { gap: 5px; }
  .stat-value { font-size: 12px; }
  .stat-label { font-size: 11px; padding: 1px 5px; }
}
@container tags (max-width: 670px) { .stat-pill--psram { display: none; } }
@container tags (max-width: 555px) {
  .more-btn { width: 28px; padding: 0; justify-content: center; }
  .more-btn .more-label, .more-btn .more-btn-icon { display: none; }
  .more-btn .more-btn-compact { display: inline-flex; margin: 0; font-size: 17px; }
}
@container tags (max-width: 475px) { .stat-pill--crystal { display: none; } }
@container tags (max-width: 375px) { .stat-pill--mac { display: none; } }
@container tags (max-width: 240px) { .stat-pill--flash { display: none; } }
@container tags (max-width: 155px) { .stat-pill { display: none; } }
</style>
<style>
.device-more-popover .ant-popover-inner {
  background: var(--panel);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.device-more-popover .more-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 280px;
  max-width: 420px;
  max-height: 320px;
  overflow-y: auto;
}
.device-more-popover .more-row {
  display: grid;
  grid-template-columns: 72px 1fr;
  gap: 8px;
  align-items: center;
  line-height: 1.2;
}
.device-more-popover .more-label {
  font-size: 11px;
  line-height: 1.2;
  color: rgba(255, 255, 255, 0.45);
}
.device-more-popover .more-value {
  font-size: 12px;
  line-height: 1.2;
  color: rgba(255, 255, 255, 0.9);
  word-break: break-word;
}
.device-more-popover .more-value--mono {
  font-family: Consolas, "Courier New", monospace;
  font-size: 11px;
}
.device-more-popover .more-value--copy {
  cursor: copy;
  background: none;
  padding: 0;
  border: 0;
  text-align: left;
}
.device-more-popover .more-value--copy:hover { color: var(--accent); }
</style>
