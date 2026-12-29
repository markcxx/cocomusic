// `next build` (output: 'standalone') omits static assets from .next/standalone;
// copy them next to server.js so the packaged server is self-contained.
import { cpSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const standalone = path.join(root, '.next', 'standalone');
if (!existsSync(path.join(standalone, 'server.js'))) throw new Error(`Standalone server not found in ${standalone}`);

// Turbopack's dynamic import may point to an absolute junction in the checkout.
// Keep the hashed specifier, but resolve the worker from the standalone tree.
const aliases = path.join(standalone, '.next', 'node_modules', '@ffmpeg');
if (existsSync(aliases)) {
  for (const entry of readdirSync(aliases, { withFileTypes: true })) {
    if (!entry.isSymbolicLink() || !/^ffmpeg-[a-f0-9]+$/.test(entry.name)) continue;
    const alias = path.join(aliases, entry.name);
    unlinkSync(alias);
    cpSync(path.join(standalone, 'node_modules', '@ffmpeg', 'ffmpeg'), alias, { recursive: true });
  }
}

cpSync(path.join(root, '.next', 'static'), path.join(standalone, '.next', 'static'), { recursive: true });
cpSync(path.join(root, 'public'), path.join(standalone, 'public'), { recursive: true });
console.log('Prepared standalone server in', path.relative(root, standalone));
