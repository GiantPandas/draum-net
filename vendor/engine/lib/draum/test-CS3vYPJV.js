import * as THREE from "three";
import { H as texturesLoaded, I as MeshInstance3D, J as CharacterBody3D, Q as RigidBody3D, St as locate, Y as CollisionObject3D, _ as Asset, at as isKeyCode, bt as io, c as timeline, d as stageIds, dt as isBuiltin, h as MultiMesh3D, ht as propNames, l as clickEntries, m as ScreenEffect, mt as pathOf, n as getEngine, nt as ScriptedInput, ot as Node3D, rt as KEY_CODE_EXAMPLES, ut as fieldsOf, xt as natives } from "./engine-DQ8dUvIe.js";
// src/engine/inspect.ts
/** Reading a running game as plain data: for traces, run summaries and the dev page's inspector. */
function r(n) {
	return Math.round(n * 1e3) / 1e3;
}
/** A value as JSON: vectors as [x, y, z], nodes by name, long arrays shortened. */
function serial(v, depth = 0) {
	if (typeof v === "number") return Number.isFinite(v) ? r(v) : String(v);
	if (v === null || typeof v === "string" || typeof v === "boolean") return v;
	if (v === void 0) return null;
	if (typeof v === "function") return void 0;
	if (v instanceof THREE.Vector3) return [
		r(v.x),
		r(v.y),
		r(v.z)
	];
	if (v instanceof THREE.Vector2) return [r(v.x), r(v.y)];
	if (v instanceof THREE.Euler) return [
		r(v.x),
		r(v.y),
		r(v.z)
	];
	if (v instanceof THREE.Quaternion) return [
		r(v.x),
		r(v.y),
		r(v.z),
		r(v.w)
	];
	if (v instanceof THREE.Color) return `#${v.getHexString()}`;
	if (v instanceof Node3D) return { node: v.name || v.type };
	if (v instanceof THREE.Object3D) return { object: v.name || v.type };
	if (depth > 2) return "…";
	if (ArrayBuffer.isView(v) && !(v instanceof DataView)) return serial(Array.from(v), depth);
	if (Array.isArray(v)) {
		const out = v.slice(0, 20).map((x) => serial(x, depth + 1));
		if (v.length > 20) out.push(`… ${v.length - 20} more`);
		return out;
	}
	if (v instanceof Set) return serial([...v], depth);
	if (v instanceof Map) return serial(Object.fromEntries(v), depth);
	if (typeof v === "object") {
		const out = {};
		for (const [k, x] of Object.entries(v).slice(0, 30)) {
			const s = serial(x, depth + 1);
			if (s !== void 0) out[k] = s;
		}
		return out;
	}
	return String(v);
}
/** A node by name, or by path from the root when it has a slash. */
function findNode(tree, ref) {
	if (ref.includes("/")) return tree.root.getNodeOrNull(ref.startsWith("/") ? ref : "/" + ref);
	return tree.find(ref);
}
/**
* The value of a trace expression: `player.position`, `player.coins`, `level/player.velocity.y`, `@coin` (how many nodes
* are in the group coin), `horde.activeCount()`.
*/
function evalPath(tree, expr) {
	const dot = expr.indexOf(".");
	const ref = dot < 0 ? expr : expr.slice(0, dot);
	let v;
	if (ref.startsWith("@")) {
		const list = tree.getNodesInGroup(ref.slice(1));
		if (dot < 0) return list.length;
		v = list;
	} else {
		v = findNode(tree, ref);
		if (!v) return null;
	}
	if (dot >= 0) for (const part of expr.slice(dot + 1).split(".")) {
		if (v === null || v === void 0) return null;
		const call = part.endsWith("()");
		const key = call ? part.slice(0, -2) : part;
		const target = v;
		v = target[key];
		if (call && typeof v === "function") v = v.call(target);
	}
	return v instanceof Node3D ? nodeState(v, tree) : serial(v);
}
/** The script class's name, when the node's class is a script rather than a built-in type. */
function scriptName(n) {
	return isBuiltin(n.constructor) ? null : n.constructor.name || "script";
}
/** A node's state: where it is, how it moves, its script's fields. */
function nodeState(n, tree) {
	const out = {
		path: pathOf(n, tree.root),
		type: n.type
	};
	const script = scriptName(n);
	if (script) out.script = script;
	out.position = serial(n.globalPosition);
	if (n instanceof CharacterBody3D) {
		out.velocity = serial(n.velocity);
		out.onFloor = n.isOnFloor();
	} else if (n instanceof RigidBody3D) {
		out.velocity = serial(n.linearVelocity);
		out.sleeping = n.sleeping;
	}
	if (n instanceof Asset) {
		out.asset = n.src;
		out.status = n.status;
		if (n.current) out.playing = n.current;
	}
	if (n instanceof MultiMesh3D) {
		out.asset = n.src;
		out.instances = n.count;
		out.active = n.activeCount();
	}
	if (!n.visible) out.visible = false;
	const fields = {};
	for (const k of fieldsOf(n)) {
		const v = brief(n[k]);
		if (v !== void 0) fields[k] = v;
	}
	if (Object.keys(fields).length) out.fields = fields;
	return out;
}
/** An object of a class serial() has no form for (a SpatialGrid, a material, a physics body), not a plain object. */
function classObject(v) {
	if (!v || typeof v !== "object" || Array.isArray(v) || ArrayBuffer.isView(v) || v instanceof Map || v instanceof Set) return false;
	if (v instanceof THREE.Vector3 || v instanceof THREE.Vector2 || v instanceof THREE.Euler || v instanceof THREE.Quaternion || v instanceof THREE.Color || v instanceof THREE.Object3D) return false;
	const proto = Object.getPrototypeOf(v);
	return proto !== Object.prototype && proto !== null;
}
/**
* A script field's value for reports: what serial() gives, but an object of a class as `{ class }` and a Map, a Set or
* an array of such objects as `{ class, size }`, instead of dumped whole, also inside plain objects and arrays. A Map
* keyed by objects is `{ class, size }` too: it has no plain form.
*/
function brief(v, depth = 0) {
	if (v instanceof Set) return [...v].some(classObject) ? {
		class: v.constructor.name,
		size: v.size
	} : brief([...v], depth);
	if (v instanceof Map) return [...v.keys()].every((k) => k === null || typeof k !== "object") && ![...v.values()].some(classObject) ? brief(Object.fromEntries(v), depth) : {
		class: v.constructor.name,
		size: v.size
	};
	if (classObject(v)) return { class: v.constructor?.name || "Object" };
	if (depth > 2) return serial(v, depth);
	if (Array.isArray(v)) {
		if (v.some(classObject)) return {
			class: "Array",
			size: v.length
		};
		const out = v.slice(0, 20).map((x) => brief(x, depth + 1));
		if (v.length > 20) out.push(`… ${v.length - 20} more`);
		return out;
	}
	if (v && typeof v === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
		const out = {};
		for (const [k, x] of Object.entries(v).slice(0, 30)) {
			const b = brief(x, depth + 1);
			if (b !== void 0) out[k] = b;
		}
		return out;
	}
	return serial(v, depth);
}
/**
* The nodes worth reporting at the end of a run: those with a unique name that have a script, a body or instances.
* Nodes that share a name (coins) are counted instead.
*/
function notableNodes(tree, limit = 30) {
	const byName = /* @__PURE__ */ new Map();
	tree.root.traverse((o) => {
		if (!(o instanceof Node3D) || o === tree.root) return;
		const key = o.name || o.type;
		const list = byName.get(key);
		if (list) list.push(o);
		else byName.set(key, [o]);
	});
	const nodes = [];
	const repeated = {};
	for (const [name, list] of byName) {
		if (list.length > 1) {
			if (list.some((n) => scriptName(n) || n instanceof CollisionObject3D)) repeated[name] = list.length;
			continue;
		}
		const n = list[0];
		if (!(scriptName(n) || n instanceof CharacterBody3D || n instanceof RigidBody3D || n instanceof MultiMesh3D)) continue;
		if (nodes.length < limit) nodes.push(nodeState(n, tree));
	}
	return {
		nodes,
		repeated
	};
}
/** The node tree for the dev page: nodes only (an asset's parts are left out), long child lists cut. */
function snapshot(tree, perParent = 200) {
	const walk = (n) => {
		const e = {
			id: n.id,
			name: n.name || n.type,
			type: n.type,
			sites: [...n._sites]
		};
		if (n._at) e.at = n._at;
		const script = scriptName(n);
		if (script) e.script = script;
		if (n instanceof Asset) e.status = n.status;
		const kids = n.getChildren();
		if (kids.length) {
			e.children = kids.slice(0, perParent).map(walk);
			if (kids.length > perParent) e.more = kids.length - perParent;
		}
		return e;
	};
	return walk(tree.root);
}
/** The game file each script class was exported from, as far as the dev page has looked (its class list). */
var classFiles = /* @__PURE__ */ new WeakMap();
/** A node's class: its name, the class it extends, and where it comes from ("draum" or the script's file, null when not known). */
function classOf(cls) {
	const base = Object.getPrototypeOf(cls);
	return {
		name: cls.name,
		base: base?.name || null,
		from: isBuiltin(cls) ? "draum" : classFiles.get(cls) ?? null
	};
}
/** A node's props now, as a scene writes them: every node's (the transform local, as arrays), its type's, its script's. */
function propsNow(n) {
	const { node, builtin, script } = propNames(n);
	const rec = n;
	const out = {};
	for (const k of [
		...node,
		...builtin,
		...script
	]) {
		const v = serial(k === "groups" ? [...n.groups] : rec[k]);
		if (v !== void 0) out[k] = v;
	}
	return out;
}
/** Everything the inspector shows about one node. */
function inspect(tree, id) {
	const n = tree.root.getObjectById(id);
	if (!(n instanceof Node3D)) return null;
	const state = nodeState(n, tree);
	const extra = {
		at: n._at ?? null,
		sites: [...n._sites],
		class: classOf(n.constructor),
		props: propsNow(n),
		groups: [...n.groups],
		local: {
			position: serial(n.position),
			rotation: serial(n.rotation),
			scale: serial(n.scale)
		},
		signals: n._signals ? [...n._signals.keys()] : []
	};
	if (n instanceof Asset) {
		extra.params = serial(n.values);
		extra.clips = n.clips;
		extra.problems = n.problems.filter((p) => p.level !== "note").map((p) => `${p.level}: ${p.message}`);
		extra.header = serial(n.header);
	}
	if ((n instanceof MeshInstance3D || n instanceof ScreenEffect) && n.shader) {
		const use = tree.host.shaders.describe(n.shader, n.params);
		if (use) extra.params = use.values;
	}
	if (n instanceof CollisionObject3D) extra.collision = {
		layer: n.layer,
		mask: n.mask
	};
	return {
		id,
		...state,
		...extra,
		editable: fieldsOf(n).filter((k) => [
			"number",
			"string",
			"boolean"
		].includes(typeof n[k]))
	};
}
/** Sets a script field from the inspector (numbers, strings, booleans). */
function setField(tree, id, key, value) {
	const n = tree.root.getObjectById(id);
	if (!(n instanceof Node3D) || !fieldsOf(n).includes(key)) return false;
	n[key] = value;
	return true;
}
// src/engine/test.ts
var registered = [];
/** test(name, fn) or test(name, { storage }, fn). */
function add(name, a, b, extra) {
	const [opts, fn] = typeof a === "function" ? [{}, a] : [a, b];
	registered.push({
		name,
		fn,
		...opts.storage ? { storage: opts.storage } : {},
		...extra
	});
}
function test(name, a, b) {
	add(name, a, b, {});
}
test.skip = (name, a, b) => add(name, a, b, { skip: true });
test.only = (name, a, b) => add(name, a, b, { only: true });
/**
* Thrown by every t.* call once a replay of a test trace reached its stop point (see --replay of a test's trace): the
* game holds there for the job to look at. A test that catches it gets it again from its next t.* call.
*/
var ReplayStop = class extends Error {
	constructor() {
		super("the replay stopped here");
		this.name = "ReplayStop";
	}
};
/** A failed expectation or a condition that did not come true in time. */
var TestFailure = class extends Error {
	state;
	constructor(message, state) {
		super(message);
		this.state = state;
		this.name = "TestFailure";
	}
};
var MAX_LOG = 2e3;
/** Log arguments as text: strings as they are, vectors as (x, y, z), nodes by name, errors by message, the rest as JSON. */
function logText(args) {
	const parts = [];
	for (const a of args) if (typeof a === "string") parts.push(a);
	else if (a instanceof Error) {
		if (!parts.some((p) => p.includes(a.message))) parts.push(`${a.name}: ${a.message}`);
	} else if (a instanceof THREE.Vector3) parts.push(`(${[
		a.x,
		a.y,
		a.z
	].map((x) => Math.round(x * 1e3) / 1e3).join(", ")})`);
	else if (a instanceof Node3D) parts.push(a.name || a.type);
	else parts.push(show(a));
	return parts.join(" ");
}
function show(v) {
	if (typeof v === "string") return JSON.stringify(v);
	try {
		const s = JSON.stringify(v, (_k, x) => typeof x === "number" ? Math.round(x * 1e3) / 1e3 : x && typeof x === "object" && "isVector3" in x ? [
			x.x,
			x.y,
			x.z
		] : x);
		return s === void 0 ? String(v) : s.length > 200 ? s.slice(0, 200) + "…" : s;
	} catch {
		return String(v);
	}
}
function deepEqual(a, b) {
	return show(a) === show(b);
}
var Expect = class Expect {
	value;
	negate;
	constructor(value, negate = false) {
		this.value = value;
		this.negate = negate;
	}
	get not() {
		return new Expect(this.value, !this.negate);
	}
	check(ok, what) {
		if (ok === this.negate) throw new TestFailure(`expected ${show(this.value)} ${this.negate ? "not " : ""}${what}`);
	}
	toBe(x) {
		this.check(Object.is(this.value, x), `to be ${show(x)}`);
	}
	toEqual(x) {
		this.check(deepEqual(this.value, x), `to equal ${show(x)}`);
	}
	toBeGreaterThan(x) {
		this.check(this.value > x, `to be greater than ${x}`);
	}
	toBeGreaterThanOrEqual(x) {
		this.check(this.value >= x, `to be at least ${x}`);
	}
	toBeLessThan(x) {
		this.check(this.value < x, `to be less than ${x}`);
	}
	toBeLessThanOrEqual(x) {
		this.check(this.value <= x, `to be at most ${x}`);
	}
	toBeCloseTo(x, digits = 2) {
		this.check(Math.abs(this.value - x) < Math.pow(10, -digits) / 2, `to be close to ${x} (${digits} digits)`);
	}
	toBeTruthy() {
		this.check(!!this.value, "to be truthy");
	}
	toBeFalsy() {
		this.check(!this.value, "to be falsy");
	}
	toBeNull() {
		this.check(this.value === null, "to be null");
	}
	toContain(x) {
		const v = this.value;
		this.check(typeof v?.includes === "function" && v.includes(x), `to contain ${show(x)}`);
	}
};
var TestContext = class {
	logs;
	/** The scripted input of the current start. */
	input;
	/** Where t.pointer and t.click left the pointer, in view pixels (the centre at a start). */
	pointerAt = [0, 0];
	shots = [];
	engine;
	/** Game time and ticks of the starts before the current one. */
	before = {
		time: 0,
		tick: 0
	};
	/** How many times the game was started in this test. */
	starts = 0;
	/** What the game threw in the starts before the current one, with the start (1 for the first). */
	earlierErrors = [];
	/** @internal t.* calls that run the game or wait on the engine, in flight: the stall check in runOne waits meanwhile. */
	busy = 0;
	/** @internal the stall check's delivery of the loads the test waits for: stepping waits for it to end. */
	delivering = Promise.resolve();
	/** @internal where a replay of this test stops (null: it runs to its end). */
	stopAt = null;
	/** @internal the replay reached its stop point: the game holds, and every t.* call throws ReplayStop. */
	stopped = false;
	/** @internal called once when the replay stops. */
	onStop = () => {};
	constructor(engine, logs = []) {
		this.logs = logs;
		this.engine = engine;
	}
	/** Throws ReplayStop once the replay has stopped. */
	halt() {
		if (this.stopped) throw new ReplayStop();
	}
	/** Whether the replay is at its stop point (the current start is the one it stops in, at its tick): it stops there. */
	reached() {
		const s = this.stopAt;
		if (this.stopped || !s || this.starts !== s.start || this.tree.tick < s.tick) return this.stopped;
		this.stopped = true;
		this.onStop();
		return true;
	}
	/** Runs a t.* call that moves the game or waits on the engine (its synchronous part at once), counted in `busy`. */
	async moving(fn) {
		this.halt();
		this.busy++;
		try {
			return await fn();
		} finally {
			this.busy--;
		}
	}
	/** Steps the game once the stall check's delivery at this boundary has ended; a replay stops at its stop point. */
	async step(ticks) {
		await this.delivering;
		if (!this.stopAt) return this.engine.step(ticks);
		for (let i = 0; i < ticks; i++) {
			if (this.reached()) throw new ReplayStop();
			await this.engine.step(1);
		}
		if (this.reached()) throw new ReplayStop();
	}
	/** Starts the game over: a scene (the main one by default) and a seed (the game's by default). */
	start(scene, opts = {}) {
		return this.moving(() => this.startNow(scene, opts));
	}
	async startNow(scene, opts) {
		if (this.starts > 0) {
			this.before.time += this.tree.time;
			this.before.tick += this.tree.tick;
			for (const e of this.tree.trace.errors.values()) this.earlierErrors.push({
				...e,
				start: this.starts
			});
		}
		this.starts++;
		this.input = new ScriptedInput();
		const [vw, vh] = this.engine.header.view;
		this.pointerAt = [vw / 2, vh / 2];
		this.engine.loadPolicy = { kind: "all" };
		await this.engine.start({
			scene,
			seed: opts.seed,
			source: this.input
		});
		if (this.starts > 1) this.pushLog({
			t: 0,
			text: `t.start(): ${this.tree.currentPath ?? scene ?? this.engine.header.main}, seed ${this.tree.random.seed} (times below count from this start)`
		});
		const trace = this.tree.trace;
		for (const e of trace.events) if (e.kind === "print" && !e.fromConsole) this.pushLog({
			t: e.t,
			text: e.text ?? ""
		});
		else if (e.kind === "warn") this.pushLog({
			t: e.t,
			text: e.text ?? "",
			level: "warn"
		});
		else if (e.kind === "error") this.pushLog({
			t: e.t,
			text: `${e.node ? e.node + ": " : ""}${e.text ?? ""}`,
			level: "error"
		});
		trace.echo = true;
		await texturesLoaded();
		if (this.reached()) throw new ReplayStop();
	}
	get tree() {
		return this.engine.tree;
	}
	/** Game time since the current start. */
	get time() {
		return this.tree.time;
	}
	get tick() {
		return this.tree.tick;
	}
	/** Game time over every start of this test. */
	get totalTime() {
		return this.before.time + this.tree.time;
	}
	get totalTicks() {
		return this.before.tick + this.tree.tick;
	}
	/** What the game threw over every start of this test, with the start (1 for the first). */
	get gameErrors() {
		return [...this.earlierErrors, ...[...this.tree.trace.errors.values()].map((e) => ({
			...e,
			start: this.starts
		}))];
	}
	/** Logs values with the game time; the report shows them under the test. */
	log(...args) {
		this.halt();
		this.pushLog({
			t: this.time,
			text: logText(args)
		});
	}
	/** @internal */
	pushLog(line) {
		if (this.logs.length < MAX_LOG) this.logs.push(line);
	}
	/**
	* The input of the current start as a recording: `draum see --replay` shows any moment of it. It starts in the
	* scene the start began with, also when the game has changed scene since. Its hashes end with the state now (the
	* test's end, where a replay of the trace to its end compares).
	*/
	recording() {
		const t = this.tree;
		const h = this.engine.header;
		const input = [...t.input.recording];
		return {
			format: 1,
			game: h.name,
			scene: this.engine.startScene,
			seed: t.random.seed,
			tickRate: h.tickRate,
			ticks: t.tick,
			input,
			harness: 1,
			io: true,
			hashes: timeline(t)
		};
	}
	/** A node by name; fails the test when there is none. */
	find(name) {
		this.halt();
		const n = this.tree.find(name);
		if (!n) throw new TestFailure(`no node named "${name}" at ${this.time.toFixed(2)} s`);
		return n;
	}
	/** Holds an action from now on (strength 0 to 1). */
	hold(action, strength = 1) {
		this.halt();
		this.known(action);
		this.input.set(this.tick, action, strength);
	}
	release(action) {
		this.halt();
		this.input.set(this.tick, action, 0);
	}
	/** Presses an action for a moment (0.1 s by default) starting now. */
	press(action, seconds = .1) {
		this.halt();
		this.known(action);
		this.input.set(this.tick, action, 1);
		this.input.set(this.tick + Math.max(1, Math.round(seconds / this.tree.dt)), action, 0);
	}
	/** Sets actions every tick from the game state (a bot): return { action: true / strength }. null stops it. */
	drive(fn) {
		this.halt();
		this.input.drive = fn ? () => fn(this.tree) : null;
	}
	known(action) {
		if (!(action in this.engine.inputMap)) throw new TestFailure(`no action "${action}" in game.js input (actions: ${Object.keys(this.engine.inputMap).join(", ")})`);
	}
	/**
	* Presses a key (a KeyboardEvent.code like 'KeyR' or 'Space') from the next tick for this long, one tick by default:
	* the game's keydown and keyup listeners get it, and the actions bound to the key are held meanwhile.
	*/
	key(code, seconds = this.tree.dt) {
		this.halt();
		if (!isKeyCode(code)) throw new TestFailure(`t.key("${code}"): "${code}" is not a KeyboardEvent code (${KEY_CODE_EXAMPLES})`);
		this.input.set(this.tick, `key:${code}`, 1);
		this.input.set(this.tick + Math.max(1, Math.round(seconds / this.tree.dt)), `key:${code}`, 0);
	}
	click(target, y = 0) {
		this.halt();
		let at;
		if (typeof target === "string") {
			const found = clickEntries(this.tick, target);
			if (found === "none") throw new TestFailure(`t.click("${target}"): no element matches in the page (elements with ids: ${stageIds()})`);
			if (found === "hidden") throw new TestFailure(`t.click("${target}"): "${target}" matches an element that is not shown (0×0)`);
			const [vw, vh] = this.engine.header.view;
			this.pointerAt = [found[0][2] * vw, found[1][2] * vh];
			at = found.slice(0, 2);
		} else at = this.moveTo(target, y, false);
		this.input.add([
			...at,
			[
				this.tick,
				"pointer:down",
				0
			],
			[
				this.tick,
				"pointer:up",
				0
			],
			[
				this.tick,
				"pointer:click",
				0
			]
		]);
	}
	/**
	* Moves the pointer to a point of the view, in pixels, at the next tick; `down` presses the button there (true) or
	* releases it (false). The move's movementX and movementY are the distance from where the pointer was, so under
	* pointer lock it turns a mouse-look camera.
	*/
	pointer(x, y, opts = {}) {
		this.halt();
		const moves = this.moveTo(x, y, true);
		if (opts.down !== void 0) moves.push([
			this.tick,
			opts.down ? "pointer:down" : "pointer:up",
			opts.button ?? 0
		]);
		this.input.add(moves);
	}
	/** Turns the mouse wheel at the next tick: deltaY in pixels (positive scrolls down). */
	wheel(dy) {
		this.halt();
		this.input.set(this.tick, "wheel:y", dy);
	}
	/** The entries that put the pointer at a point of the view (with a pointermove, and its movement, when `move`). */
	moveTo(x, y, move) {
		const [vw, vh] = this.engine.header.view;
		const [dx, dy] = [x - this.pointerAt[0], y - this.pointerAt[1]];
		this.pointerAt = [x, y];
		const t = this.tick;
		const out = [[
			t,
			"pointer:x",
			Math.round(x / vw * 1e4) / 1e4
		], [
			t,
			"pointer:y",
			Math.round(y / vh * 1e4) / 1e4
		]];
		if (!move) return out;
		if (dx) out.push([
			t,
			"pointer:dx",
			dx
		]);
		if (dy) out.push([
			t,
			"pointer:dy",
			dy
		]);
		out.push([
			t,
			"pointer:move",
			1
		]);
		return out;
	}
	/** Runs the game for this many seconds. */
	wait(seconds) {
		return this.moving(() => this.step(Math.max(0, Math.round(seconds / this.tree.dt))));
	}
	ticks(n) {
		return this.moving(() => this.step(n));
	}
	/**
	* Runs the game until fn(tree) is true; fails if it is not within `within` seconds (default 10), with the notable
	* nodes as they were when it gave up. Returns the time.
	*/
	until(fn, opts = {}) {
		return this.moving(() => this.untilNow(fn, opts.within ?? 10));
	}
	async untilNow(fn, within) {
		const tree = this.tree;
		const end = tree.time + within;
		for (;;) {
			if (fn(tree)) return tree.time;
			if (tree.ended) throw new TestFailure(`the game ended (quit ${show(tree.ended.result)}) at ${tree.time.toFixed(2)} s before this came true: ${src(fn)}`, notableNodes(tree));
			if (tree.time >= end - 1e-9) throw new TestFailure(`not true within ${within} s (at ${tree.time.toFixed(2)} s): ${src(fn)}`, notableNodes(tree));
			await this.step(1);
		}
	}
	expect(value) {
		this.halt();
		return new Expect(value);
	}
	/** Saves a screenshot of now (under the CLI), and returns its path. With `{ hideHud }`, the HUD overlays are left out — a clean 3D frame. */
	shot(label = `t${this.time.toFixed(2)}`, opts = {}) {
		return this.moving(() => this.shotNow(label, opts.hideHud ?? false));
	}
	async shotNow(label, hideHud) {
		await texturesLoaded();
		this.engine.render();
		if (!window.__draumShot) return null;
		const p = await window.__draumShot(label, hideHud);
		this.shots.push(p);
		return p;
	}
	print(...args) {
		this.halt();
		this.tree.print(...args);
	}
};
function src(fn) {
	const s = fn.toString().replace(/\s+/g, " ");
	return s.length > 160 ? s.slice(0, 160) + "…" : s;
}
/** @internal the page runs these */
function takeTests() {
	const out = registered.splice(0);
	const only = out.filter((t) => t.only);
	return only.length ? only : out;
}
/** How long a test may wait, outside t.* calls, for something only game time brings before it fails. */
var STALL_MS = 2e3;
var POLL_MS = 100;
var STALL = "the test is waiting for game time, which moves only in t.wait, t.ticks and t.until. A setTimeout or requestAnimationFrame in a test is on game time too: wait with await t.wait(seconds), or with await t.until(fn) for a condition";
/**
* Runs a test function. Outside t.* calls the game does not tick, so a load the test waits for is delivered at the
* boundary the game stopped at (as the next tick would deliver it), and a test that waits STALL_MS for anything else
* fails: no tick would ever come.
*/
async function runFn(fn, t, engine) {
	let done = false;
	const run = (async () => fn(t))().finally(() => done = true);
	const stopped = new Promise((resolve) => t.onStop = resolve);
	const stalled = new Promise((_, reject) => {
		let idle = 0;
		const check = () => {
			if (done || t.stopped) return;
			if (t.busy > 0) idle = 0;
			else if (io.pending() > 0) {
				idle = 0;
				t.busy++;
				t.delivering = io.settle(t.tree, engine.loadPolicy).finally(() => t.busy--);
			} else if ((idle += POLL_MS) >= STALL_MS) return reject(new TestFailure(STALL));
			natives.setTimeout(check, POLL_MS);
		};
		natives.setTimeout(check, POLL_MS);
	});
	await Promise.race([
		run,
		stalled,
		stopped
	]);
}
var LEVELS = [
	"log",
	"info",
	"debug",
	"warn",
	"error"
];
/** Sends console output to fn while a test runs (and still to the console); returns the function that puts it back. */
function captureConsole(fn) {
	const saved = LEVELS.map((l) => console[l]);
	for (const [i, level] of LEVELS.entries()) console[level] = (...args) => {
		fn(level, args);
		saved[i].apply(console, args);
	};
	return () => LEVELS.forEach((l, i) => console[l] = saved[i]);
}
/**
* A game error is in the log once, the first time it happened. Each one that happened again gets a line after that
* one with how many times, as a run's report counts them. The first line stays as the page's console printed it.
*/
function countErrors(logs, errors) {
	const used = /* @__PURE__ */ new Set();
	for (const e of errors) {
		const i = logs.findIndex((l) => l.level === "error" && !used.has(l) && l.t === e.t && l.text.includes(e.message) && (!e.at || l.text.includes(e.at)));
		if (i < 0) continue;
		used.add(logs[i]);
		if (e.count > 1) logs.splice(i + 1, 0, {
			t: e.t,
			text: `the error above happened ${e.count} times`
		});
	}
}
/**
* @internal Runs a test; with `stopAt` (a replay of its trace) it stops there and the game holds, the result marked
* `stopped`.
*/
async function runOne(t, stopAt = null) {
	const engine = getEngine();
	if (!engine) throw new Error("no game is loaded");
	const started = natives.now();
	if (t.skip) return {
		name: t.name,
		ok: true,
		skipped: true,
		time: 0,
		tick: 0,
		ms: 0,
		shots: [],
		logs: [],
		starts: 0,
		recording: null
	};
	const logs = [];
	const restore = captureConsole((level, args) => {
		if (logs.length < MAX_LOG) logs.push({
			t: engine.tree?.time ?? 0,
			text: logText(args),
			...level === "log" ? {} : { level }
		});
	});
	try {
		const ctx = new TestContext(engine, logs);
		ctx.stopAt = stopAt;
		const done = () => {
			countErrors(logs, ctx.gameErrors);
			return {
				time: ctx.totalTime,
				tick: ctx.totalTicks,
				ms: natives.now() - started,
				shots: ctx.shots,
				logs,
				starts: ctx.starts,
				recording: ctx.recording()
			};
		};
		try {
			for (const [k, v] of Object.entries(t.storage ?? {})) localStorage.setItem(k, v);
			await ctx.start();
			await runFn(t.fn, ctx, engine);
			if (ctx.stopped) return {
				name: t.name,
				ok: true,
				stopped: true,
				...done()
			};
			const errors = ctx.gameErrors;
			if (errors.length) {
				const e = errors[0];
				const start = ctx.starts > 1 ? ` in start ${e.start} of ${ctx.starts}, at ${e.t.toFixed(2)} s` : "";
				return {
					name: t.name,
					ok: false,
					error: `the game threw: ${e.message}${e.node ? ` (${e.node}, in ${e.during})` : ""}${start}`,
					at: e.at,
					...done()
				};
			}
			return {
				name: t.name,
				ok: true,
				...done()
			};
		} catch (e) {
			if (e instanceof ReplayStop) return {
				name: t.name,
				ok: true,
				stopped: true,
				...done()
			};
			const err = e;
			const at = locate(e).at?.replace(/:\d+$/, "");
			return {
				name: t.name,
				ok: false,
				error: err instanceof TestFailure ? err.message : `${err?.name ?? "Error"}: ${err?.message ?? String(e)}`,
				at,
				...err instanceof TestFailure && err.state ? { state: {
					...err.state,
					time: ctx.time
				} } : {},
				...done()
			};
		}
	} finally {
		restore();
	}
}
export { takeTests as a, classFiles as c, notableNodes as d, propsNow as f, snapshot as g, setField as h, runOne as i, evalPath as l, serial as m, TestContext as n, test as o, scriptName as p, TestFailure as r, brief as s, ReplayStop as t, inspect as u };
