import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MAX_GZIP_BYTES = 100 * 1024; // 100 kB gzip budget
const assetsDir = path.resolve(import.meta.dirname, '../dist/assets');

const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
let totalGzip = 0;

for (const file of jsFiles) {
  const buf = fs.readFileSync(path.join(assetsDir, file));
  totalGzip += zlib.gzipSync(buf).length;
}

const kb = (totalGzip / 1024).toFixed(2);
if (totalGzip > MAX_GZIP_BYTES) {
  console.error(`Bundle budget exceeded: ${kb} kB gzip > 100 kB gzip`);
  process.exit(1);
}
console.log(`Bundle budget OK: ${kb} kB gzip (limit: 100 kB)`);
