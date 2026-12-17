// Unit tests for the staleness gate (scripts/check-staleness.mjs) — the BUG-002/BUG-003 class:
// runtime copies drifting from their source while dev e2e stays green.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filesEqual, compareTrees, newestMtime, collectProblems } from '../scripts/check-staleness.mjs';

const tmpRoots = [];
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'staleness-'));
  tmpRoots.push(dir);
  return dir;
}
after(() => { for (const d of tmpRoots) fs.rmSync(d, { recursive: true, force: true }); });

const write = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); };
const touch = (p, iso) => { const t = new Date(iso); fs.utimesSync(p, t, t); };

// --- filesEqual ---

test('filesEqual: identical LF content matches', () => {
  const dir = fixture();
  const a = path.join(dir, 'a.js'); const b = path.join(dir, 'b.js');
  write(a, 'export const x = 1;\n'); write(b, 'export const x = 1;\n');
  assert.equal(filesEqual(a, b), true);
});

test('filesEqual: CRLF vs LF matches — the autocrlf checkout artifact must not false-positive', () => {
  const dir = fixture();
  const a = path.join(dir, 'a.js'); const b = path.join(dir, 'b.js');
  write(a, 'export const x = 1;\nimport "./y.js";\n');
  write(b, 'export const x = 1;\r\nimport "./y.js";\r\n');
  assert.equal(filesEqual(a, b), true);
});

test('filesEqual: real content differences fail', () => {
  const dir = fixture();
  const a = path.join(dir, 'a.js'); const b = path.join(dir, 'b.js');
  write(a, 'export const x = 1;\n'); write(b, 'export const x = 2;\n');
  assert.equal(filesEqual(a, b), false);
});

test('filesEqual: binary files compare by raw bytes (CRLF in binary is data)', () => {
  const dir = fixture();
  const a = path.join(dir, 'a.wasm'); const b = path.join(dir, 'b.wasm');
  write(a, Buffer.from([0, 1, 2, 13, 10, 3]));
  write(b, Buffer.from([0, 1, 2, 13, 10, 3]));
  assert.equal(filesEqual(a, b), true);
  write(b, Buffer.from([0, 1, 2, 13, 10, 4]));
  assert.equal(filesEqual(a, b), false);
});

// --- compareTrees ---

test('compareTrees: identical trees produce no problems', () => {
  const dir = fixture();
  const d = path.join(dir, 'dist'); const m = path.join(dir, 'mirror');
  write(path.join(d, 'draum.js'), 'export {}\n');
  write(path.join(m, 'draum.js'), 'export {}\n');
  assert.deepEqual(compareTrees(d, m, 'label'), []);
});

test('compareTrees: CRLF mirror vs LF dist is clean (cross-clone false-positive class)', () => {
  const dir = fixture();
  const d = path.join(dir, 'dist'); const m = path.join(dir, 'mirror');
  write(path.join(d, 'engine.js'), 'export const a = 1;\nexport const b = 2;\n');
  write(path.join(m, 'engine.js'), 'export const a = 1;\r\nexport const b = 2;\r\n');
  assert.deepEqual(compareTrees(d, m, 'label'), []);
});

test('compareTrees: a file missing from the mirror is reported', () => {
  const dir = fixture();
  const d = path.join(dir, 'dist'); const m = path.join(dir, 'mirror');
  write(path.join(d, 'a.js'), 'a\n'); write(path.join(d, 'b.js'), 'b\n');
  write(path.join(m, 'a.js'), 'a\n');
  const problems = compareTrees(d, m, 'label');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /b\.js/);
});

test('compareTrees: content drift is reported', () => {
  const dir = fixture();
  const d = path.join(dir, 'dist'); const m = path.join(dir, 'mirror');
  write(path.join(d, 'a.js'), 'new engine\n');
  write(path.join(m, 'a.js'), 'old engine\n');
  const problems = compareTrees(d, m, 'label');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /differs/);
});

test('compareTrees: a file only in the mirror is reported (re-run vendor-engine)', () => {
  const dir = fixture();
  const d = path.join(dir, 'dist'); const m = path.join(dir, 'mirror');
  write(path.join(m, 'ghost.js'), 'dead chunk\n');
  const problems = compareTrees(d, m, 'label');
  assert.equal(problems.length, 1);
  assert.match(problems[0], /ghost\.js/);
});

test('compareTrees: nested subdirectories are walked on both sides', () => {
  const dir = fixture();
  const d = path.join(dir, 'dist'); const m = path.join(dir, 'mirror');
  write(path.join(d, 'sub', 'deep.js'), 'x\n');
  write(path.join(m, 'sub', 'deep.js'), 'x\n');
  assert.deepEqual(compareTrees(d, m, 'label'), []);
  write(path.join(m, 'sub', 'deep.js'), 'y\n');
  assert.equal(compareTrees(d, m, 'label').length, 1);
});

// --- newestMtime ---

test('newestMtime: returns the newest file under the dir', () => {
  const dir = fixture();
  const a = path.join(dir, 'a.txt'); const sub = path.join(dir, 'sub');
  write(a, 'a'); write(path.join(sub, 'b.txt'), 'b');
  touch(a, '2026-01-01T00:00:00Z');
  touch(path.join(sub, 'b.txt'), '2026-06-01T00:00:00Z');
  const { mtime, file } = newestMtime(dir);
  assert.equal(file, path.join(sub, 'b.txt'));
  assert.equal(mtime, new Date('2026-06-01T00:00:00Z').getTime());
});

