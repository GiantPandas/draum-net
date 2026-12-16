import { describe, expect, it } from "vitest";
import { SpatialGrid } from "../src/engine/multimesh.ts";

/** Every (index, d2) within r of (x, z), by brute force, sorted by index. */
function brute(points: [number, number][], x: number, z: number, r: number) {
  const out: [number, number][] = [];
  points.forEach(([px, pz], i) => {
    const d2 = (px - x) ** 2 + (pz - z) ** 2;
    if (d2 <= r * r) out.push([i, d2]);
  });
  return out;
}

function found(g: SpatialGrid, x: number, z: number, r: number) {
  const out: [number, number][] = [];
  g.query(x, z, r, (i, d2) => {
    out.push([i, d2]);
  });
  return out.sort((a, b) => a[0] - b[0]);
}

let seed = 3;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

describe("SpatialGrid", () => {
  it("finds exactly the items within r, with their squared distance", () => {
    const pts: [number, number][] = [];
    for (let i = 0; i < 3000; i++) pts.push(i % 3 ? [(rnd() - 0.5) * 80, (rnd() - 0.5) * 80] : [rnd() * 4 - 2, rnd() * 4 - 2]);
    for (const cell of [0.5, 1, 2, 7]) {
      const g = new SpatialGrid(cell);
      pts.forEach(([x, z], i) => g.insert(i, x, z));
      expect(g.size).toBe(3000);
      for (let q = 0; q < 200; q++) {
        const x = (rnd() - 0.5) * 90;
        const z = (rnd() - 0.5) * 90;
        const r = q % 10 === 0 ? 30 : rnd() * 3;
        expect(found(g, x, z, r)).toEqual(brute(pts, x, z, r));
      }
    }
  });

  it("counts on an item exactly r away and on the item at the centre", () => {
    const g = new SpatialGrid(1);
    g.insert(4, 0, 0);
    g.insert(5, 3, 4);
    g.insert(6, 3.0001, 4);
    expect(found(g, 0, 0, 5)).toEqual([
      [4, 0],
      [5, 25],
    ]);
  });

  it("stops when fn returns false and says how many it called fn with", () => {
    const g = new SpatialGrid(1);
    for (let i = 0; i < 100; i++) g.insert(i, (i % 10) * 0.1, Math.floor(i / 10) * 0.1);
    let calls = 0;
    const n = g.query(0.5, 0.5, 10, () => ++calls < 7 || false);
    expect(calls).toBe(7);
    expect(n).toBe(7);
    expect(g.query(0.5, 0.5, 10, () => {})).toBe(100);
  });

  it("gives the same order every time for the same inserts", () => {
    const run = () => {
      const g = new SpatialGrid(2);
      let s = 11;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 500; i++) g.insert(i, r() * 40, r() * 40);
      const order: number[] = [];
      g.query(20, 20, 8, (i) => {
        order.push(i);
      });
      return order;
    };
    expect(run()).toEqual(run());
  });

  it("rebuilds after clear, grows past its first arrays, and copes with far-apart things", () => {
    const g = new SpatialGrid(1);
    for (let i = 0; i < 10; i++) g.insert(i, i, 0);
    expect(found(g, 0, 0, 1.5).map(([i]) => i)).toEqual([0, 1]);
    g.clear();
    expect(g.size).toBe(0);
    expect(g.query(0, 0, 100, () => {})).toBe(0);
    // two clusters a long way apart, and a straggler further still: coarser cells, the same answers
    const pts: [number, number][] = [];
    for (let i = 0; i < 400; i++) pts.push(i < 200 ? [rnd() * 10, rnd() * 10] : [1e6 + rnd() * 10, -1e6 + rnd() * 10]);
    pts.push([4e9, 4e9]);
    pts.forEach(([x, z], i) => g.insert(i, x, z));
    expect(found(g, 5, 5, 2)).toEqual(brute(pts, 5, 5, 2));
    expect(found(g, 1e6 + 5, -1e6 + 5, 3)).toEqual(brute(pts, 1e6 + 5, -1e6 + 5, 3));
    expect(found(g, 4e9, 4e9, 1)).toEqual([[400, 0]]);
  });

  it("finds the same as brute force when a few far-away things make the bounds huge (hashed cells)", () => {
    // a crowd, and stragglers so far out that a table over the bounds would need far more cells than items
    const pts: [number, number][] = [];
    for (let i = 0; i < 2000; i++) pts.push([(rnd() - 0.5) * 60, (rnd() - 0.5) * 60]);
    pts.push([1e5, 0], [-3e6, 2e6], [0, 1e9], [1e5 + 0.5, 0.25]);
    for (const cell of [0.5, 1, 3]) {
      const g = new SpatialGrid(cell);
      pts.forEach(([x, z], i) => g.insert(i, x, z));
      for (let q = 0; q < 300; q++) {
        const x = (rnd() - 0.5) * 70;
        const z = (rnd() - 0.5) * 70;
        // small radii look cell by cell; the big ones cover more cells than there are items and test every item
        const r = q % 20 === 0 ? 1e7 : q % 7 === 0 ? 40 : rnd() * 3;
        expect(found(g, x, z, r)).toEqual(brute(pts, x, z, r));
      }
      expect(found(g, 1e5, 0, 1)).toEqual(brute(pts, 1e5, 0, 1));
      expect(found(g, 0, 1e9, 0)).toEqual([[2002, 0]]);
    }
  });

  it("tells apart cells whose coordinates wrap to the same 32-bit numbers", () => {
    const g = new SpatialGrid(1);
    g.insert(0, 0.5, 0.5);
    g.insert(1, 2 ** 32 + 0.5, 0.5);
    g.insert(2, 0.5, 2 ** 32 + 0.5);
    g.insert(3, -(2 ** 32) + 0.5, 0.5);
    expect(found(g, 0.5, 0.5, 0.1)).toEqual([[0, 0]]);
    expect(found(g, 2 ** 32 + 0.5, 0.5, 0.1)).toEqual([[1, 0]]);
    expect(found(g, 0.5, 2 ** 32 + 0.5, 0.1)).toEqual([[2, 0]]);
    expect(found(g, -(2 ** 32) + 0.5, 0.5, 0.1)).toEqual([[3, 0]]);
  });

  it("gives the same order every time with hashed cells too", () => {
    const run = () => {
      const g = new SpatialGrid(1);
      let s = 5;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < 500; i++) g.insert(i, r() * 20, r() * 20);
      g.insert(500, 1e6, 1e6);
      const order: number[] = [];
      g.query(10, 10, 4, (i) => {
        order.push(i);
      });
      return order;
    };
    const a = run();
    expect(a.length).toBeGreaterThan(20);
    expect(run()).toEqual(a);
  });

  it("leaves out positions that are not numbers, and finds nothing for a NaN or negative query", () => {
    const g = new SpatialGrid(1);
    g.insert(0, NaN, 0);
    g.insert(1, 0, Infinity);
    g.insert(2, 0.5, 0.5);
    expect(g.size).toBe(1);
    expect(found(g, 0, 0, Infinity).map(([i]) => i)).toEqual([2]);
    expect(g.query(NaN, 0, 1, () => {})).toBe(0);
    expect(g.query(0, 0, -1, () => {})).toBe(0);
    expect(g.query(0.5, 0.5, -0.01, () => {})).toBe(0);
    expect(g.query(0.5, 0.5, NaN, () => {})).toBe(0);
    expect(() => new SpatialGrid(0)).toThrow(/cellSize must be a number of metres above 0/);
  });
});
