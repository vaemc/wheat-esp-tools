<template>
  <div class="converter-page split">
    <header class="converter-tools" :aria-label="$t('image.toolbox')">
      <div class="tool-list">
        <button
          v-for="tool in IMAGE_CONVERTER_TOOLS"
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
        <div class="file-card-title">{{ $t("image.batchSummary") }}</div>
        <div class="file-card-name">
          {{ $t("image.batchCount", { n: summary.count }) }}
        </div>
        <div v-if="summary.done > 0" class="file-card-meta">
          {{ $t("image.batchDone", { n: summary.done }) }}
        </div>
      </div>
    </header>

    <!--
      页内切换工具时用 KeepAlive 缓存 Workbench 实例，避免卸载后丢失本地状态。
      :key 保证每个工具独立缓存槽；summary 按 toolId 分存，且用闭包绑定 id，
      避免已缓存（后台仍可能 emit）的工具误写当前侧栏摘要。
    -->
    <KeepAlive :max="IMAGE_CONVERTER_TOOLS.length">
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
  IMAGE_CONVERTER_TOOLS,
  getImageConverterTool,
  type ImageConverterId,
} from "./registry";

type BatchSummary = { count: number; done: number };

const activeTool = ref<ImageConverterId>("sjpg");
const summaries = ref<Partial<Record<ImageConverterId, BatchSummary>>>({});

const activeToolDef = computed(() => getImageConverterTool(activeTool.value));
const summary = computed(
  () => summaries.value[activeTool.value] ?? { count: 0, done: 0 }
);

function onSummaryFor(id: ImageConverterId) {
  return (payload: BatchSummary) => {
    summaries.value = { ...summaries.value, [id]: payload };
  };
}
</script>

<style scoped src="../converters.css"></style>
