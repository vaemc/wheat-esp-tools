<template>
  <div class="flash-options-bar" :class="{ vertical }">
    <div class="option">
      <span>{{ $t("firmware.baudRate") }}</span>
      <a-auto-complete
        v-model:value="baudRate"
        class="baud-input"
        :aria-label="$t('firmware.baudRate')"
        :options="baudRateOptions"
        :disabled="disabled"
      >
        <a-input :placeholder="$t('firmware.baudRate')" :disabled="disabled">
          <template #suffix><span class="unit">bps</span></template>
        </a-input>
      </a-auto-complete>
    </div>
    <div class="option">
      <span>{{ $t("firmware.spiMode") }}</span>
      <SPIMode v-model="spiMode" plain :disabled="disabled" />
    </div>
    <label class="erase-option" :class="{ warn: eraseBeforeFlash }">
      <span>{{ $t("flash.eraseFlash") }}</span>
      <a-switch v-model:checked="eraseBeforeFlash" :disabled="disabled" :aria-label="$t('flash.eraseFlash')" />
    </label>
    <div v-if="vertical" class="verify">
      <SafetyCertificateOutlined /> {{ $t("workspace.verify") }}
    </div>
  </div>
</template>
<script setup lang="ts">
import { SafetyCertificateOutlined } from "@ant-design/icons-vue";
import SPIMode from "@/components/SPIMode.vue";
import { toBaudSelectOptions } from "@/composables/useFlashOptions";

defineProps<{ vertical?: boolean; disabled?: boolean }>();
const baudRate = defineModel<string>("baudRate", { required: true });
const spiMode = defineModel<string>("spiMode", { required: true });
const eraseBeforeFlash = defineModel<boolean>("eraseBeforeFlash", { required: true });
const baudRateOptions = toBaudSelectOptions();
</script>
<style scoped>
.flash-options-bar, .option, .erase-option, .verify {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--subtle);
}
.flash-options-bar { flex-wrap: wrap; gap: 12px 24px; }
.option, .erase-option { font-size: 13px; }
.baud-input { width: 144px; }
.unit { color: var(--muted); font: 12px var(--mono); }
.vertical, .vertical .option { flex-direction: column; align-items: stretch; flex-wrap: nowrap; }
.vertical { gap: clamp(16px, 2.6vh, 28px); }
.vertical .baud-input { width: 100%; }
.vertical :deep(.ant-input-affix-wrapper) { height: 39px; padding-inline: 12px; background: var(--field); }
.vertical :deep(input.ant-input) { font: 14px var(--mono); background: transparent; }
.vertical :deep(.ant-segmented) { padding: 4px; }
.vertical :deep(.ant-segmented-item) { flex: 1; font: 13px var(--mono); text-transform: uppercase; }
.vertical :deep(.ant-segmented-item-label) { line-height: 30px; padding: 0 4px; }
.vertical .erase-option { justify-content: space-between; padding-top: 18px; border-top: 1px solid var(--line); }
.warn { color: #ffae85; }
.warn :deep(.ant-switch) { background: #c85c42; }
.verify { font-size: 12px; color: var(--muted); gap: 7px; }
.verify .anticon { font-size: 15px; color: var(--accent); }
</style>
