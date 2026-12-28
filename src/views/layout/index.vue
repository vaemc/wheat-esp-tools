<template>
  <div class="app-root">
    <AppSider :compact="compact" />
    <a-layout class="main-layout">
      <a-layout-header class="app-device-header">
        <DeviceTopBar>
          <button
            class="icon-button"
            :title="$t(compact ? 'workspace.expand' : 'workspace.collapse')"
            :aria-expanded="!compact"
            @click="compact = !compact"
          >
            <MenuUnfoldOutlined v-if="compact" />
            <MenuFoldOutlined v-else />
          </button>
          <h1>{{ $t($route.meta.titleKey || "menu.appName") }}</h1>
        </DeviceTopBar>
      </a-layout-header>
      <a-layout-content class="app-main-content">
        <div class="app-main-scroll">
          <router-view v-slot="{ Component }">
            <keep-alive>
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
import { onMounted, onUnmounted, ref } from "vue";
import { MenuFoldOutlined, MenuUnfoldOutlined } from "@ant-design/icons-vue";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { message } from "ant-design-vue";
import Terminal from "@/components/Terminal.vue";
import DeviceTopBar from "@/components/DeviceTopBar.vue";
import EspflashProgressBar from "@/components/EspflashProgressBar.vue";
import AppSider from "./AppSider.vue";
import i18n from "@/locales/i18n";
import { useHistoryStore } from "@/stores/history";
import { useImportToFlash } from "@/views/tools/firmware/composables/useImportToFlash";

const narrow = window.matchMedia("(max-width: 1079px)");
const compact = ref(narrow.matches);
function syncSidebar() {
  compact.value = narrow.matches;
}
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

let disposed = false;
onMounted(async () => {
  narrow.addEventListener("change", syncSidebar);
  if (!isTauri()) return;
  try {
    const off = await listen<string>("import-flash-config", (event) => {
      if (disposed) return;
      void invoke("shell_take_pending_import").catch(console.warn);
      void importFromShell(event.payload);
    });
    if (disposed) {
      off();
      return;
    }
    unlistenImport = off;
    const pending = await invoke<string | null>("shell_take_pending_import");
    if (pending && !disposed) await importFromShell(pending);
  } catch (error) {
    console.warn("Shell import unavailable", error);
  }
});

onUnmounted(() => {
  narrow.removeEventListener("change", syncSidebar);
  disposed = true;
  unlistenImport?.();
});
</script>
<style scoped>
.app-root {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--canvas);
}
.main-layout { min-width: 0; min-height: 0; background: transparent; }
.app-device-header { height: auto; line-height: 1.5; padding: 0; background: var(--rail); }
h1 { margin: 0; font-size: 19px; font-weight: 650; color: var(--text); white-space: nowrap; }
.app-main-content { flex: 1; min-height: 0; overflow: hidden; }
.app-main-scroll { height: 100%; overflow: auto; }
.app-terminal { flex: none; background: #0b1016; border-top: 1px solid var(--line); }
</style>
