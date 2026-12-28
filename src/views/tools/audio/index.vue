<template>
  <div class="converter-page split">
    <header class="converter-tools" :aria-label="$t('audio.toolbox')">
      <div class="tool-list">
        <button
          v-for="tool in AUDIO_CONVERTER_TOOLS"
          :key="tool.id"
          type="button"
          class="tool-item"
          :class="{ active: activeTool === tool.id }"
          :aria-pressed="activeTool === tool.id"
          @click="activeTool = tool.id"
        >
          <span class="tool-icon">
            <MenuIcon :name="tool.icon" />
          </span>
          <span class="tool-text">
            <span class="tool-name">{{ $t(tool.labelKey) }}</span>
          </span>
        </button>
      </div>

      <div v-if="summary.count > 0" class="file-card">
        <div class="file-card-title">{{ $t("audio.batchSummary") }}</div>
        <div class="file-card-name">
          {{ $t("audio.batchCount", { n: summary.count }) }}
        </div>
        <div v-if="summary.done > 0" class="file-card-meta">
          {{ $t("audio.batchDone", { n: summary.done }) }}
        </div>
      </div>
    </header>

    <KeepAlive :max="AUDIO_CONVERTER_TOOLS.length">
      <component
        :is="activeToolDef?.component"
        :key="activeTool"
        v-on="{ summary: onSummaryFor(activeTool) }"
      />
    </KeepAlive>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import MenuIcon from "@/components/icons/MenuIcon.vue";
import {
  AUDIO_CONVERTER_TOOLS,
  getAudioConverterTool,
  type AudioConverterId,
} from "./registry";

type BatchSummary = { count: number; done: number };

const activeTool = ref<AudioConverterId>("wav2ogg");
const summaries = ref<Partial<Record<AudioConverterId, BatchSummary>>>({});

const activeToolDef = computed(() => getAudioConverterTool(activeTool.value));
const summary = computed(
  () => summaries.value[activeTool.value] ?? { count: 0, done: 0 }
);

function onSummaryFor(id: AudioConverterId) {
  return (payload: BatchSummary) => {
    summaries.value = { ...summaries.value, [id]: payload };
  };
}
</script>

<style scoped src="../converters.css"></style>
