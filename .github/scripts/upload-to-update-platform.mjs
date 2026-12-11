#!/usr/bin/env node
/**
 * 将当前平台的 updater 产物推送到 Wheat Update Platform（可选）。
 * 未配置 UPDATE_PLATFORM_BASE_URL / UPDATE_PLATFORM_DEPLOY_TOKEN 时跳过。
 *
 * Usage:
 *   APP_SLUG=wheat-esp-tools \
 *   UPDATE_PLATFORM_BASE_URL=https://update.example.com \
 *   UPDATE_PLATFORM_DEPLOY_TOKEN=xxx \
 *   node .github/scripts/upload-to-update-platform.mjs <version>
 *
 * 可选环境变量：
 *   UPDATE_UPLOAD_TIMEOUT_SEC   单次上传最长秒数（默认 1800）
 *   UPDATE_UPLOAD_RETRIES       失败重试次数（默认 3）
 *   UPDATE_UPLOAD_REMOTE_BYTES  超过该大小改为传 source_url，由更新平台服务器拉取落盘（默认 20MB）
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, platform as osPlatform } from "node:os";
import { basename, dirname, join } from "node:path";

const version = process.argv[2];
const slug = process.env.APP_SLUG || "wheat-esp-tools";
const baseUrl = (process.env.UPDATE_PLATFORM_BASE_URL || "").replace(/\/+$/, "");
const token = process.env.UPDATE_PLATFORM_DEPLOY_TOKEN || "";
const metaPath = ".github/updater-platform.json";
const assetListPath = ".github/release-assets.txt";
const uploadTimeoutSec = Number(process.env.UPDATE_UPLOAD_TIMEOUT_SEC || 1800);
const maxAttempts = Math.max(1, Number(process.env.UPDATE_UPLOAD_RETRIES || 3));
const remoteThreshold = Number(
  process.env.UPDATE_UPLOAD_REMOTE_BYTES || 20 * 1024 * 1024
);

if (!version) {
  console.error("Usage: node upload-to-update-platform.mjs <version>");
  process.exit(1);
}

if (!baseUrl || !token) {
  console.log(
    "Skip Wheat Update Platform upload (UPDATE_PLATFORM_BASE_URL / UPDATE_PLATFORM_DEPLOY_TOKEN not set)."
  );
  process.exit(0);
}

if (!existsSync(metaPath) || !existsSync(assetListPath)) {
  console.error("Missing updater-platform.json or release-assets.txt");
  process.exit(1);
}

const metaRaw = readFileSync(metaPath, "utf8").trim();
if (!metaRaw) {
  console.error("updater-platform.json is empty");
  process.exit(1);
}

const meta = JSON.parse(metaRaw);
if (!meta.platform || !meta.url || !meta.signature) {
  console.error("Invalid updater-platform.json:", meta);
  process.exit(1);
}

const filename = basename(new URL(meta.url).pathname);
const assets = readFileSync(assetListPath, "utf8")
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean);

let filePath = assets.find((p) => basename(p) === filename && !p.endsWith(".sig"));
if (!filePath) {
  const sibling = assets.find((p) => !p.endsWith(".sig"));
  if (sibling) {
    const candidate = join(dirname(sibling), filename);
    if (existsSync(candidate)) {
      filePath = candidate;
    }
  }
}

if (!filePath || !existsSync(filePath)) {
  console.error(`Updater asset not found locally: ${filename}`);
  console.error("Assets:", assets);
  process.exit(1);
}

const sigPath = existsSync(`${filePath}.sig`)
  ? `${filePath}.sig`
  : assets.find((p) => basename(p) === `${filename}.sig`);

if (!sigPath || !existsSync(sigPath)) {
  console.error(`Signature file not found for ${filename}`);
  process.exit(1);
}

const signature = readFileSync(sigPath, "utf8");
const endpoint = `${baseUrl}/api/ci/${encodeURIComponent(slug)}/releases/${encodeURIComponent(version)}/assets`;
const fileBytes = statSync(filePath).size;
const useRemoteUrl =
  fileBytes >= remoteThreshold &&
  (meta.url.startsWith("https://") || meta.url.startsWith("http://"));

console.log(
  useRemoteUrl
    ? `Requesting server-side fetch of ${filename} (${fileBytes} bytes) -> ${endpoint}`
    : `Uploading ${filename} (${fileBytes} bytes) -> ${endpoint}`
);
console.log(`  platform=${meta.platform}`);
console.log(
  `  mode=${useRemoteUrl ? "server_fetch" : "file_upload"} timeout=${uploadTimeoutSec}s retries=${maxAttempts}`
);
if (useRemoteUrl) {
  console.log(`  source_url=${meta.url}`);
  console.log("  file will be stored on Update Platform (/files/...), not linked to GitHub");
}

function uploadOnce() {
  const curlBin = osPlatform() === "win32" ? "curl.exe" : "curl";
  const tmp = mkdtempSync(join(tmpdir(), "wheat-upd-"));
  const sigFile = join(tmp, "signature.txt");
  const bodyFile = join(tmp, "response-body.txt");
  const curlPath = (p) => p.replace(/\\/g, "/");

  try {
    writeFileSync(sigFile, signature, "utf8");
    // 服务器拉取 GitHub→本机落盘可能较久，给足 max-time。
    const maxTimeSec = useRemoteUrl
      ? Math.max(uploadTimeoutSec, 1800)
      : uploadTimeoutSec;
    const args = [
      "-sS",
      "--http1.1",
      "-X",
      "POST",
      "--connect-timeout",
      "60",
      "--max-time",
      String(maxTimeSec),
      "-H",
      `Authorization: Bearer ${token}`,
      "-F",
      `platform=${meta.platform}`,
      "-F",
      `signature=<${curlPath(sigFile)};type=text/plain`,
      "-F",
      `filename=${filename}`,
    ];

    if (useRemoteUrl) {
      args.push("-F", `source_url=${meta.url}`);
    } else {
      args.push(
        "-F",
        `file=@${curlPath(filePath)};type=application/octet-stream;filename=${filename}`
      );
    }

    args.push("-o", curlPath(bodyFile), "-w", "%{http_code}", endpoint);

    const result = spawnSync(curlBin, args, {
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
    });

    if (result.error) {
      return { ok: false, error: result.error.message, status: 0, data: null };
    }

    const status = Number((result.stdout || "").trim());
    const text = existsSync(bodyFile) ? readFileSync(bodyFile, "utf8") : "";
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }

    if (result.status !== 0 && !status) {
      return {
        ok: false,
        error: result.stderr?.trim() || `curl exit ${result.status}`,
        status: 0,
        data,
      };
    }

    if (!Number.isFinite(status) || status < 200 || status >= 300) {
      return {
        ok: false,
        error: result.stderr?.trim() || `HTTP ${status}`,
        status,
        data,
      };
    }

    return { ok: true, status, data };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function sleepSync(ms) {
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, ms);
}

let last;
for (let attempt = 1; attempt <= maxAttempts; attempt++) {
  if (attempt > 1) {
    const delayMs = Math.min(60_000, 5_000 * 2 ** (attempt - 2));
    console.log(`Retry ${attempt}/${maxAttempts} after ${delayMs}ms...`);
    sleepSync(delayMs);
  } else {
    console.log(`Attempt ${attempt}/${maxAttempts}...`);
  }

  last = uploadOnce();
  if (last.ok) {
    console.log("Uploaded to Wheat Update Platform:", last.data);
    process.exit(0);
  }

  console.error(`Upload attempt ${attempt} failed:`, last.status || "", last.error, last.data);
}

console.error("Upload failed after retries:", last?.status, last?.data || last?.error);
process.exit(1);
