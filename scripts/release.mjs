// Builds the downloadable studio package: a self-contained zip a friend can unzip and use with
// nothing but Node.js — repo contents, the freshly built static site (play immediately with
// `npm run serve`), a manifest, and zero git vocabulary required (QUICKSTART.md travels inside).
//
//   npm run release            → releases/draum-net-studio-<date>.zip
//
// Excluded: .git, node_modules, prior releases, e2e screenshots/result files (ephemeral artifacts,
// not studio content). Zipper: bsdtar (`tar -a`) on Windows/macOS; PowerShell Compress-Archive via a
// temp .ps1 as fallback (inline `$` in bash-mangled shells is the documented harness trap — never).
import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'releases');
const stamp = new Date().toISOString().slice(0, 10);
const name = `draum-net-studio-${stamp}`;
const zipPath = path.join(outDir, `${name}.zip`);

// always ship a fresh site build so "unzip → npm run serve" plays immediately
console.log('building the static site…');
execSync('npm run build:site', { cwd: root, stdio: 'inherit' });

const EXCLUDE_DIRS = new Set(['.git', 'node_modules', 'releases', '.draum', 'dist-site']);
const EXCLUDE_FILES = /^e2e-result\.json$|^e2e-voice-result\.json$|^load-result\.json$|^e2e-.*\.png$/;

function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(entry.name) || EXCLUDE_FILES.test(entry.name)) continue;
    const s = path.join(from, entry.name);
    const d = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else fs.copyFileSync(s, d);
  }
}

const staging = path.join(outDir, name);
fs.rmSync(staging, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
console.log('staging…');
copyTree(root, staging);
fs.cpSync(path.join(root, 'dist-site'), path.join(staging, 'dist-site'), { recursive: true });

let head = '(not a git checkout)';
try {
  head = execSync('git rev-parse HEAD', { cwd: root }).toString().trim();
} catch { /* downloaded zips have no history — fine */ }
const engineVersion = fs.existsSync(path.join(root, 'vendor', 'engine', 'VERSION'))
  ? fs.readFileSync(path.join(root, 'vendor', 'engine', 'VERSION'), 'utf8').trim()
  : '(engine not vendored — run npm run vendor-engine)';

fs.writeFileSync(path.join(staging, 'RELEASE.txt'), [
  `draum-net studio release ${stamp}`,
  `source commit: ${head}`,
  '',
  'Engine runtime:',
  engineVersion,
  '',
  'Start here (no git knowledge needed): QUICKSTART.md',
  '  npm run play     — build + serve the demo game locally, open the printed URL',
  '  npm run serve    — serve the already-built dist-site/',
  'Then hand the folder to your AI agent: AGENTS.md is its manual.',
  '',
  'Everything the studio is: README.md · architecture: PLAN.md · a new game: docs/new-game.md',
  'Requests/bugs from other sessions: INTAKE.md',
].join('\n') + '\n');

// zip it. On Windows the PATH `tar` is usually git's GNU tar (it mishandles this); System32's
// bsdtar writes zips but the PowerShell compressor is always there — use it first on win32 via a
// temp .ps1 file (inline `$` through the bash-mangled shell is the documented harness trap).
fs.rmSync(zipPath, { force: true });
let made;
if (process.platform === 'win32') {
  const ps1 = path.join(outDir, '_zip.ps1');
  fs.writeFileSync(ps1, `Compress-Archive -Path '${staging.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force\n`);
  made = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8' });
  fs.rmSync(ps1, { force: true });
} else {
  made = spawnSync('tar', ['-a', '-cf', zipPath, '-C', staging, '.'], { encoding: 'utf8' });
}
if (!fs.existsSync(zipPath) || fs.readFileSync(zipPath).subarray(0, 2).toString() !== 'PK') {
  console.error('zip failed:', made?.stderr ?? made?.error ?? '(no diagnostics)');
  process.exit(1);
}

const mb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(1);
console.log(`released: ${path.relative(root, zipPath)} (${mb} MB)`);
console.log('share that file — the recipient needs only Node.js and QUICKSTART.md inside it.');