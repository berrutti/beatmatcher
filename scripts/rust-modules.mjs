import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const OUT_DIR = 'dist/rust-modules';
const CRATES = [
  { name: 'beatmatcher', manifest: 'src-tauri/Cargo.toml' },
  { name: 'session-core', manifest: 'session-core/Cargo.toml' }
];
// Modules only: functions, types and uses would bury the module edges this graph is for.
const FILTERS = [
  '--no-externs',
  '--no-fns',
  '--no-sysroot',
  '--no-traits',
  '--no-types',
  '--no-uses'
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const crate of CRATES) {
  const graph = spawnSync(
    'cargo',
    ['modules', 'dependencies', '--manifest-path', crate.manifest, '--lib', ...FILTERS],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
  if (graph.status !== 0) {
    fail(graph.stderr || 'cargo modules failed. Install it with: cargo install cargo-modules');
  }
  const out = `${OUT_DIR}/${crate.name}.svg`;
  const svg = spawnSync('dot', ['-Tsvg', '-o', out], { input: graph.stdout, encoding: 'utf8' });
  if (svg.status !== 0)
    fail(svg.stderr || 'dot failed. Install Graphviz with: brew install graphviz');
  console.log(out);
}
