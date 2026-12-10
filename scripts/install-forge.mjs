#!/usr/bin/env node
/**
 * Downloads the prebuilt MIT-licensed `pengx17/live2d-forge` binary for the current OS/arch
 * into ./bin/live2d-forge (and optionally ensures the demo .k2d model is present).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BIN_DIR = path.join(ROOT, 'bin');
const BIN_PATH = path.join(BIN_DIR, 'live2d-forge');
const VERSION = process.env.LIVE2D_FORGE_VERSION || 'v0.1.0';

function resolveTarget() {
  const { platform, arch } = process;
  if (platform === 'linux' && arch === 'x64') return 'linux-x86_64';
  if (platform === 'linux' && arch === 'arm64') return 'linux-arm64';
  if (platform === 'darwin' && arch === 'arm64') return 'darwin-arm64';
  throw new Error(
    `Unsupported platform/arch for prebuilt live2d-forge: ${platform}/${arch}. ` +
    `Supported: linux-x64, linux-arm64, darwin-arm64. ` +
    `You can build from source (https://github.com/pengx17/live2d-forge) and set LIVE2D_FORGE_BIN in .env.`
  );
}

async function main() {
  if (fs.existsSync(BIN_PATH)) {
    console.log(`[setup] live2d-forge already present at ${BIN_PATH}`);
    return;
  }

  const target = resolveTarget();
  const archiveName = `live2d-forge-${VERSION}-${target}.tar.gz`;
  const url = `https://github.com/pengx17/live2d-forge/releases/download/${VERSION}/${archiveName}`;
  const tmpDir = path.join(ROOT, '.tmp_forge_install');
  const tmpArchive = path.join(tmpDir, archiveName);

  fs.mkdirSync(tmpDir, { recursive: true });
  fs.mkdirSync(BIN_DIR, { recursive: true });

  console.log(`[setup] Downloading ${url} ...`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status} ${res.statusText}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(tmpArchive, buf);

  console.log(`[setup] Extracting ${archiveName} ...`);
  execFileSync('tar', ['-xzf', tmpArchive, '-C', tmpDir], { stdio: 'inherit' });

  const extractedBin = path.join(tmpDir, `live2d-forge-${VERSION}-${target}`, 'live2d-forge');
  if (!fs.existsSync(extractedBin)) {
    throw new Error(`Expected binary not found inside archive: ${extractedBin}`);
  }

  fs.copyFileSync(extractedBin, BIN_PATH);
  fs.chmodSync(BIN_PATH, 0o755);
  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log(`[setup] Installed live2d-forge to ${BIN_PATH}`);
}

main().catch((err) => {
  console.error(`[setup] Error: ${err.message}`);
  process.exit(1);
});
