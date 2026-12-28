import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { emit, TauriEvent } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

const caps = new URL("../src-tauri/capabilities/", import.meta.url);
const permissions = readdirSync(caps)
  .filter(name => name.endsWith(".json"))
  .map(name => JSON.parse(readFileSync(new URL(name, caps), "utf8")))
  .filter(cap => cap.windows.includes("quick-flash"))
  .flatMap(cap => cap.permissions);

function element() {
  return {
    children: [], classList: { toggle() {} }, focus() {}, scrollIntoView() {},
    style: {}, addEventListener() {}, querySelector: element,
    appendChild(child) { this.children.push(child); },
  };
}

// Exercise the installed Tauri window API, including its implicit destroy() after close-requested.
async function launch(t, write) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const elements = new Map();
  let keydown;
  globalThis.window = {
    crypto, setTimeout, clearTimeout, setInterval() {},
    addEventListener(name, handler) { if (name === "keydown") keydown = handler; },
  };
  globalThis.document = {
    documentElement: {}, querySelectorAll: () => [], createElement: element,
    getElementById(id) { elements.set(id, element()); return elements.get(id); },
  };
  mockWindows("quick-flash");
  mockIPC(async (cmd, args) => {
    if (cmd === "quick_flash_get_bin") return "app.bin";
    if (cmd === "get_serial_port_details") return [{ portName: "COM1" }];
    if (cmd === "espflash_write_flash") return write(args.args.jobId);
    calls.push([cmd, args]);
    if (cmd === "plugin:window|close") await emit(TauriEvent.WINDOW_CLOSE_REQUESTED);
  }, { shouldMockEvents: true });
  const mocks = {
    "@/locales/i18n": "export default {global:{t: key=>key, locale:{value:'zh'}}}",
    "@/utils/espflash/events": "export const formatEspflashMessage = key=>'espflash.msg.'+key, formatEspflashErrorDetail = s=>s",
  };
  const hooks = registerHooks({
    resolve(id, context, next) {
      if (!(id in mocks)) return next(id, context);
      return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks[id]) };
    },
  });
  t.after(() => {
    hooks.deregister();
    clearMocks();
    delete globalThis.window;
    delete globalThis.document;
  });
  await import("../src/quick-flash/main.ts?" + encodeURIComponent(t.name));
  await settle();
  return { calls, elements, key: key => keydown({ key, preventDefault() {} }) };
}

test("Quick Flash closes after three seconds with only one completion log", async t => {
  const { calls, elements, key } = await launch(t, jobId =>
    emit("espflash_log", { jobId, messageKey: "writeDone" }));
  key("Enter");
  await settle();
  t.mock.timers.tick(2999);
  assert.equal(calls.length, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(calls.map(([cmd]) => cmd), ["plugin:window|close", "plugin:window|destroy"]);
  assert.ok(permissions.includes("core:window:allow-close"));
  assert.ok(permissions.includes("core:window:allow-destroy"));
  const log = elements.get("log").children;
  assert.equal(log.filter(line => line.textContent === "espflash.msg.writeDone").length, 1);
});

test("title bar close cancels the pending timer", async t => {
  const { calls, key } = await launch(t, () => {});
  key("Enter");
  await settle();
  await emit(TauriEvent.WINDOW_CLOSE_REQUESTED);
  t.mock.timers.tick(3000);
  await settle();
  assert.deepEqual(calls, [["plugin:window|destroy", { label: "quick-flash" }]]);
});

test("loading a new file during the countdown keeps the window open", async t => {
  const { calls, elements, key } = await launch(t, () => {});
  key("Enter");
  await settle();
  t.mock.timers.tick(2000);
  await emit("quick-flash-bin", "next.bin");
  t.mock.timers.tick(3000);
  await settle();
  assert.equal(elements.get("fileName").textContent, "next.bin");
  assert.deepEqual(calls, []);
});

test("a failed write stays open for retry", async t => {
  const { calls, elements, key } = await launch(t, () => { throw new Error("failed"); });
  key("Enter");
  await settle();
  t.mock.timers.tick(3000);
  await settle();
  assert.equal(elements.get("status").textContent, "failed");
  assert.deepEqual(calls, []);
});

test("Escape during a write requests cancellation once before destroying the window", async t => {
  let active;
  const { calls, key } = await launch(t, jobId => {
    active = jobId;
    return new Promise(() => {});
  });
  key("Enter");
  key("Escape");
  await settle();
  assert.ok(active);
  assert.deepEqual(calls.filter(([cmd]) => cmd !== "plugin:window|close"), [
    ["espflash_cancel", { jobId: active }],
    ["plugin:window|destroy", { label: "quick-flash" }],
  ]);
});
