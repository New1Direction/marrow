// Pinned Blood Browser release manifest + SHA-256 verifier.
// Used by MCP reply-size, 50-agent concurrency/fault-isolation, 15-task autonomous agent race,
// and 10-live-site autonomous agent race benchmarks so every run is reproducible.
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

export const BLOOD_BROWSER_LATEST = 'v0.1.14';

export const BLOOD_BROWSER_RELEASES = Object.freeze({
  'v0.1.14': Object.freeze({
    tag: 'v0.1.14',
    version: '0.1.14',
    repo: 'context-dot-dev/blood-browser',
    assets: Object.freeze({
      'darwin-arm64': Object.freeze({
        file: 'blood-browser-macos-arm64.gz',
        gzSha256: '3b7034b0e16f6c9f7e8e8435f79a1896b282276b3d7fa11f0331a3e1addcfe70',
        binSha256: '9bc5de89aa49ea70b0384038dcc4b0a37ec0f2f9f2b6380aa913bf1f5ee49e9a',
      }),
      'linux-arm64': Object.freeze({
        file: 'blood-browser-linux-arm64.gz',
        gzSha256: 'f3b0df5dc4b78b1e15170cfdef8dfdad90ca0632b6ed51c59e82dc6a634d992d',
        binSha256: '',
      }),
      'linux-x64': Object.freeze({
        file: 'blood-browser-linux-x64.gz',
        gzSha256: '415e7da0b603b87ada0b6d73ee000b3125f3924b2be27360ba12cc6a5bdd13cd',
        binSha256: '',
      }),
    }),
  }),
  'v0.1.13': Object.freeze({
    tag: 'v0.1.13',
    version: '0.1.13',
    repo: 'context-dot-dev/blood-browser',
    assets: Object.freeze({
      'darwin-arm64': Object.freeze({
        file: 'blood-browser-macos-arm64.gz',
        gzSha256: '6674566a99cc9cb6281ff1d41730f16f9cdbfd57c659cea3025d3b0fd34c5c8e',
        binSha256: 'abc9d36c7c8b5c6660876173fe86840939603671f94dc669e919f367f98d4dc2',
      }),
      'linux-arm64': Object.freeze({
        file: 'blood-browser-linux-arm64.gz',
        gzSha256: '7804af563b09da58992111608d8c2871d61df9f36f351097b1ca785eee4693c9',
        binSha256: '',
      }),
      'linux-x64': Object.freeze({
        file: 'blood-browser-linux-x64.gz',
        gzSha256: '9ea35971e51934b295c6e6e6606f6ca60de7f0338057a55712b70b9045dd4727',
        binSha256: '',
      }),
    }),
  }),
});

export function fileSha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function hostPlatformKey() {
  const plat = os.platform();
  const arch = os.arch();
  if (plat === 'darwin' && arch === 'arm64') return 'darwin-arm64';
  if (plat === 'linux' && arch === 'arm64') return 'linux-arm64';
  if (plat === 'linux' && arch === 'x64') return 'linux-x64';
  throw new Error(`Unsupported platform for pinned Blood Browser release: ${plat}/${arch}`);
}

export function ensureBloodBrowser({ tag = BLOOD_BROWSER_LATEST, explicitPath = '' } = {}) {
  const rel = BLOOD_BROWSER_RELEASES[tag];
  if (!rel) throw new Error(`Unpinned Blood Browser tag: ${tag}`);
  const platKey = hostPlatformKey();
  const asset = rel.assets[platKey];
  if (!asset) throw new Error(`No pinned Blood Browser ${tag} asset for ${platKey}`);

  const cacheDir = path.join(os.homedir(), '.cache', 'marrow-blood-browser', tag);
  const binPath = explicitPath ? path.resolve(explicitPath) : path.join(cacheDir, 'blood-browser');
  const gzPath = path.join(cacheDir, asset.file);
  const releaseUrl = `https://github.com/${rel.repo}/releases/download/${tag}/${asset.file}`;

  if (!fs.existsSync(binPath)) {
    fs.mkdirSync(cacheDir, { recursive: true });
    if (!fs.existsSync(gzPath)) {
      execFileSync('curl', ['-fsSL', releaseUrl, '-o', gzPath], { stdio: 'inherit', timeout: 120000 });
    }
    const gotGz = fileSha256(gzPath);
    if (gotGz !== asset.gzSha256) {
      fs.rmSync(gzPath, { force: true });
      throw new Error(`Blood Browser ${tag} archive SHA-256 mismatch: got ${gotGz}, expected ${asset.gzSha256}`);
    }
    const raw = zlib.gunzipSync(fs.readFileSync(gzPath));
    fs.writeFileSync(binPath, raw);
    fs.chmodSync(binPath, 0o755);
  }

  // Verify pinned uncompressed hash when known, or verify cached archive hash.
  const binHash = fileSha256(binPath);
  if (asset.binSha256 && binHash !== asset.binSha256) {
    throw new Error(`Blood Browser ${tag} binary SHA-256 mismatch at ${binPath}: got ${binHash}, expected ${asset.binSha256}`);
  }
  if (!asset.binSha256 && fs.existsSync(gzPath)) {
    const gotGz = fileSha256(gzPath);
    if (gotGz !== asset.gzSha256) {
      throw new Error(`Blood Browser ${tag} cached archive SHA-256 mismatch: got ${gotGz}, expected ${asset.gzSha256}`);
    }
  }

  const versionOut = execFileSync(binPath, ['--version'], { encoding: 'utf8', timeout: 10000 }).trim();
  if (!versionOut.includes(rel.version)) {
    throw new Error(`Blood Browser binary at ${binPath} reported "${versionOut}", expected ${rel.version}`);
  }

  return {
    tag,
    version: versionOut,
    binPath,
    releaseUrl,
    platform: platKey,
    archiveSha256: asset.gzSha256,
    binarySha256: binHash,
  };
}
