import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { format, resolveConfig } from 'prettier';
import { createServer } from 'vite';

// Every release is captured at one size, so the history lines up frame for frame.
const VIEWPORT = { width: 1440, height: 900 };
const SCALE = 2;
// The window macOS draws around the app, so a capture reads as the app and not a web page.
const TITLE_BAR = 28;
const CORNER_RADIUS = 12;
// Room for the shadow, which a window capture on macOS keeps around the frame.
const SHADOW_MARGIN = 56;
const FRAMED = {
  width: VIEWPORT.width + 2 * SHADOW_MARGIN,
  height: VIEWPORT.height + TITLE_BAR + 2 * SHADOW_MARGIN
};
const STAGE_TIMEOUT_MINUTES = 3;
const STAGING_SUFFIX = '.partial';

// Enough to fill the library panel at this viewport.
const LIBRARY_ROWS = 12;

const USAGE = 'Usage: yarn screenshots --tracks <folder> [--library <folder>] [--version <x.y.z>]';

function fail(message) {
  console.error(`[screenshots] ${message}`);
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) fail(`${command} ${args.join(' ')} failed`);
}

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    return fail(
      'Playwright is missing. Run: yarn add -D playwright && yarn playwright install webkit'
    );
  }
}

function analyse(folder, outDir, limit) {
  run('cargo', [
    'run',
    '--release',
    '--manifest-path',
    'src-tauri/Cargo.toml',
    '--bin',
    'screenshot_fixtures',
    '--',
    folder,
    outDir,
    ...(limit === undefined ? [] : [String(limit)])
  ]);
}

function folderArgument(raw) {
  const folder = resolve(raw);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) fail(`not a folder: ${folder}`);
  return folder;
}

function fraction(value) {
  return Math.round(value * 10000) / 10000;
}

function regionFractions(regions) {
  return Object.fromEntries(
    Object.entries(regions).map(([key, rect]) => [
      key,
      [
        fraction((SHADOW_MARGIN + rect.x) / FRAMED.width),
        fraction((SHADOW_MARGIN + TITLE_BAR + rect.y) / FRAMED.height),
        fraction(rect.width / FRAMED.width),
        fraction(rect.height / FRAMED.height)
      ]
    ])
  );
}

function frameHtml(contentBase64, title) {
  const light = (color) =>
    `<span style="width:12px;height:12px;border-radius:50%;background:${color};box-shadow:inset 0 0 0 0.5px rgba(0,0,0,0.25)"></span>`;
  return `<!doctype html>
<html><body style="margin:0;background:transparent">
<div style="position:absolute;left:${SHADOW_MARGIN}px;top:${SHADOW_MARGIN}px;width:${VIEWPORT.width}px;border-radius:${CORNER_RADIUS}px;overflow:hidden;background:#0a0a0a;box-shadow:0 24px 64px rgba(0,0,0,0.55),0 0 0 1px rgba(255,255,255,0.1)">
  <div style="height:${TITLE_BAR}px;display:flex;align-items:center;gap:8px;padding:0 14px;background:#262626;border-bottom:1px solid #000;box-sizing:border-box">
    ${light('#ff5f57')}${light('#febc2e')}${light('#28c840')}
    <span style="margin-left:12px;color:#d9d9d9;font:600 13px -apple-system,BlinkMacSystemFont,sans-serif">${title}</span>
  </div>
  <img src="data:image/png;base64,${contentBase64}" style="display:block;width:${VIEWPORT.width}px;height:${VIEWPORT.height}px">
</div>
</body></html>`;
}

async function framedCapture(browser, content, title) {
  const frame = await browser.newPage({ viewport: FRAMED, deviceScaleFactor: SCALE });
  await frame.setContent(frameHtml(content.toString('base64'), title));
  await frame.waitForFunction('document.images[0] && document.images[0].complete');
  const png = await frame.screenshot({ omitBackground: true });
  await frame.close();
  return png;
}

async function writeFormatted(path, source) {
  const options = await resolveConfig(path);
  writeFileSync(path, await format(source, { ...options, filepath: path }));
}

function isRelease(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.label === 'string' &&
    typeof value.capturedAt === 'string' &&
    typeof value.shots === 'object'
  );
}

