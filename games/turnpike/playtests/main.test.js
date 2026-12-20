// playtests/main.test.js — the drive, driven by the CLI
import { test } from "draum/test";

test("START ENGINE begins the drive", async (t) => {
  t.click("#startBtn");
  await t.wait(0.5);
  const tp = t.find("Turnpike");
  t.expect(tp.S.mode).toBe("playing");
  t.expect(tp.S.speed).toBeGreaterThan(10);
  t.expect(tp.S.fuel).toBeLessThan(100);
});

test("holding gas drives down the highway", async (t) => {
  t.click("#startBtn");
  t.hold("gas");
  await t.wait(6);
  const tp = t.find("Turnpike");
  // auto-cruise alone reaches ~26 m/s; with gas it climbs toward 60
  t.expect(tp.S.z).toBeGreaterThan(150);
  t.expect(tp.S.speed).toBeGreaterThan(30);
});

test("the truck stays on the road and traffic is alive", async (t) => {
  t.click("#startBtn");
  t.hold("gas");
  await t.wait(10);
  const tp = t.find("Turnpike");
  t.expect(Math.abs(tp.S.x)).toBeLessThanOrEqual(6.9);
  const active = tp.traffic.cars.filter((c) => c.active).length;
  t.expect(active).toBeGreaterThan(0);
});

test("steering moves the truck sideways", async (t) => {
  t.click("#startBtn");
  t.hold("gas");
  const x0 = t.find("Turnpike").S.x;
  t.hold("steerRight");
  await t.wait(1.5);
  t.expect(t.find("Turnpike").S.x).toBeLessThan(x0 - 1); // screen-right is world -X
});

test("reaching the finish runs the cinematic and wins", async (t) => {
  t.click("#startBtn");
  await t.wait(0.3); // the click lands on a tick; startGame resets state there
  const tp = t.find("Turnpike");
  tp.S.z = 8960; // set up: 40 m from the gate
  t.hold("gas");
  await t.until(() => tp.S.mode === "finish", { within: 4 });
  t.expect(tp.S.mode).toBe("finish");
  await t.wait(1.5); // mid-orbit: gate and Hardee's in frame
  await t.shot("finish-gate");
  await t.until(() => tp.S.mode === "win", { within: 8 });
  await t.wait(1.0); // winGame shows its panel 0.9 s later, on game time
  await t.shot("win-panel");
  t.expect(t.tree.ui.$("#winPanel").classList.contains("hidden")).toBe(false);
  t.expect(t.tree.ui.$("#losePanel").classList.contains("hidden")).toBe(true);
});

test("running the tank dry ends the run", async (t) => {
  t.click("#startBtn");
  await t.wait(0.3); // the click lands on a tick; startGame resets state there
  const tp = t.find("Turnpike");
  tp.S.fuel = 0.4; // set up: tank on E
  await t.until(() => tp.S.mode === "over", { within: 12 });
  t.expect(tp.S.speed).toBeLessThan(1);
  t.expect(t.tree.ui.$("#losePanel").classList.contains("hidden")).toBe(false);
});

test("a biscuit in the lane is collected by its area", async (t) => {
  t.click("#startBtn");
  await t.wait(0.3);
  const tp = t.find("Turnpike");
  const it = tp.pickups.items[0];
  it.setKind("biscuit");
  const z = tp.S.z + 60; // curveX(60) = 0: straight road, the truck starts centred
  it.spawn(tp.world.curveX(z) + tp.S.x, 0, z);
  t.hold("gas");
  await t.until(() => tp.S.counts.biscuit >= 1, { within: 4 });
  t.expect(tp.S.score).toBeGreaterThanOrEqual(100);
});

test("running into traffic slows the truck and grants invulnerability", async (t) => {
  t.click("#startBtn");
  await t.wait(0.3);
  const tp = t.find("Turnpike");
  const car = tp.traffic.cars[8]; // not one of the 8 spawned ahead at reset
  car.active = true;
  car.visible = true;
  car.lane = 0;
  car.speed = 0; // stalled right in the truck's lane
  car.position.set(0, 0, 30);
  car.rotation.y = 0;
  car.nearDone = false;
  t.hold("gas");
  await t.until(() => tp.S.invulnUntil > 0, { within: 4 });
  t.expect(tp.S.speed).toBeLessThan(60); // the bump cut the speed
});

