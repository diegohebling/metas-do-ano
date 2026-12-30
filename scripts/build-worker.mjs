// Builds dist-worker/worker.js: worker/index.js with the Vite dist assets
// embedded, ready to upload to Cloudflare Workers (free tier).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const assets = {};
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else {
      const urlPath = '/' + path.relative(dist, p).split(path.sep).join('/');
      assets[urlPath] = {
        type: types[path.extname(p)] || 'application/octet-stream',
        body: fs.readFileSync(p, 'utf8'),
      };
    }
  }
};
walk(dist);
const src = fs.readFileSync(path.join(root, 'worker/index.js'), 'utf8');
const gz = zlib.gzipSync(JSON.stringify(assets)).toString('base64');
const out = src.replace('__ASSETS_GZ__', gz);
fs.mkdirSync(path.join(root, 'dist-worker'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist-worker/worker.js'), out);
console.log('dist-worker/worker.js', out.length, 'bytes, assets:', Object.keys(assets));
