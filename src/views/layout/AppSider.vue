<template>
  <aside class="app-sider" :class="{ compact }">
    <div class="sider-brand">
      <button
        type="button"
        class="brand-logo-btn"
        :aria-label="t('menu.appName')"
        @click="showSplash"
      >
        <img class="brand-logo" src="/logo.png" alt="" />
      </button>
      <div class="brand-text">
        <div class="brand-name">{{ t("menu.appName") }}</div>
        <div class="brand-tagline">{{ t("menu.appTagline") }}</div>
      </div>
    </div>

    <nav class="sider-nav" aria-label="main">
      <section
        v-for="group in menuGroups"
        :key="group.id"
        class="nav-group"
        :class="{ system: group.id === 'system' }"
      >
        <h2 v-if="group.id !== 'system'" class="nav-group-title">{{ t(group.titleKey) }}</h2>
        <ul class="nav-list">
          <li v-for="item in group.items" :key="item.name">
            <a
              :href="item.path"
              :title="t(item.titleKey)"
              class="nav-item"
              :class="{ active: isActive(item.name) }"
              :aria-current="isActive(item.name) ? 'page' : undefined"
              @click.prevent="onSelect(item.name)"
            >
              <span class="nav-icon">
                <MenuIcon :name="item.icon" />
              </span>
              <span class="nav-label">{{ t(item.titleKey) }}</span>
              <span v-if="item.name === 'settings' && version" class="version">v{{ version }}</span>
            </a>
          </li>
        </ul>
      </section>
    </nav>
  </aside>
</template>

<script setup lang="ts">
import MenuIcon from "@/components/icons/MenuIcon.vue";
import { useAppSplash } from "@/composables/useAppSplash";
import { useMenuNavigation } from "@/composables/useMenuNavigation";
import { getMenuGroups } from "@/router/menu";
import { onMounted, ref } from "vue";
import { getVersion } from "@tauri-apps/api/app";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { navigateTo } = useMenuNavigation();
const { show: showSplash } = useAppSplash();

defineProps<{ compact: boolean }>();
const menuGroups = getMenuGroups(router);
const version = ref("");
onMounted(async () => {
  version.value = await getVersion().catch(() => "");
});

function isActive(name: string) {
  return route.name === name;
}

function onSelect(name: string) {
  void navigateTo(name);
}
</script>

<style scoped>
.app-sider {
  display: flex;
  flex-direction: column;
  flex: 0 0 202px;
  background: var(--rail);
  border-right: 1px solid var(--line);
  overflow: hidden;
}
.sider-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 72px;
  flex: none;
  padding: 0 16px;
  border-bottom: 1px solid var(--line);
}
.brand-logo-btn { border: 0; background: none; border-radius: 11px; }
.brand-logo { display: block; width: 38px; height: 38px; border-radius: 11px; }
.brand-name { font-size: 15px; font-weight: 650; color: var(--text); }
.brand-tagline { font-size: 11px; color: var(--muted); letter-spacing: .06em; }
.sider-nav {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: auto;
  padding: 20px 12px 12px;
  gap: clamp(14px, 2.6vh, 28px);
}
.nav-group-title {
  margin: 0 12px 7px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .07em;
  color: var(--muted);
  text-transform: uppercase;
}
.nav-list { display: grid; gap: 3px; margin: 0; list-style: none; }
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 9px;
  height: clamp(34px, 4.6vh, 42px);
  border-radius: 8px;
  color: var(--subtle);
  text-decoration: none;
  transition: background .15s, color .15s;
}
.nav-item:hover { color: var(--text); background: #ffffff08; }
.nav-item.active { background: var(--tint); color: var(--accent); font-weight: 600; }
.nav-item.active::after {
  content: "";
  width: 5px;
  height: 5px;
  background: var(--accent);
  border-radius: 50%;
  margin-left: auto;
}
.nav-icon :deep(svg) {
  box-sizing: border-box;
  width: 28px;
  height: 28px;
  padding: 5px;
  border-radius: 8px;
  background: color-mix(in srgb, currentColor 12%, transparent);
  stroke-width: 1.8;
}
.nav-label { font-size: 13px; }
.system { margin-top: auto; padding-top: 12px; border-top: 1px solid var(--line); }
.version { margin-left: auto; color: var(--muted); font: 11px var(--mono); }
.compact { flex-basis: 68px; }
.compact :is(.brand-text, .nav-group-title, .nav-label, .version),
.compact .nav-item::after { display: none; }
.compact .sider-brand, .compact .nav-item { justify-content: center; padding: 0; }
.compact .nav-group + .nav-group { border-top: 1px solid var(--line); padding-top: 12px; }
.compact .sider-nav { gap: 12px; }
</style>
