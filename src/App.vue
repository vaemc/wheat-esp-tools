<template>
  <a-config-provider
    :locale="antdLocale"
    :theme="{
      algorithm: theme.darkAlgorithm,
      token: {
        colorPrimary: '#407dff',
        colorInfo: '#407dff',
        colorLink: '#82afff',
        colorBgBase: '#0c1016',
        colorBgContainer: '#171e27',
        colorBgElevated: '#202933',
        colorBorder: '#343e4b',
        colorBorderSecondary: '#28323e',
        colorText: '#e8eef5',
        colorTextSecondary: '#a5b2c2',
        fontFamily: 'inherit',
        borderRadius: 7,
        fontSize: 13,
        controlHeight: 34,
      },
    }"
  >
    <RouterView />
    <SplashScreen />
  </a-config-provider>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { theme } from "ant-design-vue";
import zhCN from "ant-design-vue/es/locale/zh_CN";
import enUS from "ant-design-vue/es/locale/en_US";
import { useI18n } from "vue-i18n";
import SplashScreen from "@/components/SplashScreen.vue";

const { locale } = useI18n();
const antdLocale = computed(() => (locale.value === "zh" ? zhCN : enUS));
</script>