async function writeHistory(shotsDir) {
  const releases = readdirSync(shotsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.endsWith(STAGING_SUFFIX))
    .flatMap((entry) => {
      const file = join(shotsDir, entry.name, 'release.json');
      if (!existsSync(file)) return [];
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      return isRelease(parsed) ? [{ dir: entry.name, ...parsed }] : [];
    })
    .sort((left, right) => right.capturedAt.localeCompare(left.capturedAt));
  await writeFormatted(
    join(shotsDir, 'history.js'),
    `window.beatmatcherHistory = ${JSON.stringify(releases)};\n`
  );
}

const { values } = parseArgs({
  options: {
    tracks: { type: 'string' },
    library: { type: 'string' },
    version: { type: 'string' }
  }
});
if (!values.tracks) fail(USAGE);
const tracks = folderArgument(values.tracks);
const library = values.library ? folderArgument(values.library) : null;
const version = values.version ?? JSON.parse(readFileSync('package.json', 'utf8')).version;

const { webkit } = await loadPlaywright();
const scratch = mkdtempSync(join(tmpdir(), 'beatmatcher-screenshots-'));
const fixtures = join(scratch, 'fixtures');

console.log(`[screenshots] analysing ${tracks}`);
analyse(tracks, join(fixtures, 'decks'));
if (library) {
  console.log(`[screenshots] analysing the first ${LIBRARY_ROWS} tracks of ${library}`);
  analyse(library, join(fixtures, 'library'), LIBRARY_ROWS);
}
run('yarn', ['build:wasm']);

process.env.VITE_SCREENSHOTS = '1';
const server = await createServer({
  configFile: 'vite.tauri.config.ts',
  server: { port: 1430, strictPort: false },
  logLevel: 'warn'
});
await server.listen();
const url = server.resolvedUrls?.local[0];
if (!url) fail('Vite did not report a local address');

const shotsDir = resolve('site/shots');
const outDir = join(shotsDir, version);
// Written beside the release and swapped in at the end, so a failed run keeps the last good set.
const staging = `${outDir}${STAGING_SUFFIX}`;
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });

const windowTitle = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).app.windows[0]
  .title;
const browser = await webkit.launch();
const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: SCALE });
page.on('pageerror', (error) => console.error(`[page] ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') console.error(`[page] ${message.text()}`);
});

await page.route('**/__fixtures/**', async (route) => {
  const served =
    decodeURIComponent(new URL(route.request().url()).pathname).split('/__fixtures/')[1] ?? '';
  if (served.split('/').includes('..')) {
    await route.abort();
    return;
  }
  if (!existsSync(join(fixtures, served))) {
    await route.fulfill({ status: 404 });
    return;
  }
  await route.fulfill({ path: join(fixtures, served) });
});

const shots = {};
let finish = () => {};
const finished = new Promise((resolveFinished) => {
  finish = resolveFinished;
});

await page.exposeFunction('beatmatcherPlan', () => ({ tracks, library }));
await page.exposeFunction('beatmatcherCapture', async (name, regions) => {
  if (!/^[a-z-]+$/.test(name)) throw new Error(`bad shot name: ${name}`);
  const file = `${name}.png`;
  const framed = await framedCapture(browser, await page.screenshot(), windowTitle);
  writeFileSync(join(staging, file), framed);
  shots[name] = {
    file,
    width: FRAMED.width * SCALE,
    height: FRAMED.height * SCALE,
    regions: regionFractions(regions)
  };
  console.log(`[screenshots] captured ${name}`);
});
await page.exposeFunction('beatmatcherDone', (error) => finish(error));

const timeout = setTimeout(
  () => finish(`the stage gave up after ${STAGE_TIMEOUT_MINUTES} minutes`),
  STAGE_TIMEOUT_MINUTES * 60_000
);
await page.goto(url);
const error = await finished;
clearTimeout(timeout);
await browser.close();
await server.close();
rmSync(scratch, { recursive: true, force: true });

if (error) {
  rmSync(staging, { recursive: true, force: true });
  fail(error);
}

const release = { label: `v${version}`, capturedAt: new Date().toISOString(), shots };
await writeFormatted(join(staging, 'release.json'), JSON.stringify(release));
rmSync(outDir, { recursive: true, force: true });
renameSync(staging, outDir);
await writeHistory(shotsDir);
console.log(`[screenshots] ${Object.keys(shots).join(', ')} saved to site/shots/${version}`);
