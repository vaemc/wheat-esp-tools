<template>
  <div class="app-root">
    <AppSider />
    <a-layout class="main-layout">
      <a-layout-header class="app-device-header">
        <DeviceTopBar />
      </a-layout-header>
      <a-layout-content class="app-main-content">
        <div class="app-main-scroll">
          <!--
            页面切换时通过 keep-alive 缓存组件实例，保留每个页面的本地状态
            （读取的 NVS 数据、烧录列表、引脚视图筛选等都不会因切走再回来而丢失）。
            注意：之前的 :key="route.fullPath" 会让每次切换都强制重建视图，与
                  keep-alive 互斥，所以这里去掉。
          -->
          <router-view v-slot="{ Component }">
            <keep-alive :max="10">
              <component :is="Component" />
            </keep-alive>
          </router-view>
        </div>
      </a-layout-content>
      <EspflashProgressBar />
      <footer class="app-terminal">
        <Terminal />
      </footer>
    </a-layout>
  </div>
</template>
<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { message } from "ant-design-vue";
import Terminal from "@/components/Terminal.vue";
import DeviceTopBar from "@/components/DeviceTopBar.vue";
import EspflashProgressBar from "@/components/EspflashProgressBar.vue";
import AppSider from "./AppSider.vue";
import i18n from "@/locales/i18n";
import { useHistoryStore } from "@/stores/history";
import { useImportToFlash } from "@/views/tools/firmware/composables/useImportToFlash";

const historyStore = useHistoryStore();
const { importConfig } = useImportToFlash();
let unlistenImport: UnlistenFn | null = null;
let importing = Promise.resolve();

function importFromShell(path: string) {
  importing = importing.then(async () => {
    try {
      const ok = await importConfig(path);
      if (ok) {
        historyStore.addPath(path);
        return;
      }
      message.error(i18n.global.t("firmware.importFailed"));
    } catch {
      message.error(i18n.global.t("firmware.importFailed"));
    }
  });
  return importing;
}

onMounted(async () => {
  unlistenImport = await listen<string>("import-flash-config", (event) => {
    void invoke("shell_take_pending_import");
    void importFromShell(event.payload);
  });
  const pending = await invoke<string | null>("shell_take_pending_import");
  if (pending) {
    await importFromShell(pending);
  }
});

onUnmounted(() => {
  unlistenImport?.();
});
</script>
<style scoped>
.app-root {
  display: flex;
  flex-direction: row;
  height: 100vh;
  overflow: hidden;
}

.main-layout {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100vh;
  overflow: hidden;
  background: #141414;
}

.app-device-header {
  flex-shrink: 0;
  height: auto;
  line-height: 1.5;
  padding: 0;
  background: transparent;
}

.app-main-content {
  flex: 1;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  background: #141414;
}

.app-main-scroll {
  height: 100%;
  overflow-x: hidden;
  overflow-y: auto;
}

.app-terminal {
  flex-shrink: 0;
  background: #141414;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
</style>
