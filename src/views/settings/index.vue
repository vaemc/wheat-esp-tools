<template>
  <div class="settings-page">
    <header class="settings-hero">
      <img class="hero-logo" src="/logo.png" alt="" />
      <h1 class="hero-name">{{ $t("menu.appName") }}</h1>
      <p class="hero-tagline">{{ $t("menu.appTagline") }}</p>
      <p v-if="appVersion" class="hero-version">v{{ appVersion }}</p>
    </header>

    <section class="settings-list panel">
      <header class="panel-head">
        <span class="panel-title">{{ $t("settings.sectionGeneral") }}</span>
      </header>
      <div class="item-stack">
        <component
          :is="item.component"
          v-for="item in SETTINGS_ITEMS"
          :key="item.id"
        />
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { getVersion } from "@tauri-apps/api/app";
import { SETTINGS_ITEMS } from "./registry";

const appVersion = ref("");

onMounted(async () => {
  try {
    appVersion.value = await getVersion();
  } catch {
    appVersion.value = "";
  }
});
</script>

<style scoped>
.settings-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
  min-height: 0;
  padding: 20px 16px 16px;
  box-sizing: border-box;
  overflow: auto;
}

.settings-hero {
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-rows: auto auto;
  align-items: center;
  gap: 2px 16px;
  max-width: 720px;
  width: 100%;
  margin-inline: auto;
  padding: 6px 0;
}
.hero-logo { grid-row: 1 / 3; width: 60px; height: 60px; border-radius: 15px; }
.hero-name { margin: 0; font-size: 20px; font-weight: 650; color: var(--text); }
.hero-tagline, .hero-version { margin: 0; font-size: 13px; color: var(--muted); }
.hero-version { grid-column: 3; grid-row: 1 / 3; font-family: var(--mono); }

.panel {
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
  padding: 14px;
  max-width: 720px;
  width: 100%;
  margin: 0 auto;
  box-sizing: border-box;
}

.panel-head {
  margin-bottom: 12px;
}

.panel-title {
  font-size: 13px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.62);
  letter-spacing: 0.04em;
}

.item-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
</style>
