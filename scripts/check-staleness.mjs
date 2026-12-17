// Staleness gate — catches the BUG-002/BUG-003 class: a runtime copy drifting from its source,
// so the static build (npm run play / Pages) ships a dead game while dev e2e stays green.
//
//   1. vendor/engine/lib/draum must mirror engine/dist/lib, and vendor/engine-play.html must
//      mirror engine/dist/app/play.html (the play page carries the import map). Comparison is
//      EOL-normalized for text files on purpose: every clone here runs core.autocrlf=true, so
//      git checks out LF-stored content as CRLF in the working tree while engine/dist (an
//      untracked build artifact) stays LF. A byte-compare gate false-positives across clones —
//      on 2026-12-16 six of eight "differing" files were pure line-ending artifacts. vendor-engine
//      itself round-trips text, so normalized comparison mirrors what the mirror semantically is.
//   2. engine/src must not be newer than engine/dist: a pull landed engine changes and nobody
//      rebuilt (BUG-002). Fail with the rebuild recipe.
//   3. skap/src vs skap/dist mtime — warn only. Heuristic: checkout ordering can make src files
//      newer than a dist built from identical content, and skap's vendor URL mapping is not
//      1:1, so this nags rather than blocks.
//
// Fresh clones have no engine/dist (gitignored build artifact): skip with a warning, exit 0.
// Wired into `npm run check`; standalone: node scripts/check-staleness.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const TEXT_EXT = /\.(js|mjs|cjs|ts|html|json|css|map|txt|svg|md)$/i;

/** True when two files carry the same content (text: EOL-normalized; binary: bytes). */
export function filesEqual(a, b) {
  const A = fs.readFileSync(a);
  const B = fs.readFileSync(b);
  if (TEXT_EXT.test(a)) {
    return A.toString('utf8').replace(/\r\n/g, '\n') === B.toString('utf8').replace(/\r\n/g, '\n');
  }
  return A.equals(B);
}

/**
 * Compare two directory trees (recursive). Returns problem strings: files missing on either
 * side, and files whose content differs. `label` names the pair in messages.
 */
export function compareTrees(distDir, mirrorDir, label) {
  const problems = [];
  const walk = (dir, prefix, side) => {
    const out = new Map();
    if (!fs.existsSync(dir)) return out;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) for (const [k, v] of walk(path.join(dir, e.name), rel, side)) out.set(k, v);
      else out.set(rel, path.join(dir, e.name));
    }
    return out;
  };
  const dist = walk(distDir, '', 'dist');
  const mirror = walk(mirrorDir, '', 'mirror');
  for (const [rel, dp] of dist) {
    const mp = mirror.get(rel);
    if (!mp) problems.push(`${label}: ${rel} is in ${path.basename(distDir)} but missing from the mirror`);
    else if (!filesEqual(dp, mp)) problems.push(`${label}: ${rel} differs from ${path.basename(distDir)} — stale mirror`);
  }
  for (const rel of mirror.keys()) {
    if (!dist.has(rel)) problems.push(`${label}: ${rel} is in the mirror but not in ${path.basename(distDir)} — re-run vendor-engine`);
  }
  return problems;
}

/** Newest file mtime under a dir (skips node_modules/.git). Returns {mtime, file}; 0 if absent/empty. */
export function newestMtime(dir) {
  let newest = 0;
  let file = null;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && e.name !== '.git') walk(p);
      } else {
        const m = fs.statSync(p).mtimeMs;
        if (m > newest) { newest = m; file = p; }
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return { mtime: newest, file };
}

const when = (ms) => (ms ? new Date(ms).toISOString() : 'never');

/**
 * Run every check against explicit paths (tests inject fixtures). Returns
 * {problems, warnings, notes}. `skip` is set when the build artifact is absent (fresh clone).
 */
export function collectProblems({ engineDir, vendorEngineDir, skapDir }) {
  const problems = [];
  const warnings = [];
  const notes = [];
  const distLib = path.join(engineDir, 'dist', 'lib');
  const mirrorLib = path.join(vendorEngineDir, 'lib', 'draum');

  if (!fs.existsSync(distLib) || !fs.existsSync(vendorEngineDir)) {
    return {
      skip: true,
      problems,
      warnings: [`staleness: skipped — ${!fs.existsSync(distLib) ? 'engine/dist not built' : 'vendor/engine missing'} (fresh clone? run: cd engine && npm run build && npm run vendor-engine)`],
      notes,
    };
  }

  // 1. mirror fidelity (BUG-003)
  problems.push(...compareTrees(distLib, mirrorLib, 'vendor/engine/lib/draum'));
  const playDist = path.join(engineDir, 'dist', 'app', 'play.html');
  const playMirror = path.join(vendorEngineDir, 'engine-play.html');
  if (fs.existsSync(playDist) && fs.existsSync(playMirror) && !filesEqual(playDist, playMirror)) {
    problems.push('vendor/engine-play.html differs from engine/dist/app/play.html — the import map may be stale, re-run vendor-engine');
  }
  const versionFile = path.join(vendorEngineDir, 'VERSION');
  if (fs.existsSync(versionFile)) {
    const [commit, vendored] = fs.readFileSync(versionFile, 'utf8').split('\n');
    notes.push(`mirror stamped: ${commit?.trim()} (${vendored?.trim()})`);
  }

  // 2. engine build freshness (BUG-002)
  const src = newestMtime(path.join(engineDir, 'src'));
  const dist = newestMtime(path.join(engineDir, 'dist'));
  if (src.mtime > dist.mtime) {
    problems.push(
      `engine/src is newer than engine/dist (src: ${when(src.mtime)}${src.file ? ` ${path.relative(engineDir, src.file)}` : ''}, dist: ${when(dist.mtime)})` +
      ' — a pull landed engine changes without a rebuild: run `npm run build` in engine/, then `npm run vendor-engine` before build:site/Pages',
    );
  }

  // 3. skap freshness (warn only)
  if (skapDir && fs.existsSync(skapDir)) {
    const sSrc = newestMtime(path.join(skapDir, 'src'));
    const sDist = newestMtime(path.join(skapDir, 'dist'));
    if (sSrc.mtime > sDist.mtime) {
      warnings.push(
        `skap/src is newer than skap/dist — if you pulled skap changes, run \`npm run build\` in skap/, then \`npm run vendor-engine\``,
      );
    }
  }
  return { skip: false, problems, warnings, notes };
}

function main() {
  const engineDir = process.env.DRAUM_DIR ?? path.join(root, 'engine');
  const vendorEngineDir = path.join(root, 'vendor', 'engine');
  const skapDir = path.join(root, 'skap');
  const { skip, problems, warnings, notes } = collectProblems({ engineDir, vendorEngineDir, skapDir });
  for (const n of notes) console.log(`  ${n}`);
  for (const w of warnings) console.warn(`  warn: ${w}`);
  if (skip) process.exit(0);
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    console.error(`staleness: ${problems.length} problem(s) — fix as noted above`);
    process.exit(1);
  }
  console.log('staleness: clean (vendor mirror matches engine/dist; engine build is current)');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();