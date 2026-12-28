<template>
  <section class="map">
    <header>
      <PartitionOutlined />
      <h2>{{ t("workspace.map") }}</h2>
      <div v-if="!layout.error" class="usage">
        <span class="payload">{{ t("workspace.payload") }}</span>
        <strong>{{ formatBytes(layout.total) }}</strong>
        <template v-if="layout.capacity">
          / {{ formatBytes(layout.capacity) }}
          <b>{{ (100 * layout.total / layout.capacity).toFixed(1) }}%</b>
        </template>
        <span v-else> · {{ t("workspace.range") }}</span>
      </div>
    </header>
    <p v-if="layout.error" class="notice" role="status">{{ t(layout.error) }}</p>
    <template v-else>
      <div class="track">
        <span
          v-for="item in layout.segments"
          :key="item.index"
          :title="describe(item)"
          :style="{
            left: 100 * item.start / layout.limit + '%',
            width: 100 * item.bytes / layout.limit + '%',
            background: segmentColor(item.index),
          }"
        />
      </div>
      <div class="scale" aria-hidden="true">
        <span v-for="n in 5" :key="n">
          {{ formatBytes((n - 1) * layout.limit / 4) }}
        </span>
      </div>
      <div class="legend">
        <div v-for="item in layout.segments" :key="item.index" :title="describe(item)">
          <i :style="{ background: segmentColor(item.index) }" />
          <span>{{ basename(item.path) }}</span>
          <small>{{ formatBytes(item.bytes) }}</small>
        </div>
      </div>
    </template>
  </section>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { PartitionOutlined } from "@ant-design/icons-vue";
import { useDeviceStore } from "@/stores/device";
import { basename } from "@/utils/path";
import { formatBytes } from "@/utils/formatBytes";
import type { Firmware } from "@/model/model";
import { flashLayout, segmentColor, type FlashSegment } from "./firmwareInput";

const props = defineProps<{ files: Firmware[] }>();
const { t } = useI18n();
const device = useDeviceStore();
const layout = computed(() => flashLayout(props.files, device.deviceInfo.flashSize));

function describe(item: FlashSegment) {
  const end = item.start + item.bytes - 1;
  return `${basename(item.path)}   0x${item.start.toString(16)} – 0x${end.toString(16)}   (${formatBytes(item.bytes)})`;
}
</script>
<style scoped>
.map {
  flex: none;
  container-type: inline-size;
  padding: clamp(14px, 2vh, 26px) 20px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
}
header, .usage, .legend, .legend > div {
  display: flex;
  align-items: center;
  gap: 9px;
}
header { flex-wrap: wrap; }
header .anticon { color: var(--accent); font-size: 17px; }
h2 { margin: 0; color: var(--text); font-size: 14px; font-weight: 600; }
.usage { margin-left: auto; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.usage strong { color: var(--text); font-weight: 600; }
.usage b { color: var(--accent); }
.notice { color: var(--subtle); margin: 10px 0 0; }
.track {
  position: relative;
  overflow: hidden;
  margin-top: 16px;
  border-radius: 5px;
  height: 20px;
  background: repeating-linear-gradient(120deg, #202936 0 5px, #293442 5px 7px);
}
.track span { position: absolute; height: 100%; min-width: 1px; }
.scale {
  display: grid;
  grid-template-columns: 1fr 2fr 2fr 2fr 1fr;
  margin-top: 6px;
  color: var(--muted);
  font: 12px var(--mono);
  text-align: center;
}
.scale span:first-child { text-align: left; }
.scale span:last-child { text-align: right; }
.legend {
  margin-top: 16px;
  overflow: auto;
  gap: 24px;
  font-size: 12px;
  color: var(--subtle);
}
.legend > div { flex: none; gap: 7px; }
.legend span { max-width: 210px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.legend i { width: 9px; height: 9px; border-radius: 3px; }
.legend small { color: var(--muted); font: 12px var(--mono); }
@container (max-width: 670px) {
  .legend small, .payload { display: none; }
  .legend { gap: 16px; }
  .legend span { max-width: 24cqw; }
  .usage { gap: 5px; }
}
@media (max-height: 840px) {
  .map { padding: 12px 14px; }
  .track { height: 15px; margin-top: 9px; }
  .legend { margin-top: 9px; }
}
</style>
