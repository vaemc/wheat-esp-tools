import assert from "node:assert/strict";
import { test } from "node:test";
import { addressFromFile, validAddress, flashLayout } from "../src/views/tools/flash/firmwareInput.ts";

test("firmware addresses come from the file, never parent folders", () => {
  assert.equal(addressFromFile("C:\\0x1000\\app_0x20000.bin"), "0x20000");
  assert.equal(addressFromFile("/backup_0x4000/app.bin"), "");
  assert.equal(addressFromFile("app_0x12xy.bin"), "");
  assert.equal(addressFromFile("app_0x1000_0x2000.bin"), "");
});

test("flash accepts only complete unsigned 32-bit addresses", () => {
  for (const value of ["0", " 0XABCD ", "32K", "1MB", "4294967295"]) {
    assert.equal(validAddress(value), true, value);
  }
  for (const value of ["", " ", "0x", "-1", "1.5", "0x12m", "0x100000000", "4096M"]) {
    assert.equal(validAddress(value), false, value);
  }
});

test("flash layout uses exact selected sizes, stable file colors and known capacity", () => {
  const files = [
    { check: true, address: "0x10000", bytes: 972820, path: "app.bin" },
    { check: false, address: "", path: "skipped.bin" },
    { check: true, address: "0", bytes: 21232, path: "bootloader.bin" },
  ];
  const layout = flashLayout(files, "4MB");
  assert.equal(layout.capacity, 4194304);
  assert.equal(layout.total, 994052);
  assert.deepEqual(layout.segments.map((item) => item.index), [2, 0]);
  assert.equal(flashLayout(files, "").limit, 65536 + 972820);
  assert.equal(flashLayout(files, "512 KB").error, "espflash.err.offsetOob");
});

test("flash layout rejects overlapping padded data, invalid offsets and unknown sizes", () => {
  const head = { check: true, path: "a.bin", address: "0x0", bytes: 9 };
  const tail = { ...head, address: "10", path: "b.bin" };
  assert.equal(flashLayout([head, tail], "").error, "espflash.err.segmentOverlap");
  assert.equal(flashLayout([{ ...head, bytes: undefined }], "").error, "workspace.missingSize");
  assert.equal(flashLayout([{ ...head, address: "" }], "").error, "workspace.invalid");
  assert.equal(flashLayout([], "").error, "flash.dialog.selectOneFirmware");
});
