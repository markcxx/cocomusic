import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, open, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ConverterStatus } from '../../lib/download-quality';
import { CatalogError } from '../music/errors';
import { dataDir } from './store';

// Only the single-thread ESM build. Sizes and checksums are from the published
// @ffmpeg/core tarball. The renderer cannot supply URLs, hashes or destinations.
const VERSION = '0.13.0';
const files = [
  { name: 'LICENSE', remote: 'LICENSE', bytes: 1066, sha256: '3e123e29517d76504ffce77b3f8e2ccffd4712493f27694b0aba3e376676459f' },
  { name: 'ffmpeg-core.mjs', remote: 'dist/esm/ffmpeg-core.js', bytes: 114239, sha256: '3768cf6956aed622263e073851e8fbda70fc18edf6b4daa66d04ae55ed262b5f' },
  { name: 'ffmpeg-core.wasm', remote: 'dist/esm/ffmpeg-core.wasm', bytes: 34716119, sha256: '835a6df221f059011db44c2d3a77bdfc3028518e505e9deb05c380ccc6fd5996' },
];
const total = files.reduce((sum, file) => sum + file.bytes, 0);
const directory = () => path.join(dataDir(), 'components', `ffmpeg-${VERSION}`);
let installing: { controller: AbortController; done: Promise<void>; received: number } | undefined;
let verified = '';

async function installed() {
  const dir = directory();
  try {
    const stats = await Promise.all(files.map(file => stat(path.join(dir, file.name))));
    if (stats.some((info, i) => !info.isFile() || info.size !== files[i].bytes)) return false;
    const key = JSON.stringify([dir, ...stats.map(info => [info.ino, info.mtimeMs, info.ctimeMs])]);
    if (verified === key) return true;
    for (const file of files) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path.join(dir, file.name))) hash.update(chunk);
      if (hash.digest('hex') !== file.sha256) return false;
    }
    verified = key;
    return true;
  } catch { return false; }
}

export async function converterStatus(): Promise<ConverterStatus> {
  if (installing) return { state: 'installing', percent: Math.min(99, Math.floor(installing.received * 100 / total)) };
  return { state: await installed() ? 'ready' : 'missing' };
}

/** No network access here. Installation requires a separate, explicit request. */
export async function converterPaths() {
  if (!await installed()) throw new Error('请先在「设置 → 下载」安装音频转码组件，或选择原始格式');
  return { coreURL: path.join(directory(), 'ffmpeg-core.mjs'), wasmURL: path.join(directory(), 'ffmpeg-core.wasm') };
}

async function downloadFile(file: typeof files[number], target: string, signal: AbortSignal) {
  const before = installing?.received ?? 0;
  for (const host of ['https://cdn.jsdelivr.net/npm', 'https://unpkg.com']) {
    signal.throwIfAborted();
    if (installing) installing.received = before;
    try {
      const response = await fetch(`${host}/@ffmpeg/core@${VERSION}/${file.remote}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), redirect: 'error', cache: 'no-store',
      });
      if (!response.ok || !response.body) { await response.body?.cancel(); continue; }
      const handle = await open(target, 'w', 0o600);
      const reader = response.body.getReader();
      try {
        const hash = createHash('sha256');
        let size = 0;
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          signal.throwIfAborted();
          size += chunk.length;
          if (size > file.bytes) break;
          hash.update(chunk);
          await handle.writeFile(chunk);
          if (installing) installing.received = before + size;
        }
        if (size === file.bytes && hash.digest('hex') === file.sha256) return;
      } finally {
        await reader.cancel().catch(() => undefined);
        await handle.close();
      }
    } catch { signal.throwIfAborted(); }
  }
  throw new CatalogError('转码组件下载或校验失败，请检查网络后重试');
}

async function install(signal: AbortSignal) {
  if (await installed()) return;
  const dir = directory();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(path.join(dir, '.install-'));
  try {
    for (const file of files) await downloadFile(file, path.join(staging, file.name), signal);
    signal.throwIfAborted();
    for (const file of files) await rename(path.join(staging, file.name), path.join(dir, file.name));
    verified = '';
  } finally { await rm(staging, { recursive: true, force: true, maxRetries: 3 }); }
}

export function installConverter() {
  if (!installing) {
    const controller = new AbortController();
    const done = install(controller.signal).catch(error => {
      if (error instanceof CatalogError) throw error;
      throw new CatalogError('无法安装转码组件，请检查磁盘空间和目录权限后重试');
    }).finally(() => { installing = undefined; });
    installing = { controller, done, received: 0 };
  }
  return installing.done;
}

export function cancelConverterInstall() {
  installing?.controller.abort(new CatalogError('已取消安装转码组件', 409));
}

export async function removeConverter() {
  if (installing) throw new CatalogError('请先取消正在进行的安装', 409);
  verified = '';
  for (const file of files) await rm(path.join(directory(), file.name), { force: true });
}
