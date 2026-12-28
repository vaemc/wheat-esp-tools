import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeWav, probeWav } from "../src/utils/audio/ogg/wav.ts";

function wave(format, bits, size = 16) {
  const bytes = Buffer.alloc(28 + size + 4);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(size, 16);
  bytes.writeUInt16LE(format, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(8000 * bits / 8, 28);
  bytes.writeUInt16LE(bits / 8, 32);
  bytes.writeUInt16LE(bits, 34);
  bytes.write("data", 20 + size);
  bytes.writeUInt32LE(4, 24 + size);
  return bytes;
}

test("PCM and float use matching frame counts and sample formats", () => {
  const pcm = wave(1, 16);
  pcm.writeInt16LE(-16384, 44);
  assert.equal(probeWav(pcm.buffer).samplesPerChannel, 2);
  assert.deepEqual([...decodeWav(pcm.buffer).samples], [-0.5, 0]);
  const float = wave(3, 32);
  float.writeFloatLE(0.25, 44);
  assert.deepEqual([...decodeWav(float.buffer).samples], [0.25]);
});

test("reject invalid float depths and truncated extensible headers", () => {
  const short = wave(0xfffe, 16);
  short.writeUInt16LE(1, 44);
  for (const bytes of [short, wave(3, 16), wave(3, 24)]) {
    for (const parse of [probeWav, decodeWav]) {
      assert.throws(() => parse(bytes.buffer), /UNSUPPORTED_WAV/);
    }
  }
});

test("extensible PCM requires a complete matching GUID", () => {
  const bytes = wave(0xfffe, 16, 40);
  bytes.writeUInt16LE(22, 36);
  bytes.writeUInt16LE(16, 38);
  bytes.write("0100000000001000800000aa00389b71", 44, "hex");
  assert.equal(decodeWav(bytes.buffer).samples.length, 2);
  bytes[59] = 0;
  assert.throws(() => probeWav(bytes.buffer), /UNSUPPORTED_WAV/);
});