test('newestMtime: absent dir reports 0 and no file', () => {
  const dir = fixture();
  const { mtime, file } = newestMtime(path.join(dir, 'nope'));
  assert.equal(mtime, 0);
  assert.equal(file, null);
});

test('newestMtime: skips node_modules', () => {
  const dir = fixture();
  write(path.join(dir, 'keep.txt'), 'k');
  write(path.join(dir, 'node_modules', 'dep.txt'), 'd');
  touch(path.join(dir, 'node_modules', 'dep.txt'), '2026-12-01T00:00:00Z');
  const { file } = newestMtime(dir);
  assert.equal(file, path.join(dir, 'keep.txt'));
});

// --- collectProblems (full gate against fixture studios) ---

function studioFixture() {
  const root = fixture();
  const engine = path.join(root, 'engine');
  const vendor = path.join(root, 'vendor', 'engine');
  const skap = path.join(root, 'skap');
  write(path.join(engine, 'src', 'a.ts'), 'export const a = 1;\n');
  write(path.join(engine, 'dist', 'lib', 'draum.js'), 'export {}\n');
  write(path.join(engine, 'dist', 'app', 'play.html'), '<html>play</html>\n');
  touch(path.join(engine, 'src', 'a.ts'), '2026-12-16T10:00:00Z');
  touch(path.join(engine, 'dist', 'lib', 'draum.js'), '2026-12-16T11:00:00Z');
  touch(path.join(engine, 'dist', 'app', 'play.html'), '2026-12-16T11:00:00Z');
  write(path.join(vendor, 'lib', 'draum', 'draum.js'), 'export {}\n');
  write(path.join(vendor, 'engine-play.html'), '<html>play</html>\n');
  write(path.join(vendor, 'VERSION'), 'draum abc123def\nvendored 2026-12-16T11:30:00.000Z\n');
  write(path.join(skap, 'src', 'b.ts'), 'export const b = 1;\n');
  write(path.join(skap, 'dist', 'lib', 'b.js'), 'export const b = 1;\n');
  touch(path.join(skap, 'src', 'b.ts'), '2026-12-16T09:00:00Z');
  touch(path.join(skap, 'dist', 'lib', 'b.js'), '2026-12-16T10:00:00Z');
  return { engineDir: engine, vendorEngineDir: vendor, skapDir: skap };
}

test('collectProblems: a clean studio reports no problems', () => {
  const r = collectProblems(studioFixture());
  assert.equal(r.skip, false);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings, []);
});

test('collectProblems: skips with a warning when engine/dist is absent (fresh clone)', () => {
  const f = studioFixture();
  fs.rmSync(path.join(f.engineDir, 'dist'), { recursive: true, force: true });
  const r = collectProblems(f);
  assert.equal(r.skip, true);
  assert.deepEqual(r.problems, []);
  assert.ok(r.warnings.some((w) => w.includes('skipped')));
});

test('collectProblems: a stale vendor mirror fails (BUG-003)', () => {
  const f = studioFixture();
  write(path.join(f.vendorEngineDir, 'lib', 'draum', 'draum.js'), 'export const old = true;\n');
  const r = collectProblems(f);
  assert.ok(r.problems.some((p) => p.includes('differs')), JSON.stringify(r.problems));
});

test('collectProblems: a mirror missing a dist chunk fails (BUG-003)', () => {
  const f = studioFixture();
  fs.rmSync(path.join(f.vendorEngineDir, 'lib', 'draum', 'draum.js'));
  const r = collectProblems(f);
  assert.ok(r.problems.some((p) => p.includes('missing')));
});

test('collectProblems: engine/src newer than engine/dist fails with the rebuild recipe (BUG-002)', () => {
  const f = studioFixture();
  touch(path.join(f.engineDir, 'src', 'a.ts'), '2026-12-16T12:00:00Z');
  const r = collectProblems(f);
  assert.ok(r.problems.some((p) => p.includes('npm run build') && p.includes('vendor-engine')), JSON.stringify(r.problems));
});

test('collectProblems: a stale play.html import map fails', () => {
  const f = studioFixture();
  write(path.join(f.vendorEngineDir, 'engine-play.html'), '<html>old map</html>\n');
  const r = collectProblems(f);
  assert.ok(r.problems.some((p) => p.includes('play.html')));
});

test('collectProblems: skap newer than skap/dist warns but does not fail', () => {
  const f = studioFixture();
  touch(path.join(f.skapDir, 'src', 'b.ts'), '2026-12-16T13:00:00Z');
  const r = collectProblems(f);
  assert.deepEqual(r.problems, []);
  assert.ok(r.warnings.some((w) => w.includes('skap')));
});

test('collectProblems: CRLF-checked-out mirror is clean (autocrlf artifact, the real-world case)', () => {
  const f = studioFixture();
  fs.writeFileSync(path.join(f.vendorEngineDir, 'lib', 'draum', 'draum.js'), 'export {}\r\n');
  const r = collectProblems(f);
  assert.deepEqual(r.problems, []);
});