import type { WavProbeInfo } from "./types";

export interface DecodedWav {
  /** 交错 Float32，范围约 [-1, 1] */
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

const WAVE_FORMAT_PCM = 0x0001;
const WAVE_FORMAT_IEEE_FLOAT = 0x0003;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

// PCM 和 IEEE Float 的 SubFormat GUID 仅前四字节不同。
const guidSuffix = [0, 0, 0x10, 0, 0x80, 0, 0, 0xaa, 0, 0x38, 0x9b, 0x71];

function extensibleSubFormatTag(view: DataView, start: number, size: number): number {
  if (size < 40) return 0;
  const extensionSize = view.getUint16(start + 16, true);
  if (extensionSize < 22 || extensionSize > size - 18) return 0;
  if (!guidSuffix.every((byte, i) => view.getUint8(start + 28 + i) === byte)) return 0;
  return view.getUint32(start + 24, true);
}

function readAscii(view: DataView, offset: number, length: number) {
  let s = "";
  for (let i = 0; i < length; i++) {
    s += String.fromCharCode(view.getUint8(offset + i));
  }
  return s;
}

/** 解析 PCM / IEEE float WAV（含 WAVE_FORMAT_EXTENSIBLE） */
function parseWav(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 12 || readAscii(view, 0, 4) !== "RIFF") {
    throw new Error("NOT_WAV");
  }
  if (readAscii(view, 8, 4) !== "WAVE") {
    throw new Error("NOT_WAV");
  }

  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;


  while (offset + 8 <= view.byteLength) {
    const id = readAscii(view, offset, 4);
    const size = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    // 防止坏 size 导致死循环 / 越界
    if (chunkStart > view.byteLength || chunkStart + size > view.byteLength) {
      if (id === "data" && chunkStart <= view.byteLength) {
        dataOffset = chunkStart;
        dataSize = view.byteLength - chunkStart;
      }
      break;
    }
    if (id === "fmt " && size >= 16) {
      audioFormat = view.getUint16(chunkStart, true);
      if (audioFormat === WAVE_FORMAT_EXTENSIBLE) {
        audioFormat = extensibleSubFormatTag(view, chunkStart, size);
      }
      channels = view.getUint16(chunkStart + 2, true);
      sampleRate = view.getUint32(chunkStart + 4, true);
      bitsPerSample = view.getUint16(chunkStart + 14, true);
    } else if (id === "data") {
      dataOffset = chunkStart;
      dataSize = size;
      // 继续扫完也可以，但 data 后通常结束
      if (audioFormat) {
        break;
      }
    }
    offset = chunkStart + size + (size % 2);
  }

  const isFloat = audioFormat === WAVE_FORMAT_IEEE_FLOAT;
  if (
    dataOffset < 0 ||
    !channels ||
    !sampleRate ||
    (isFloat ? bitsPerSample !== 32 :
      audioFormat !== WAVE_FORMAT_PCM || ![8, 16, 24, 32].includes(bitsPerSample))
  ) {
    throw new Error("UNSUPPORTED_WAV");
  }

  const frameCount = Math.floor(dataSize / ((bitsPerSample / 8) * channels));
  if (!frameCount) throw new Error("UNSUPPORTED_WAV");
  return { dataOffset, frameCount, channels, sampleRate, bitsPerSample, isFloat };
}

export function decodeWav(buffer: ArrayBuffer): DecodedWav {
  const { dataOffset, frameCount, channels, sampleRate, bitsPerSample, isFloat } = parseWav(buffer);
  const view = new DataView(buffer);
  const samples = new Float32Array(frameCount * channels);
  let p = dataOffset;

  for (let i = 0; i < frameCount * channels; i++) {
    if (isFloat) {
      samples[i] = view.getFloat32(p, true);
      p += 4;
    } else if (bitsPerSample === 8) {
      samples[i] = (view.getUint8(p) - 128) / 128;
      p += 1;
    } else if (bitsPerSample === 16) {
      samples[i] = view.getInt16(p, true) / 32768;
      p += 2;
    } else if (bitsPerSample === 24) {
      const b0 = view.getUint8(p);
      const b1 = view.getUint8(p + 1);
      const b2 = view.getUint8(p + 2);
      let n = (b2 << 16) | (b1 << 8) | b0;
      if (n & 0x800000) {
        n |= ~0xffffff;
      }
      samples[i] = n / 8388608;
      p += 3;
    } else if (bitsPerSample === 32 && !isFloat) {
      samples[i] = view.getInt32(p, true) / 2147483648;
      p += 4;
    } else {
      throw new Error("UNSUPPORTED_WAV");
    }
  }

  return { samples, sampleRate, channels, bitsPerSample };
}

export function probeWav(buffer: ArrayBuffer): WavProbeInfo {
  const wav = parseWav(buffer);
  const samplesPerChannel = wav.frameCount;
  return {
    sampleRate: wav.sampleRate,
    channels: wav.channels,
    bitsPerSample: wav.bitsPerSample,
    durationSec: samplesPerChannel / wav.sampleRate,
    samplesPerChannel,
  };
}

/** 线性重采样 + 混音/抽声道，输出交错 Float32 */
export function resampleInterleaved(
  input: Float32Array,
  inRate: number,
  inChannels: number,
  outRate: number,
  outChannels: 1 | 2,
  maxDurationSec: number | null
): Float32Array {
  const inFrames = Math.floor(input.length / inChannels);
  let outFrames = Math.max(1, Math.round((inFrames * outRate) / inRate));
  if (maxDurationSec != null && maxDurationSec > 0) {
    outFrames = Math.min(outFrames, Math.floor(maxDurationSec * outRate));
  }

  const out = new Float32Array(outFrames * outChannels);
  const ratio = inRate / outRate;

  for (let i = 0; i < outFrames; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, inFrames - 1);
    const t = srcPos - i0;

    const readCh = (frame: number, ch: number) => {
      const c = Math.min(ch, inChannels - 1);
      return input[frame * inChannels + c] ?? 0;
    };

    if (outChannels === 1) {
      let s0 = 0;
      let s1 = 0;
      for (let c = 0; c < inChannels; c++) {
        s0 += readCh(i0, c);
        s1 += readCh(i1, c);
      }
      s0 /= inChannels;
      s1 /= inChannels;
      out[i] = s0 + (s1 - s0) * t;
    } else {
      for (let c = 0; c < 2; c++) {
        const a = readCh(i0, c);
        const b = readCh(i1, c);
        out[i * 2 + c] = a + (b - a) * t;
      }
    }
  }

  return out;
}

/** Float32 → Int16，按目标位深做量化台阶（再落到 16-bit PCM 供 Opus） */
export function floatToInt16(
  samples: Float32Array,
  bitDepth: 16 | 24 | 32
): Int16Array {
  const out = new Int16Array(samples.length);
  const levels =
    bitDepth === 16 ? 32768 : bitDepth === 24 ? 8388608 : 2147483648;

  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const quantized = Math.round(x * (levels - 1)) / (levels - 1);
    out[i] = Math.max(-32768, Math.min(32767, Math.round(quantized * 32767)));
  }
  return out;
}
