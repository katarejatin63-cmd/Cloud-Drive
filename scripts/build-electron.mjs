import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';

const rootDir = path.resolve(import.meta.dirname, '..');
const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');

const tscRes = spawnSync(process.execPath, [tscBin, '-p', 'tsconfig.electron.json'], {
  cwd: rootDir,
  stdio: 'inherit',
});

if (tscRes.status !== 0) {
  process.exit(tscRes.status ?? 1);
}

await build({
  entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
  outfile: path.join(rootDir, 'dist-electron', 'electron', 'preload.js'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: false,
});
