import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const backendRoot = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(backendRoot, 'package.json'), 'utf8'));

// Bundle workspace TypeScript packages (`@atlas/shared`) inline while keeping npm deps external.
const externalDeps = Object.keys(pkg.dependencies ?? {}).filter((dep) => dep !== '@atlas/shared');

await build({
  absWorkingDir: backendRoot,
  entryPoints: { server: 'src/server.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external: externalDeps,
});
