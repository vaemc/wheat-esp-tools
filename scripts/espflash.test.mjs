import assert from "node:assert/strict";
import { test } from "node:test";
import { registerHooks } from "node:module";

const mocks = new Map([
  ["@tauri-apps/api/event", "export const listen = (...args) => globalThis.mockListen(...args)"],
  ["@/bus/terminal", "export function writeln() {}"],
  ["@/locales/i18n", "export default {}"],
  ["@/utils/terminalLog", "export function espflashLogLevel() {}"],
]);
const hooks = registerHooks({
  resolve(id, context, next) {
    if (!mocks.has(id)) return next(id, context);
    return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(mocks.get(id)) };
  },
});
const events = await import("../src/utils/espflash/events.ts");
hooks.deregister();

test("failed setup releases partial subscriptions and retries only once", async (t) => {
  let calls = 0;
  let stops = 0;
  globalThis.mockListen = async () => {
    if (++calls === 2) throw new Error("offline");
    return () => stops++;
  };
  t.after(() => {
    events.disposeEspflashListeners();
    delete globalThis.mockListen;
  });
  await assert.rejects(events.ensureEspflashListeners(), /offline/);
  assert.equal(stops, 1);
  await Promise.all([events.ensureEspflashListeners(), events.ensureEspflashListeners()]);
  assert.equal(calls, 4);
  events.disposeEspflashListeners();
  assert.equal(stops, 3);
  const pending = events.ensureEspflashListeners();
  events.disposeEspflashListeners();
  await assert.rejects(pending, /DISPOSED/);
  assert.equal(stops, 4);
});
