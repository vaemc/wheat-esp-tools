import i18n from "@/locales/i18n";
import { message } from "ant-design-vue";
import { defineStore } from "pinia";
import { getSerialPortList } from "@/utils/common";
import {
  EMPTY_DEVICE_INFO,
  fetchDeviceInfo,
  reportEspflashError,
  type EspDeviceInfo,
} from "@/utils/espflash";
import { usePortStore } from "@/stores/port";

export const useDeviceStore = defineStore("device", {
  state: () => ({
    portOptions: [] as { label: string; value: string }[],
    deviceInfo: { ...EMPTY_DEVICE_INFO } as EspDeviceInfo,
    loadingPorts: false,
    loadingInfo: false,
    _infoGeneration: 0,
    _portsGeneration: 0,
  }),

  actions: {
    async refreshPortList(pickDefault = false) {
      const portStore = usePortStore();
      const request = ++this._portsGeneration;
      this.loadingPorts = true;
      try {
        const list = await getSerialPortList();
        if (request !== this._portsGeneration) return;
        this.portOptions = list.map((item) => ({
          value: item,
          label: item,
        }));

        const previous = portStore.selectedPort;
        if (!list.includes(previous)) {
          this.onPortChange(pickDefault ? list[0] ?? "" : "");
        }
      } catch {
        if (request === this._portsGeneration) {
          message.warning(i18n.global.t("workspace.portsError"));
        }
      } finally {
        if (request === this._portsGeneration) this.loadingPorts = false;
      }
    },

    onPortChange(port: string) {
      usePortStore().selectedPort = port;
      this._infoGeneration += 1;
      this.loadingInfo = false;
      this.deviceInfo = { ...EMPTY_DEVICE_INFO };
    },

    async refreshDeviceInfo() {
      const port = usePortStore().selectedPort;
      if (!port) {
        this.deviceInfo = { ...EMPTY_DEVICE_INFO };
        return;
      }

      const generation = ++this._infoGeneration;
      this.loadingInfo = true;
      try {
        const info = await fetchDeviceInfo(port);
        if (generation !== this._infoGeneration) {
          return;
        }
        this.deviceInfo = info;
      } catch (error) {
        if (generation !== this._infoGeneration) {
          return;
        }
        this.deviceInfo = { ...EMPTY_DEVICE_INFO };
        reportEspflashError(error, "workspace.infoError");
      } finally {
        if (generation === this._infoGeneration) {
          this.loadingInfo = false;
        }
      }
    },
  },
});
