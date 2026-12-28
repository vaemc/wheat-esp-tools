import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createPinia, setActivePinia } from "pinia";
import { usePortStore } from "../src/stores/port.ts";

const mocks = new Map([
  ["@/locales/i18n", "export default { global: { t: key => key } }"],
  ["ant-design-vue", "export const message = {warning() {}}"],
  ["@/utils/common", "export const getSerialPortList = () => globalThis.ports()"],
  ["@/utils/espflash", [
    "export const EMPTY_DEVICE_INFO = { chipType: '' };",
    "export const fetchDeviceInfo = () => globalThis.info();",
    "export function reportEspflashError() {}",
  ].join("\n")],
]);
const hooks = registerHooks({
  resolve(id, context, next) {
    if (id === "@/stores/port") return next("./port.ts", context);
    if (!mocks.has(id)) return next(id, context);
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks.get(id)) };
  },
});
const { useDeviceStore } = await import("../src/stores/device.ts");
hooks.deregister();

test("a delayed response cannot overwrite a new port's information", async (t) => {
  setActivePinia(createPinia());
  const device = useDeviceStore();
  const pending = Promise.withResolvers();
  globalThis.info = () => pending.promise;
  t.after(() => { delete globalThis.info; });
  device.onPortChange("COM1");
  const old = device.refreshDeviceInfo();
  assert.equal(device.loadingInfo, true);
  device.onPortChange("COM2");
  assert.equal(device.loadingInfo, false);
  globalThis.info = async () => ({ chipType: "ESP32-C3" });
  await device.refreshDeviceInfo();
  pending.resolve({ chipType: "ESP32" });
  await old;
  assert.equal(device.deviceInfo.chipType, "ESP32-C3");
});

test("only the newest port list can update selection and stale chip info", async (t) => {
  setActivePinia(createPinia());
  const device = useDeviceStore();
  const pending = Promise.withResolvers();
  globalThis.ports = () => pending.promise;
  t.after(() => { delete globalThis.ports; });
  device.onPortChange("COM1");
  device.deviceInfo.chipType = "ESP32";
  const old = device.refreshPortList(true);
  globalThis.ports = async () => ["COM2"];
  await device.refreshPortList();
  pending.resolve(["COM1"]);
  await old;
  assert.equal(device.loadingPorts, false);
  assert.equal(usePortStore().selectedPort, "");
  assert.equal(device.deviceInfo.chipType, "");
  assert.deepEqual(device.portOptions.map(({ value }) => value), ["COM2"]);
});
