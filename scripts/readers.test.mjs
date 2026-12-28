import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const mocks = new Map([
  ["@tauri-apps/api/core", "export const invoke = (...args) => globalThis.bleCommand(...args)"],
  ["@tauri-apps/api/event", "export const listen = async (name, cb) => { globalThis.listeners[name] = cb; return () => {}; }"],
  ["@tauri-apps/api/path", "export const dirname = async () => '/project', join = async (...parts) => parts.join('/')"],
  ["@tauri-apps/plugin-fs", "export const readTextFile = async () => globalThis.config, readDir = null, remove = null"],
  ["ant-design-vue", "export const message = {success(){}, error(){}}"],
  ["vue", "export const ref = value => ({value}), shallowRef = ref, onUnmounted = () => {}"],
]);
const hooks = registerHooks({
  resolve(id, context, next) {
    if (mocks.has(id)) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks.get(id)) };
    if (id === "@/utils/path") return next(new URL("../src/utils/path.ts", import.meta.url).href, context);
    if (context.parentURL?.includes("/image/eaf/") && id.startsWith("./")) return next(id + ".ts", context);
    return next(id, context);
  },
});
const { getIDFArgsConfig, getPlatformIOArgsConfig } = await import("../src/utils/common.ts");
const { encodeFramesToEaf } = await import("../src/utils/image/eaf/encode.ts");
const { isEafBytes, probeEafMeta } = await import("../src/utils/image/eaf/decode.ts");
const { useBleConnection, ESP_TEST_CHAR_COUNTER } = await import("../src/views/tools/ble/composables/useBleConnection.ts");
hooks.deregister();

test("IDF accepts BOM and resolves relative paths without rewriting absolute firmware paths", async () => {
  const paths = ["boot/loader.bin", "C:\\build\\app.bin", "\\\\wsl.localhost\\Ubuntu\\build\\app.bin", "/opt/data.bin"];
  globalThis.config = "\ufeff" + JSON.stringify({
    app: { file: "app.bin" }, extra_esptool_args: { chip: "esp32" },
    flash_files: Object.fromEntries(paths.map((p, i) => ["0x" + i, p])),
  });
  const result = await getIDFArgsConfig("flasher_args.json");
  assert.deepEqual(result.flashFiles.map(f => f.path), ["/project/boot/loader.bin", ...paths.slice(1)]);
});

test("PlatformIO accepts offset zero but rejects incomplete images", async () => {
  const config = { env_name: "board", extra: { application_offset: 0, flash_images: [] } };
  globalThis.config = JSON.stringify(config);
  const result = await getPlatformIOArgsConfig("idedata.json");
  assert.equal(result.flashFiles[0].address, "0");
  config.extra.flash_images.push({ offset: 4096 });
  globalThis.config = JSON.stringify(config);
  await assert.rejects(getPlatformIOArgsConfig("idedata.json"));
});

test("BLE disconnect clears the counter and drops pending read results", async () => {
  const pending = Promise.withResolvers();
  globalThis.listeners = {};
  globalThis.bleCommand = cmd => cmd === "ble_read" ? pending.promise : { address: "A", services: [] };
  const ble = useBleConnection();
  await ble.connect("A");
  listeners.ble_notification({payload: {char_uuid: ESP_TEST_CHAR_COUNTER, value: [42, 0, 0, 0]}});
  assert.equal(ble.lastCounter.value, 42);
  const read = ble.read("service", "characteristic");
  listeners.ble_disconnected();
  pending.resolve([1, 2, 3]);
  assert.equal(await read, undefined);
  assert.equal(ble.lastCounter.value, null);
  assert.equal(ble.busy.value, false);
  assert.equal(ble.logs.value.filter(l => l.text.startsWith("Read ")).length, 0);
});

function frame(green) {
  const data = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 0; i < data.length; i += 4) data.set([0, green, 0, 255], i);
  return { imageData: { width: 64, height: 64, data }, delayMs: 100 };
}

test("EAF preserves different frames even when the sampled red channel matches", async () => {
  const {bytes} = await encodeFramesToEaf([frame(0), frame(255), frame(255)], {
    encodingMode: "rle", colorDepth: 4, similarThreshold: 0,
  });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.notEqual(view.getUint32(20, true), view.getUint32(28, true));
  assert.equal(view.getUint32(28, true), view.getUint32(36, true));
  assert.equal(probeEafMeta(bytes).frameCount, 3);
});

test("EAF rejects bogus files, truncated tables and incomplete blocks, including legacy containers", async () => {
  const {bytes} = await encodeFramesToEaf([frame(0)], {encodingMode: "rle", colorDepth: 4});
  assert.equal(isEafBytes(new Uint8Array(128)), false);
  for (const input of [bytes, bytes.subarray(4)]) {
    assert.equal(probeEafMeta(input).width, 64);
    assert.throws(() => probeEafMeta(input.subarray(0, -1)));
  }
  const corrupt = Buffer.from(bytes);
  corrupt.writeUInt32LE(0xffffffff, 16 + 8 + 2 + 18);
  assert.throws(() => probeEafMeta(corrupt), /block/);
});
