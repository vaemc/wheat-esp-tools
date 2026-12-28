<template>
  <div class="converter-page">
    <header class="converter-tools" :aria-label="$t('font.toolbox')">
      <div class="tool-list">
        <button
          v-for="tool in FONT_CONVERTER_TOOLS"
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
          <span class="tool-name">{{ $t(tool.labelKey) }}</span>
        </button>
      </div>
    </header>

    <KeepAlive :max="FONT_CONVERTER_TOOLS.length">
      <component :is="activeToolDef?.component" :key="activeTool" />
    </KeepAlive>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import MenuIcon from "@/components/icons/MenuIcon.vue";
import {
  FONT_CONVERTER_TOOLS,
  getFontConverterTool,
  type FontConverterId,
} from "./registry";

const activeTool = ref<FontConverterId>("lvglfont");
const activeToolDef = computed(() => getFontConverterTool(activeTool.value));
</script>

<style scoped src="../converters.css"></style>
