import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSizeParam } from "../src/utils/partitionBin.ts";

test("partition offsets must fit in a u32 and consume the entire input", () => {
  assert.equal(parseSizeParam("0xffffffff"), 4294967295);
  assert.equal(parseSizeParam("32KB"), 32768);
  assert.equal(parseSizeParam("0x10K"), 16384);
  assert.equal(parseSizeParam("1m"), 1048576);
  for (const input of ["-1", "12abc", "4096M", "0x100000000", "1.5K"]) {
    assert.ok(Number.isNaN(parseSizeParam(input)), input);
  }
});
