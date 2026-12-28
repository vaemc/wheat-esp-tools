<template>
  <div class="converter-page">
    <header class="converter-tools" :aria-label="$t('file.toolbox')">
      <div class="tool-list">
        <button
          v-for="tool in FILE_CONVERTER_TOOLS"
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

      <div v-if="summary.hasDir" class="file-card">
        <div class="file-card-title">{{ $t("file.batchSummary") }}</div>
        <div class="file-card-name" :title="summary.dirName">
          {{ summary.dirName }}
        </div>
        <div v-if="summary.fileCount > 0" class="file-card-meta">
          {{ $t("file.batchCount", { n: summary.fileCount }) }}
        </div>
        <div v-if="summary.done" class="file-card-done">
          {{ $t("file.packDone") }}
        </div>
      </div>
    </header>

    <KeepAlive :max="FILE_CONVERTER_TOOLS.length">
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
  FILE_CONVERTER_TOOLS,
  getFileConverterTool,
  type FileConverterId,
} from "./registry";

type FileSummary = {
  hasDir: boolean;
  done: boolean;
  dirName: string;
  fileCount: number;
};

const emptySummary = (): FileSummary => ({
  hasDir: false,
  done: false,
  dirName: "",
  fileCount: 0,
});

const activeTool = ref<FileConverterId>("mmap_spiffs");
const summaries = ref<Partial<Record<FileConverterId, FileSummary>>>({});

const activeToolDef = computed(() => getFileConverterTool(activeTool.value));
const summary = computed(
  () => summaries.value[activeTool.value] ?? emptySummary()
);

function onSummaryFor(id: FileConverterId) {
  return (payload: {
    hasDir: boolean;
    done: boolean;
    dirName?: string;
    fileCount?: number;
  }) => {
    summaries.value = {
      ...summaries.value,
      [id]: {
        hasDir: payload.hasDir,
        done: payload.done,
        dirName: payload.dirName ?? "",
        fileCount: payload.fileCount ?? 0,
      },
    };
  };
}
</script>

<style scoped src="../converters.css"></style>
