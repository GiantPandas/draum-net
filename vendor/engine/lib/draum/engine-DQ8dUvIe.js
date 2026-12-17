import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d-deterministic-compat";
import { loadSafe } from "skap/runtime";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { InstancedMesh2 } from "@three.ez/instanced-mesh";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ZZFX } from "zzfx";
// src/engine/trace.ts
var EVENT_CAP = 2e4;
/** Errors whose message starts with their own site, found by the engine: their stack gives no second one. */
var sited = /* @__PURE__ */ new WeakSet();
/** @internal marks an error whose message starts with its site (a reserved field's line) and returns it. */
function sitedError(e) {
	sited.add(e);
	return e;
}
/**
* The file and line of an error, from its stack: the first frame in the game's own files. An error whose message
* starts with its site has none apart.
*/
function locate(e) {
	const err = e;
	const message = err && typeof err === "object" && "message" in err ? `${err.name && err.name !== "Error" ? err.name + ": " : ""}${err.message}` : String(e);
	if (sited.has(err)) return { message };
	const m = ((err && typeof err === "object" && typeof err.stack === "string" ? err.stack : "") || "").match(/\/g\/\d+\/([^\s)]+?):(\d+):(\d+)/);
	return m ? {
		message,
		at: `${decodeURIComponent(m[1])}:${m[2]}:${m[3]}`
	} : { message };
}
var Trace = class {
	events = [];
	dropped = 0;
	errors = /* @__PURE__ */ new Map();
	samples = [];
	perf = {
		ticks: 0,
		firstTick: 0,
		script: 0,
		physics: 0,
		total: 0,
		maxTick: 0,
		maxTickAt: 0
	};
	/** Signals by "node.signal": how many, first and last time. */
	signalCounts = /* @__PURE__ */ new Map();
	/** Echo prints and errors to the console (live play). */
	echo = true;
	add(e) {
		if (e.kind === "signal") {
			const key = `${e.node}.${e.name}`;
			const c = this.signalCounts.get(key);
			if (c) {
				c.count++;
				c.last = e.t;
			} else this.signalCounts.set(key, {
				count: 1,
				first: e.t,
				last: e.t
			});
		}
		if (this.events.length < EVENT_CAP) this.events.push(e);
		else this.dropped++;
	}
	/**
	* Adds a warning unless one with its rule and site is in (a rule warning with no site, or one with no rule: its text);
	* returns whether it was added. `about` is what a warning about names names (misspelt actions or a sound): such a
	* warning is kept once per rule, site and names, so each misspelt name asked for at one line gets its own.
	*/
	warn(e, about) {
		const key = e.rule && e.at ? `${e.rule}@${e.at}${about === void 0 ? "" : `#${about}`}` : `${e.rule ?? ""}:${e.text}`;
		if (this.warned.has(key)) return false;
		this.warned.add(key);
		this.add(e);
		return true;
	}
	warned = /* @__PURE__ */ new Set();
	error(e, tick, t, node, during, extra = {}) {
		const found = locate(e);
		const message = found.message;
		const at = extra.at ?? found.at;
		const key = `${message}@${at ?? ""}`;
		const rec = this.errors.get(key);
		if (rec) rec.count++;
		else {
			this.errors.set(key, {
				message,
				at,
				node,
				during,
				rule: extra.rule,
				count: 1,
				tick,
				t
			});
			this.add({
				tick,
				t,
				kind: "error",
				node,
				text: `${at ? at + ": " : ""}${message}`
			});
			if (this.echo) console.error(`${node ? node + ": " : ""}${during ? `in ${during}: ` : ""}${message}${at ? ` (${at})` : ""}`, e);
		}
	}
	/** After a tick: `tick` is the count of ticks done, so the first is 1. */
	tickDone(ms, scriptMs, physicsMs, tick) {
		const p = this.perf;
		if (tick === 1) {
			p.firstTick = ms;
			return;
		}
		p.ticks++;
		p.total += ms;
		p.script += scriptMs;
		p.physics += physicsMs;
		if (ms > p.maxTick) {
			p.maxTick = ms;
			p.maxTickAt = tick;
		}
	}
};
// src/engine/harness/natives.ts
/**
* The browser's own clock, timers, frames, fetch, listeners and random numbers, taken when this module loads: before
* the harness patches the globals at the first boot. Engine code calls these, never the globals, which game code sees
* patched (game time, game timers, the seeded random numbers). Timer, frame and listener callbacks run in engine scope.
*/
var g = globalThis;
var nativeNow = performance.now.bind(performance);
var NativeDate = Date;
var nativeDateNow = Date.now;
var nativeSetTimeout = g.setTimeout.bind(g);
var nativeClearTimeout = g.clearTimeout.bind(g);
var nativeSetInterval = g.setInterval.bind(g);
var nativeClearInterval = g.clearInterval.bind(g);
var nativeRaf = g.requestAnimationFrame?.bind(g);
var nativeCancelRaf = g.cancelAnimationFrame?.bind(g);
var nativeIdle = g.requestIdleCallback?.bind(g);
var nativeCancelIdle = g.cancelIdleCallback?.bind(g);
var nativeFetch = g.fetch.bind(g);
var nativeAdd$1 = EventTarget.prototype.addEventListener;
var nativeRemove$1 = EventTarget.prototype.removeEventListener;
var nativeRandom = Math.random;
var nativeImageBitmap = g.createImageBitmap?.bind(g);
/** One MessageChannel for every yield: a message round trip runs after every microtask queued before it. */
var channel = null;
var waiting$1 = [];
var natives = {
	/** performance.now. */
	now: () => nativeNow(),
	/** Date.now. */
	dateNow: () => nativeDateNow(),
	/** The Date constructor. */
	Date: NativeDate,
	setTimeout(fn, ms) {
		return nativeSetTimeout(() => asEngine(fn), ms);
	},
	clearTimeout(id) {
		nativeClearTimeout(id);
	},
	setInterval(fn, ms) {
		return nativeSetInterval(() => asEngine(fn), ms);
	},
	clearInterval(id) {
		nativeClearInterval(id);
	},
	raf(fn) {
		return nativeRaf((t) => asEngine(() => fn(t)));
	},
	cancelRaf(id) {
		nativeCancelRaf(id);
	},
	/** requestIdleCallback where the browser has it. */
	idle(fn, opts) {
		return nativeIdle((d) => asEngine(() => fn(d)), opts);
	},
	cancelIdle(id) {
		nativeCancelIdle?.(id);
	},
	fetch: nativeFetch,
	createImageBitmap: nativeImageBitmap,
	/** addEventListener with fn run in engine scope; returns the function that removes it. */
	listen(target, type, fn, opts) {
		const wrapper = (e) => asEngine(() => fn(e));
		nativeAdd$1.call(target, type, wrapper, opts);
		return () => nativeRemove$1.call(target, type, wrapper, opts);
	},
	/** Math.random. */
	random: nativeRandom,
	/** Resolves after one MessageChannel round trip: every microtask queued before it has run. */
	yieldTask() {
		if (!channel) {
			channel = new MessageChannel();
			channel.port1.onmessage = () => waiting$1.shift()?.();
		}
		const c = channel;
		return new Promise((resolve) => {
			waiting$1.push(resolve);
			c.port2.postMessage(null);
		});
	}
};
var nextId = 1e9;
/**
* Where a function was first set: a loop that sets the same function again (a requestAnimationFrame loop) reuses the
* stack, which costs microseconds to take.
*/
var sites = /* @__PURE__ */ new WeakMap();
function siteOf(fn) {
	let at = sites.get(fn);
	if (!at) sites.set(fn, at = stackHere());
	return at;
}
/**
* The code after an `await` in a callback runs after the callback returns, as microtasks with no scope on the stack,
* where currentOwner() is the base owner (ctx.owner). A chain is a microtask queued just before the callback runs. It
* sets the base owner, so the microtasks the callback queued, which come right after it, see that owner. It also queues
* itself again before they run, so it is in front of the microtasks they queue in turn: the code after the next await
* keeps the owner too. After AWAITS rounds it stops. `done` marks a tick's last chain: it sets the base owner back to
* null in every round, and resolves after its last one.
*/
function chain$1(owner, done) {
	let round = 0;
	const run = () => {
		setBaseOwner(owner);
		if (round++ < 8) resolved.then(run);
		else done?.();
	};
	resolved.then(run);
}
/** Queues microtasks: a then on a settled promise costs a tenth of queueMicrotask. */
var resolved = Promise.resolve();
/** While the tree is paused, a node processes when it, or the nearest ancestor that says, has processMode 'always'. */
function runsWhilePaused(n) {
	for (let o = n; o; o = o.parent) {
		const mode = o.processMode;
		if (mode === "always") return true;
		if (mode === "pausable") return false;
	}
	return false;
}
var WHAT = {
	timeout: "a setTimeout",
	interval: "a setInterval",
	raf: "a requestAnimationFrame callback",
	after: "a tree.after callback",
	nodeAfter: "this.after",
	idle: "a requestIdleCallback callback"
};
var Scheduler = class {
	tree;
	entries = /* @__PURE__ */ new Map();
	/** Animation frames in the order they were asked for. */
	rafs = [];
	seq = 0;
	/** The owner of the last chain queued in this tick's timer and frame phases (undefined: none yet). */
	chained = void 0;
	constructor(tree) {
		this.tree = tree;
	}
	add(kind, fn, delaySeconds, args = [], opts = {}) {
		const t = this.tree;
		const owner = opts.owner !== void 0 ? opts.owner : currentOwner();
		let scope = opts.scope ?? (kind === "timeout" || kind === "after" || kind === "idle" || !owner ? "scene" : "node");
		if (owner?._autoload) scope = "tree";
		const clock = owner && runsWhilePaused(owner) ? "all" : "active";
		const steps = Math.max(1, Math.round(delaySeconds / t.dt));
		const e = {
			id: nextId++,
			kind,
			due: (clock === "all" ? t.tick : t.activeTick) + steps,
			clock,
			seq: this.seq++,
			period: kind === "interval" ? steps : 0,
			fn,
			args,
			owner,
			scope,
			at: siteOf(fn)
		};
		this.entries.set(e.id, e);
		if (kind === "raf") this.rafs.push(e);
		return e.id;
	}
	cancel(id) {
		const e = this.entries.get(id);
		if (!e) return false;
		this.remove(e);
		return true;
	}
	remove(e) {
		this.entries.delete(e.id);
		if (e.kind === "raf") {
			const i = this.rafs.indexOf(e);
			if (i >= 0) this.rafs.splice(i, 1);
		}
	}
	/**
	* The timer phase of a tick: every timer due on its own clock, in the order they were set. Pausable timers wait while
	* the tick is paused (tree._tickPaused: the pause state the tick began with, as the nodes saw it).
	*/
	fire(tree) {
		const paused = tree._tickPaused;
		const due = [];
		for (const e of this.entries.values()) {
			if (e.kind === "raf") continue;
			if (e.clock === "all" ? e.due <= tree.tick : !paused && e.due <= tree.activeTick) due.push(e);
		}
		if (!due.length) return;
		due.sort((a, b) => a.seq - b.seq);
		for (const e of due) {
			if (!this.entries.has(e.id)) continue;
			if (orphan(tree, e)) {
				this.remove(e);
				continue;
			}
			if (e.kind === "interval") {
				e.due += e.period;
				e.seq = this.seq++;
			} else this.entries.delete(e.id);
			this.call(tree, e, e.args);
		}
	}
	/** The animation-frame phase, right after the timers: the frames asked for before it began, cb(game ms). */
	frame(tree) {
		if (!this.rafs.length) return;
		const paused = tree._tickPaused;
		const list = this.rafs;
		this.rafs = [];
		const kept = [];
		for (const e of list) {
			if (!this.entries.has(e.id)) continue;
			if (paused && e.clock !== "all") {
				kept.push(e);
				continue;
			}
			this.entries.delete(e.id);
			if (!orphan(tree, e)) this.call(tree, e, [tree.time * 1e3]);
		}
		this.rafs = kept.concat(this.rafs);
	}
	/**
	* After the frame phase: the base owner goes back to null behind the code after the awaits of this tick's callbacks.
	* The promise resolves once the chains have run (Engine.tick waits for it); null when no callback had an owner.
	*/
	endChains() {
		if (this.chained === void 0) return null;
		this.chained = void 0;
		return new Promise((resolve) => chain$1(null, resolve));
	}
	call(tree, e, args) {
		if (e.owner !== (this.chained ?? null)) chain$1(this.chained = e.owner);
		try {
			tree._settle(asGame(e.owner, () => e.fn(...args)), e.owner, this.context(e));
		} catch (err) {
			tree._error(err, e.owner, this.context(e));
		}
	}
	/** "a setTimeout set at scripts/x.js:12:5 by Probe, which left the tree at 3.250 s": the `during` of its errors. */
	context(e) {
		const site = callSite(e.at);
		let s = WHAT[e.kind] + (site ? ` set at ${site}` : "");
		const o = e.owner;
		if (o) {
			s += ` by ${o.name || o.constructor.name}`;
			if (o.tree !== this.tree && o._leftAt !== null) {
				s += `, which left the tree at ${o._leftAt.toFixed(3)} s`;
				if (e.scope === "scene") s += "; this.after(seconds, fn) is cancelled when its node leaves";
			}
		}
		return s;
	}
	/** Cancels the node-scoped entries of a node that left the tree; returns how many. */
	cancelOwner(node) {
		let n = 0;
		for (const e of [...this.entries.values()]) if (e.owner === node && e.scope === "node") {
			this.remove(e);
			n++;
		}
		return n;
	}
	/** A mark: timers set from now on have this id or a larger one. */
	mark() {
		return nextId;
	}
	/**
	* Cancels the scene-scoped entries (a scene change), except those set from mark `from` up to mark `to` (the next
	* scene's constructors set them); returns how many.
	*/
	cancelScene(from = 1e400, to = 1e400) {
		let n = 0;
		for (const e of [...this.entries.values()]) if (e.scope === "scene" && (e.id < from || e.id >= to)) {
			this.remove(e);
			n++;
		}
		return n;
	}
	/**
	* Gives the ownerless entries set since `since` (a mark) to an autoload: its constructor set them. They count on its
	* clock from now on.
	*/
	adopt(since, owner) {
		const clock = runsWhilePaused(owner) ? "all" : "active";
		const t = this.tree;
		for (const e of this.entries.values()) {
			if (e.owner !== null || e.id < since) continue;
			e.owner = owner;
			e.scope = "tree";
			if (e.clock !== clock) {
				e.due += clock === "all" ? t.tick - t.activeTick : t.activeTick - t.tick;
				e.clock = clock;
			}
		}
	}
	/** Cancels everything (the tree ends). */
	cancelAll() {
		this.entries.clear();
		this.rafs = [];
	}
	counts() {
		const c = {
			timeout: 0,
			interval: 0,
			raf: 0,
			after: 0
		};
		for (const e of this.entries.values()) if (e.kind === "timeout" || e.kind === "idle") c.timeout++;
		else if (e.kind === "interval") c.interval++;
		else if (e.kind === "raf") c.raf++;
		else c.after++;
		return c;
	}
};
/** A node's entry whose node is out of the tree: it left (and its code set this after), or it never came in. */
function orphan(tree, e) {
	return e.scope === "node" && e.owner.tree !== tree;
}
// src/engine/harness/clock.ts
/**
* One game clock. In game code (and in draws) performance.now() is tree.time × 1000, Date.now() and new Date() are
* EPOCH plus that, and setTimeout, setInterval, requestAnimationFrame and requestIdleCallback go to the tree's
* scheduler, so they fire on ticks. THREE.Clock and THREE.Timer read performance.now and follow. Outside game code
* (before the first start, in the engine) they are the browser's own.
*/
/** What new Date() gives at game time 0. */
var EPOCH = Date.UTC(2026, 0, 1);
var BUSY_LIMIT = 1e5;
var BUSY_MESSAGE = "performance.now() is game time and does not move inside a tick, so this loop never ends. Wait with this.after(seconds, fn), setTimeout or a Timer node";
var STRING_TIMER = "setTimeout with a string of code is not supported: pass a function";
/** Clock reads by game code since the last task: a loop that waits on the clock runs them up within one tick. */
var reads = 0;
var resetReads = () => reads = 0;
/** Game milliseconds for game code and draws; null elsewhere. */
function gameMs() {
	if (ctx.render) return ctx.render.time * 1e3;
	if (!inGame()) return null;
	if (reads++ === 0) queueMicrotask(resetReads);
	if (reads > BUSY_LIMIT) {
		reads = 0;
		throw new Error(BUSY_MESSAGE);
	}
	return ctx.tree.time * 1e3;
}
function now() {
	return gameMs() ?? natives.now();
}
function dateNow() {
	const ms = gameMs();
	return ms === null ? natives.dateNow() : EPOCH + ms;
}
function handler(fn) {
	if (typeof fn !== "function") throw new TypeError(STRING_TIMER);
	return fn;
}
function scheduler() {
	return ctx.tree.scheduler;
}
/** A clear with a scheduler id goes to the running tree (a no-op for an id of another tree); smaller ids are the browser's. */
function clearWith(native) {
	return (id) => {
		if (typeof id === "number" && id >= 1e9) ctx.tree?.scheduler.cancel(id);
		else if (id !== void 0) native(id);
	};
}
function installClock() {
	const g = globalThis;
	Object.defineProperty(performance, "now", {
		value: now,
		writable: true,
		configurable: true
	});
	const NativeDate = natives.Date;
	g.Date = new Proxy(NativeDate, {
		construct(target, args, newTarget) {
			if (args.length === 0) {
				const ms = gameMs();
				if (ms !== null) return Reflect.construct(target, [EPOCH + ms], newTarget);
			}
			return Reflect.construct(target, args, newTarget);
		},
		apply(target, self, args) {
			const ms = gameMs();
			return ms === null ? Reflect.apply(target, self, args) : new NativeDate(EPOCH + ms).toString();
		},
		get(target, key, receiver) {
			return key === "now" ? dateNow : Reflect.get(target, key, receiver);
		}
	});
	g.setTimeout = function setTimeout(fn, ms = 0, ...args) {
		const f = handler(fn);
		if (inGame()) return scheduler().add("timeout", f, Number(ms) / 1e3 || 0, args);
		return natives.setTimeout(() => f(...args), ms);
	};
	g.setInterval = function setInterval(fn, ms = 0, ...args) {
		const f = handler(fn);
		if (inGame()) return scheduler().add("interval", f, Number(ms) / 1e3 || 0, args);
		return natives.setInterval(() => f(...args), ms);
	};
	g.clearTimeout = clearWith(natives.clearTimeout);
	g.clearInterval = clearWith(natives.clearInterval);
	g.requestAnimationFrame = function requestAnimationFrame(cb) {
		const f = handler(cb);
		if (inGame()) return scheduler().add("raf", f, 0);
		return natives.raf((t) => f(t));
	};
	g.cancelAnimationFrame = clearWith(natives.cancelRaf);
	g.requestIdleCallback = function requestIdleCallback(cb, opts) {
		const f = handler(cb);
		if (inGame()) return scheduler().add("idle", () => f({
			didTimeout: false,
			timeRemaining: () => 1
		}), 0);
		return natives.idle((d) => f(d), opts);
	};
	g.cancelIdleCallback = clearWith(natives.cancelIdle);
}
// src/engine/harness/io.ts
/**
* Sends the device entries of a replayed tick up to the n-th (devices.ts fills it in): an entry recorded after a
* delivery reaches the game after that delivery, as it did live.
*/
var devicesHook = { upTo: async () => {} };
var TIMEOUT_MS = 1e4;
/** The loads of the running tree, in issue order (a new start drops the old tree's). */
var ops = [];
/** How many loads each tree has issued. */
var issued = /* @__PURE__ */ new WeakMap();
/** The settles waiting for a load to finish (two can wait at once: a start's, and the tick its tree replaced). */
var waiting = /* @__PURE__ */ new Set();
var headless = false;
/** The engine of the page: a start reads its load policy. */
var engineOf = null;
function wakeAll() {
	for (const wake of [...waiting]) wake();
}
function finish(op, state, v) {
	if (op.state !== "pending") return;
	op.state = state;
	if (state === "done") op.value = v;
	else op.error = v;
	wakeAll();
}
/** Adds an op whose result `run` produces; `deliver` hands it to the game. */
function add$1(op, run) {
	const tree = ctx.tree;
	const seq = issued.get(tree) ?? 0;
	issued.set(tree, seq + 1);
	const full = {
		...op,
		owner: currentOwner(),
		tree,
		seq,
		at: stackHere(),
		state: "pending",
		started: natives.now()
	};
	ops.push(full);
	let p;
	try {
		p = asEngine(run);
	} catch (e) {
		p = Promise.reject(e);
	}
	p.then((v) => finish(full, "done", v), (e) => finish(full, "failed", e));
	return full;
}
function promised(op, run) {
	return new Promise((resolve, reject) => {
		add$1({
			...op,
			deliver: (o) => o.state === "done" ? resolve(o.value) : reject(o.error)
		}, run);
	});
}
/** The URL's path in the game folder (the page's base: `/g/<gen>/` when served, the build's root), or null. */
function gamePath(url) {
	const base = new URL(".", document.baseURI).href;
	const abs = new URL(url, document.baseURI).href;
	return abs.startsWith(base) ? decodeURIComponent(abs.slice(base.length).replace(/[?#].*$/, "")) : null;
}
function describe$3(url, loader) {
	const path = gamePath(url);
	const what = `"${path ?? url}"`;
	return {
		label: loader ? `load of ${what}` : `fetch(${what})`,
		what,
		path,
		url,
		byFetch: !loader
	};
}
/** The first frame under the patched function is three's (a loader), not the game's. */
function fromLoader(at) {
	const stack = at.stack ?? "";
	const three = stack.search(/\/lib\/three\//);
	const game = stack.search(/\/g\/\d+\//);
	return three >= 0 && (game < 0 || three < game);
}
/** A copy of a response whose body is already read, so body reads resolve in microtasks. */
async function buffered(res) {
	if (res.type === "opaque" || res.type === "opaqueredirect") return res;
	const body = res.status === 204 || res.status === 205 || res.status === 304 ? null : await res.arrayBuffer();
	const out = new Response(body, {
		status: res.status,
		statusText: res.statusText,
		headers: res.headers
	});
	for (const k of [
		"url",
		"redirected",
		"type",
		"ok"
	]) Object.defineProperty(out, k, {
		value: res[k],
		enumerable: true
	});
	return out;
}
/** load-404 and load-blocked, at the game's site of the load. */
function reportLoad(op, tree) {
	const at = callSite(op.at);
	const where = at ? ` at ${at}` : "";
	if (op.status === 404 && op.path !== null) {
		const hint = op.byFetch ? " (relative URLs resolve against the game folder)" : "";
		tree._warn(`${op.label} got 404${where}: the game folder has no ${op.path}${hint}`, op.owner ?? void 0, {
			rule: "load-404",
			at: at ?? void 0
		});
	} else if (op.network && headless && op.url !== null && op.path === null && new URL(op.url, document.baseURI).origin !== location.origin) tree._warn(`load of ${op.what} was blocked${where}: headless runs reach only the game folder; copy the file into it`, op.owner ?? void 0, {
		rule: "load-blocked",
		at: at ?? void 0
	});
}
async function deliver(op, tree) {
	reportLoad(op, tree);
	setBaseOwner(op.owner);
	try {
		asGame(op.owner, () => op.deliver(op));
	} catch (e) {
		const at = callSite(op.at);
		tree._error(e, op.owner, `the result of the ${op.label}${at ? ` from ${at}` : ""}`);
	}
	await natives.yieldTask();
	setBaseOwner(null);
}
/** Fails the loads pending for 10 s of wall time; returns the time to the next deadline, or null when none is pending. */
function watchdog(tree) {
	const now = natives.now();
	let next = null;
	for (const op of ops) {
		if (op.state !== "pending") continue;
		const left = op.started + TIMEOUT_MS - now;
		if (left > 0) {
			next = next === null ? left : Math.min(next, left);
			continue;
		}
		finish(op, "failed", /* @__PURE__ */ new Error("load timed out after 10 s"));
		const at = callSite(op.at);
		tree._error(/* @__PURE__ */ new Error(`a load did not finish in 10 s: ${op.what}${at ? ` from ${at}` : ""}; the run went on without it`), op.owner, void 0, {
			rule: "load-timeout",
			at: at ?? void 0
		});
	}
	return next;
}
/** Resolves when a load finishes, the tree is replaced, or at the next watchdog deadline. */
function changed(tree) {
	return new Promise((resolve) => {
		let timer = 0;
		const wake = () => {
			waiting.delete(wake);
			if (timer) natives.clearTimeout(timer);
			resolve();
		};
		waiting.add(wake);
		const next = watchdog(tree);
		if (!waiting.has(wake)) return;
		if (next === null) wake();
		else timer = natives.setTimeout(wake, next + 1);
	});
}
/** Records a delivery: one more on the entry of its kind just before it (no device entry between), or a new entry. */
function note(rec, tick, name) {
	const last = rec[rec.length - 1];
	if (last && last[0] === tick && last[1] === name && (name === "io" || name === "io:start")) rec[rec.length - 1] = [
		tick,
		name,
		last[2] + 1
	];
	else rec.push([
		tick,
		name,
		1
	]);
}
/**
* Delivers at the boundary before tree.tick (phase "tick"), or before the first tick (phase "start": every load the
* start began). Each delivery is recorded as it is made, so a device event that comes after it is recorded after it.
*/
async function run$1(tree, policy, phase) {
	const recorded = policy.kind === "recorded" && tree.tick <= (policy.until ?? 1e400) ? policy : null;
	const current = () => ctx.tree === tree;
	const rec = tree.input.recording;
	let delivered = 0;
	const give = async (op) => {
		const i = ops.indexOf(op);
		ops.splice(i, 1);
		delivered++;
		note(rec, tree.tick, phase === "start" ? "io:start" : i === 0 ? "io" : `io:${op.seq}`);
		await deliver(op, tree);
	};
	/** Delivers the n oldest as each finishes; returns how many, fewer when none is left to wait for. */
	const oldest = async (n) => {
		let k = 0;
		for (;;) {
			await natives.yieldTask();
			while (current() && k < n && ops.length && ops[0].state !== "pending") {
				await give(ops[0]);
				k++;
			}
			if (!current() || ops.length === 0 || k >= n) return k;
			await changed(tree);
		}
	};
	/** Delivers the load with this issue number once it finishes (none: this run never asked for it). */
	const picked = async (seq) => {
		for (;;) {
			await natives.yieldTask();
			const op = current() ? ops.find((o) => o.seq === seq) : void 0;
			if (!op) return;
			if (op.state !== "pending") return give(op);
			await changed(tree);
		}
	};
	const list = recorded?.byTick.get(tree.tick) ?? [];
	if (phase === "start") {
		while (list[0]?.start && current()) {
			const d = list.shift();
			await devicesHook.upTo(tree, d.after);
			await oldest(d.count);
		}
		await oldest(1e400);
		if (rec.every(([, name]) => name === "io:start")) rec.length = 0;
		return delivered;
	}
	if (recorded) {
		await natives.yieldTask();
		while (list.length && current()) {
			const d = list[0];
			await devicesHook.upTo(tree, d.after);
			if (d.seq !== null) await picked(d.seq);
			else {
				const k = await oldest(d.count);
				if (k < d.count) {
					d.count -= k;
					return delivered;
				}
			}
			list.shift();
		}
		await devicesHook.upTo(tree, 1e400);
		return delivered;
	}
	if (policy.kind === "live") {
		await natives.yieldTask();
		for (let op = ops.find((o) => o.state !== "pending"); op && current(); op = ops.find((o) => o.state !== "pending")) await give(op);
		return delivered;
	}
	await oldest(1e400);
	return delivered;
}
var io = {
	track(label, owner, start) {
		return new Promise((resolve, reject) => {
			const op = add$1({
				label,
				what: label,
				path: null,
				url: null,
				byFetch: false,
				deliver: (o) => o.state === "done" ? resolve(o.value) : reject(o.error)
			}, start);
			op.owner = owner;
		});
	},
	/** Delivers per the policy at the boundary before tree.tick, and records the deliveries. Returns how many were delivered. */
	settle(tree, policy) {
		return run$1(tree, policy, "tick");
	},
	/**
	* Until nothing is pending (the end of a start): every mode waits here. A replay first makes the start's recorded
	* deliveries, with the device entries that came between them.
	*/
	async settleAll(tree) {
		await run$1(tree, engineOf?.loadPolicy ?? { kind: "all" }, "start");
	},
	pending() {
		return ops.length;
	},
	/** A start replaced the tree: its loads are dropped (their nodes are gone), and a settle waiting on them returns. */
	drop(tree) {
		ops = ops.filter((o) => o.tree !== tree);
		wakeAll();
	}
};
/** Patches fetch, ImageLoader.load, createImageBitmap, decodeAudioData and img.decode() (once per page). */
function installIo(engine) {
	headless = engine.mode === "headless";
	engineOf = engine;
	const g = globalThis;
	g.fetch = function fetch(input, init) {
		if (!inGame()) return natives.fetch(input, init);
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		let op;
		const p = new Promise((resolve, reject) => {
			op = add$1({
				...describe$3(url, false),
				deliver: (o) => o.state === "done" ? resolve(o.value) : reject(o.error)
			}, () => natives.fetch(input, init).then((res) => {
				op.status = res.status;
				return buffered(res);
			}, (e) => {
				op.network = true;
				throw e;
			}));
		});
		if (fromLoader(op.at)) Object.assign(op, describe$3(url, true));
		return p;
	};
	const imageLoad = THREE.ImageLoader.prototype.load;
	const quiet = new THREE.LoadingManager();
	THREE.ImageLoader.prototype.load = function load(url, onLoad, onProgress, onError) {
		if (!inGame()) return imageLoad.call(this, url, onLoad, onProgress, onError);
		const resolved = this.manager.resolveURL(this.path !== void 0 ? this.path + url : url);
		const cached = THREE.Cache.get(`image:${resolved}`);
		if (cached?.complete === true) return imageLoad.call(this, url, onLoad, onProgress, onError);
		const native = Object.create(this, {
			path: { value: "" },
			manager: { value: quiet }
		});
		const manager = cached ? null : this.manager;
		manager?.itemStart(resolved);
		let result;
		const op = add$1({
			...describe$3(resolved, true),
			deliver: (o) => {
				if (o.state === "done") onLoad?.(o.value);
				else {
					onError?.(o.error);
					manager?.itemError(resolved);
				}
				manager?.itemEnd(resolved);
			}
		}, () => new Promise((resolve, reject) => {
			result = imageLoad.call(native, resolved, resolve, onProgress, (e) => {
				const entry = performance.getEntriesByName(new URL(resolved, document.baseURI).href).at(-1);
				if (entry?.responseStatus) op.status = entry.responseStatus;
				else op.network = true;
				reject(e);
			});
		}));
		return result;
	};
	g.createImageBitmap = function createImageBitmap(...args) {
		const call = () => natives.createImageBitmap(...args);
		if (!inGame()) return call();
		return promised({
			label: "createImageBitmap",
			what: "createImageBitmap",
			path: null,
			url: null,
			byFetch: false
		}, call);
	};
	const decode = BaseAudioContext.prototype.decodeAudioData;
	BaseAudioContext.prototype.decodeAudioData = function decodeAudioData(data, ok, err) {
		if (!inGame()) return decode.call(this, data, ok, err);
		const p = promised({
			label: "decodeAudioData",
			what: "decodeAudioData",
			path: null,
			url: null,
			byFetch: false
		}, () => decode.call(this, data));
		if (ok || err) p.then((b) => ok?.(b), (e) => err?.(e));
		return p;
	};
	const imgDecode = HTMLImageElement.prototype.decode;
	HTMLImageElement.prototype.decode = function decode() {
		if (!inGame()) return imgDecode.call(this);
		return promised({
			label: "img.decode()",
			what: "img.decode()",
			path: null,
			url: null,
			byFetch: false
		}, () => imgDecode.call(this));
	};
}
// src/engine/random.ts
/**
* The seeded random numbers of a game (sfc32). The same seed gives the same sequence on every machine, which is what
* makes runs and playtests reproducible. Inside the game page `Math.random` draws from the running tree's generator
* in game code (see harnessRandom).
*/
var Random = class {
	seed;
	/** Numbers drawn since it was made. */
	draws = 0;
	a = 0;
	b = 0;
	c = 0;
	d = 0;
	constructor(seed = 1) {
		this.seed = seed;
		let s = seed >>> 0;
		const next = () => {
			s = s + 0x9e3779b9 | 0;
			let z = s;
			z = Math.imul(z ^ z >>> 16, 0x85ebca6b);
			z = Math.imul(z ^ z >>> 13, 0xc2b2ae35);
			return (z ^ z >>> 16) >>> 0;
		};
		this.a = next();
		this.b = next();
		this.c = next();
		this.d = next();
		for (let i = 0; i < 12; i++) this.randf();
		this.draws = 0;
	}
	/** A float in [0, 1). */
	randf() {
		this.draws++;
		const t = (this.a + this.b | 0) + this.d | 0;
		this.d = this.d + 1 | 0;
		this.a = this.b ^ this.b >>> 9;
		this.b = this.c + (this.c << 3) | 0;
		this.c = this.c << 21 | this.c >>> 11;
		this.c = this.c + t | 0;
		return (t >>> 0) / 4294967296;
	}
	/** A float in [from, to). */
	randfRange(from, to) {
		return from + (to - from) * this.randf();
	}
	/** A whole number from `from` to `to`, both included. */
	randiRange(from, to) {
		return Math.floor(from + (to - from + 1) * this.randf());
	}
	/** A 32-bit unsigned whole number. */
	randi() {
		return Math.floor(this.randf() * 4294967296);
	}
	/** One item of a list. */
	pick(list) {
		return list[Math.floor(this.randf() * list.length)];
	}
	/** True with the given chance (0 to 1). */
	chance(p) {
		return this.randf() < p;
	}
	/** Shuffles a list in place and returns it. */
	shuffle(list) {
		for (let i = list.length - 1; i > 0; i--) {
			const j = Math.floor(this.randf() * (i + 1));
			[list[i], list[j]] = [list[j], list[i]];
		}
		return list;
	}
};
/** Module-scope code and the asset and shader builds at boot draw from this seed: the same numbers on every load. */
var BOOT_SEED = 31064081;
var boot = null;
var render = null;
/** A draw's stream: one per tree and tick, so a frame draws the same numbers at the same tick in every run. */
function renderStream(tree) {
	if (!render || render.tree !== tree || render.tick !== tree.tick) render = {
		tree,
		tick: tree.tick,
		rng: new Random(tree.random.seed ^ Math.imul(tree.tick, 0x9e3779b9))
	};
	return render.rng;
}
/**
* Math.random in the game page: the render stream in a draw, the tree's generator in game code, the boot stream while
* the game's modules load, the browser's own everywhere else (engine scope, the studio).
*/
function harnessRandom() {
	if (ctx.render) return renderStream(ctx.render).randf();
	if (inGame()) return ctx.tree.random.randf();
	if (ctx.booting && ctx.engineDepth === 0) return boot.randf();
	return natives.random();
}
/** Replaces Math.random once per page (at the first boot). */
function installRandom() {
	boot = new Random(BOOT_SEED);
	Math.random = harnessRandom;
}
/** Runs fn with the browser's own Math.random, for work that must not use up the game's numbers: engine scope. */
var withNativeRandom = asEngine;
// src/engine/harness/context.ts
/**
* Whose code is running: the engine's, the game's (and which node's), or a draw. The patched globals (clock, timers,
* frames, loads, Math.random) ask this to decide between the game's version and the browser's.
*
* - Game context: a tree runs and no engine scope is on the stack. Hooks, timer callbacks, load deliveries and the code
*   after an `await` in them all run here, with no scope on the stack or inside asGame.
* - Engine scope (asEngine): the page API, engine listeners and timers, the physics step. Everything is native inside.
* - Render scope (asRender): a draw. The clock is the game's; Math.random is a stream of its own per tick.
*/
var ctx = {
	started: false,
	booting: false,
	tree: null,
	engineDepth: 0,
	owner: null,
	render: null
};
/**
* Called around game code when its owner or the code it runs inside is an autoload's (a scene node's signal handler
* that an autoload's emit runs): enter gets the owner and the owner of the code around it, leave the owner. Leave is
* called exactly when enter was, even when the node became or stopped being an autoload's meanwhile. A change of the
* base owner (setBaseOwner) calls enter alone: the code of the old base owner ends there. U7 sets them.
*/
var scopeHooks = {};
/** Whether each open enterOwner called scopeHooks.enter, so its leaveOwner calls leave the same way. */
var hooked = [];
var installed$2 = false;
/** Patches the globals once per page (the first boot); every boot marks the page as booting. */
function install(engine) {
	ctx.booting = true;
	if (installed$2) return;
	installed$2 = true;
	installClock();
	installIo(engine);
	installRandom();
}
/** Runs fn as the engine: every patched API is native inside. */
function asEngine(fn) {
	const render = ctx.render;
	ctx.engineDepth++;
	ctx.render = null;
	try {
		return fn();
	} finally {
		ctx.engineDepth--;
		ctx.render = render;
	}
}
/**
* Runs an async fn as the engine to its end: the code after its awaits, and a module it imports as it evaluates, see
* every patched API native. Code that runs meanwhile with no scope on the stack counts as the engine's too, so the
* game must not tick until it ends (Engine.between holds it).
*/
async function asEngineUntilDone(fn) {
	ctx.engineDepth++;
	try {
		return await fn();
	} finally {
		ctx.engineDepth--;
	}
}
/** Runs fn as game code of `owner` (null: the game, no node), also inside an engine scope. */
function asGame(owner, fn) {
	const depth = ctx.engineDepth;
	const prev = ctx.owner;
	const render = ctx.render;
	ctx.engineDepth = 0;
	ctx.owner = owner;
	ctx.render = null;
	const hook = !!owner?._autoload || !!prev?._autoload;
	if (hook) scopeHooks.enter?.(owner, prev);
	try {
		return fn();
	} finally {
		if (hook) scopeHooks.leave?.(owner);
		ctx.engineDepth = depth;
		ctx.owner = prev;
		ctx.render = render;
	}
}
/** Runs fn as a draw of `tree`: game time, the render random stream, native timers. */
function asRender(tree, fn) {
	const prev = ctx.render;
	ctx.engineDepth++;
	ctx.render = tree;
	try {
		return fn();
	} finally {
		ctx.engineDepth--;
		ctx.render = prev;
	}
}
/** True when game code runs: a tree has started and no engine scope is on the stack. */
function inGame() {
	return ctx.started && ctx.tree !== null && ctx.engineDepth === 0;
}
function currentOwner() {
	return ctx.owner;
}
/**
* Sets the base owner: the owner of the code that runs with no scope on the stack (the code after an await, in a load's
* delivery window or a timer callback's chain). Only call it with no scope on the stack.
*/
function setBaseOwner(owner) {
	const prev = ctx.owner;
	if (prev === owner) return;
	ctx.owner = owner;
	if (owner?._autoload || prev?._autoload) scopeHooks.enter?.(owner, prev);
}
/**
* Inside a game scope (asGame), makes `n` the owner for one hook call; returns the owner to put back with leaveOwner.
* The tree's hook loops use it instead of asGame, which costs a closure per call.
*/
function enterOwner(n) {
	const prev = ctx.owner;
	ctx.owner = n;
	const hook = n._autoload || !!prev?._autoload;
	hooked.push(hook);
	if (hook) scopeHooks.enter?.(n, prev);
	return prev;
}
function leaveOwner(n, prev) {
	if (hooked.pop()) scopeHooks.leave?.(n);
	ctx.owner = prev;
}
/** An error made here, with a stack deep enough to reach the game's frame under the engine's own. */
function stackHere() {
	const V8Error = Error;
	const limit = V8Error.stackTraceLimit;
	V8Error.stackTraceLimit = 40;
	const e = /* @__PURE__ */ new Error();
	V8Error.stackTraceLimit = limit;
	return e;
}
/** The first frame of a game file in a stack: "scripts/x.js:12:5", or null (a static build has none). */
function callSite(err = stackHere()) {
	return locate(err).at ?? null;
}
// src/engine/harness/listeners.ts
var nativeAdd = EventTarget.prototype.addEventListener;
var nativeRemove = EventTarget.prototype.removeEventListener;
/**
* Each tree's listeners, held weakly: the target holds its listener's record (through the wrapper the browser holds),
* so a listener on an element the game let go goes with the element.
*/
var byTree = /* @__PURE__ */ new WeakMap();
/** Takes the records the garbage collector took out of their tree's list. */
var reaper = new FinalizationRegistry(({ set, ref }) => set.delete(ref));
/** A target's wrapped listeners, by type and capture, then by what the game passed: how removeEventListener finds one. */
var wrapped = /* @__PURE__ */ new WeakMap();
var keyOf$1 = (type, capture) => (capture ? "c:" : "b:") + type;
var captureOf = (opts) => typeof opts === "boolean" ? opts : !!opts?.capture;
function find(target, type, fn, capture) {
	return wrapped.get(target)?.get(keyOf$1(type, capture))?.get(fn);
}
var installed$1 = false;
/** How many game listeners were added on this page. */
var made$1 = 0;
/** A mark: listeners added from now on have this n or a larger one. */
function listenerMark() {
	return made$1;
}
/** Patches addEventListener and removeEventListener once per page (the first SceneTree does it). */
function installListeners() {
	if (installed$1) return;
	installed$1 = true;
	EventTarget.prototype.addEventListener = function(type, fn, opts) {
		if (!fn || !inGame()) return nativeAdd.call(this, type, fn, opts);
		add(this ?? globalThis, type, fn, opts);
	};
	EventTarget.prototype.removeEventListener = function(type, fn, opts) {
		const rec = fn ? find(this ?? globalThis, type, fn, captureOf(opts)) : void 0;
		if (rec) drop(rec);
		else nativeRemove.call(this, type, fn, opts);
	};
}
function add(target, type, fn, opts) {
	const capture = captureOf(opts);
	if (find(target, type, fn, capture)) return;
	const o = typeof opts === "object" ? opts : void 0;
	if (o?.signal?.aborted) return;
	const owner = currentOwner();
	const rec = {
		target,
		type,
		fn,
		capture,
		wrapper: function(e) {
			if (o?.once) forget(rec);
			if (rec.scope === "node" && rec.owner.tree !== rec.tree) return drop(rec);
			run(rec, this, e);
		},
		owner,
		scope: scopeOf(owner),
		at: stackHere(),
		tree: ctx.tree,
		n: made$1++,
		ref: null
	};
	rec.ref = new WeakRef(rec);
	nativeAdd.call(target, type, rec.wrapper, opts);
	let byKey = wrapped.get(target);
	if (!byKey) wrapped.set(target, byKey = /* @__PURE__ */ new Map());
	const key = keyOf$1(type, capture);
	let byFn = byKey.get(key);
	if (!byFn) byKey.set(key, byFn = /* @__PURE__ */ new Map());
	byFn.set(fn, rec);
	let set = byTree.get(rec.tree);
	if (!set) byTree.set(rec.tree, set = /* @__PURE__ */ new Set());
	set.add(rec.ref);
	reaper.register(rec, {
		set,
		ref: rec.ref
	});
	if (o?.signal) rec.unabort = natives.listen(o.signal, "abort", () => forget(rec));
}
/**
* The lifetime of what `owner`'s code makes: an autoload's lasts as long as the tree, a node's until it leaves. With no
* owner, or an owner that has left the tree already (its one-shot runs), it belongs to the scene.
*/
function scopeOf(owner) {
	if (!owner || owner.tree !== ctx.tree) return "scene";
	return owner._autoload ? "tree" : "node";
}
/** Runs the game's listener as its owner's code; an error goes to the tree with where the listener was added. */
function run(rec, self, e) {
	asGame(rec.owner, () => {
		try {
			const r = typeof rec.fn === "function" ? rec.fn.call(self, e) : rec.fn.handleEvent(e);
			rec.tree._settle(r, rec.owner, context(rec));
		} catch (err) {
			rec.tree._error(err, rec.owner, context(rec));
		}
	});
}
/** "a keydown listener added at scripts/x.js:9:5 by Probe": the `during` of its errors. */
function context(rec) {
	const site = callSite(rec.at);
	let s = `a ${rec.type} listener` + (site ? ` added at ${site}` : "");
	const o = rec.owner;
	if (o) {
		s += ` by ${o.name || o.constructor.name}`;
		if (o.tree !== rec.tree && o._leftAt !== null) s += `, which left the tree at ${o._leftAt.toFixed(3)} s`;
	}
	return s;
}
/** Forgets a record whose listener the browser no longer has. */
function forget(rec) {
	const byKey = wrapped.get(rec.target);
	const key = keyOf$1(rec.type, rec.capture);
	const byFn = byKey?.get(key);
	if (byFn?.get(rec.fn) === rec) {
		byFn.delete(rec.fn);
		if (!byFn.size) byKey.delete(key);
	}
	byTree.get(rec.tree)?.delete(rec.ref);
	rec.unabort?.();
	rec.unabort = void 0;
}
/** Removes a listener from its target and forgets it. */
function drop(rec) {
	nativeRemove.call(rec.target, rec.type, rec.wrapper, rec.capture);
	forget(rec);
}
/** Gives the ownerless listeners added since `since` (a mark) to an autoload: its constructor added them. */
function adoptListeners(tree, since, owner) {
	for (const rec of records(tree)) {
		if (rec.owner !== null || rec.n < since) continue;
		rec.owner = owner;
		rec.scope = "tree";
	}
}
/** Removes the tree's listeners that `test` picks; returns how many. */
function dropListeners(tree, test) {
	let n = 0;
	for (const rec of records(tree)) {
		if (!test(rec)) continue;
		drop(rec);
		n++;
	}
	return n;
}
/** The tree's listeners that are still there. */
function records(tree) {
	const out = [];
	for (const ref of byTree.get(tree) ?? []) {
		const rec = ref.deref();
		if (rec) out.push(rec);
	}
	return out;
}
// src/engine/reserved.ts
/**
* Names a script must not give its own fields. A node is a three.js Object3D and an engine Node3D: a script field named
* like one of their members (`id`, `type`, `children`, `parent`, `userData`, `tree`…) or like a member of the node's
* built-in class replaces what three.js and the engine keep there, and the node breaks. The builtin props (`name`,
* `position`, `visible`, `mass`…) are not in the list: a script sets them as fields or props. Nor are the hooks a
* script overrides (`ready`, `physicsProcess`, `process`, `exitTree`): a method or a field that holds a function
* (`process = (dt) => …`) both work.
*/
var names = /* @__PURE__ */ new Map();
/** Node3D's hooks, which a script overrides. */
var HOOKS = [
	"ready",
	"physicsProcess",
	"process",
	"exitTree"
];
/** The members of a class's instances: the own properties of `sample` and every name on the prototypes above it. */
function members(sample) {
	const out = new Set(Object.getOwnPropertyNames(sample));
	for (let p = Object.getPrototypeOf(sample); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) out.add(k);
	out.delete("constructor");
	return out;
}
/**
* The field names a script class extending `cls` (a node class: built in, or a script) must not declare: the members
* of THREE.Object3D, of Node3D and of its built-in class, read from a new instance and the prototypes, without the
* builtin props and the hooks. A props key named like one of these is an error too.
*/
function reservedFieldNames(cls) {
	const base = builtinOf(cls);
	let set = names.get(base);
	if (!set) {
		const all = members(freshOf(base));
		for (const k of [...NODE_PROPS, ...HOOKS]) all.delete(k);
		if (base !== Node3D) for (const k of builtinProps(base)) all.delete(k);
		set = all;
		names.set(base, set);
	}
	return set;
}
var object3D = null;
var node3D = null;
/** What a reserved name is, for messages: "is the Object3D id the engine and three.js use; rename it (coinId)". */
function reservedText(cls, name) {
	return `${reservedWhat(cls, name)}; rename it (${renamed(cls, name)})`;
}
/** "is the Object3D id the engine and three.js use". */
function reservedWhat(cls, name) {
	object3D ??= members(withNativeRandom(() => new THREE.Object3D()));
	node3D ??= members(freshOf(Node3D));
	const owner = object3D.has(name) ? "Object3D" : node3D.has(name) ? "Node3D" : builtinOf(cls).name;
	return `is the ${owner} ${name} ${owner === "Object3D" ? "the engine and three.js use" : "the engine uses"}`;
}
/** A script class's name in messages. An anonymous class goes by the class it extends, as `draum check` names it. */
var classLabel = (cls) => cls.name || Object.getPrototypeOf(cls).name;
/** A name for a script's field instead of a reserved one: coinId for Coin's id. */
function renamed(cls, name) {
	const bare = name.replace(/^_+/, "");
	const label = classLabel(cls);
	return `${label.charAt(0).toLowerCase()}${label.slice(1)}${bare.charAt(0).toUpperCase()}${bare.slice(1)}`;
}
/**
* For a props key: what the name is when it is reserved for `cls`, or null. On a script class the key sets a field of
* the script, so the text says to rename it. A built-in class has only its props, so the text lists them (`props`).
*/
function reservedPropText(cls, key, props) {
	if (!reservedFieldNames(cls).has(key)) return null;
	return isBuiltin(cls) ? `${reservedWhat(cls, key)}, not a prop it takes (${props()})` : reservedText(cls, key);
}
/** Each script class's reserved field: where it is (null when the stack does not say) and what is wrong; null for none. */
var problems = /* @__PURE__ */ new WeakMap();
/**
* The error for a script class (or a script class it extends) that declares a field with a reserved name, with the
* field's file:line:column, or null. `stack` is the stack text of where its first instance was made: its frame of the
* class gives where the class is in its file. Without one, `fallbackAt` (the node() call) says where. A class is
* looked at once; each call gives a new error with the same text. The site starts the message, so the error's own
* stack (the class or the `new` that made it) gives no second one.
*/
function reservedFieldError(cls, stack, fallbackAt) {
	let found = problems.get(cls);
	if (found === void 0) {
		found = null;
		const reserved = reservedFieldNames(cls);
		const base = builtinOf(cls);
		for (let c = cls; c && c !== base; c = Object.getPrototypeOf(c)) {
			const src = Function.prototype.toString.call(c);
			const scan = scanClass(src);
			const field = scan.fields.find((f) => reserved.has(f.name));
			if (!field) continue;
			found = {
				at: fieldSite(c, src, scan, field.at, stack),
				text: `${classLabel(c)}'s field "${field.name}" ${reservedText(c, field.name)}`
			};
			break;
		}
		problems.set(cls, found);
	}
	if (!found) return null;
	const at = found.at ?? fallbackAt;
	return at ? sitedError(/* @__PURE__ */ new Error(`${at}: ${found.text}`)) : new Error(found.text);
}
/**
* Where a field is in its file, from the class's frame in the stack: `new Coin (…/g/3/scripts/coin.js:4:8)`, or
* `new <anonymous> (…)` for a class with no name. A class without a constructor of its own has its frame at the `class`
* keyword, where its source text starts; one with a constructor has it at the constructor's `super(` call.
*/
function fieldSite(cls, src, scan, offset, stack) {
	if (!stack) return null;
	const m = stack.split("\n").find((l) => l.trim().startsWith(`at new ${cls.name || "<anonymous>"} (`))?.match(/\/g\/\d+\/([^\s)]+?):(\d+):(\d+)\)\s*$/);
	if (!m) return null;
	const file = decodeURIComponent(m[1]);
	const anchor = scan.superAt ?? 0;
	const lineOf = (off) => src.slice(0, off).split("\n").length - 1;
	const [aLine, fLine] = [lineOf(anchor), lineOf(offset)];
	const line = Number(m[2]) - aLine + fLine;
	if (fLine === aLine) return `${file}:${line}:${Number(m[3]) + offset - anchor}`;
	if (fLine > 0) return `${file}:${line}:${offset - src.lastIndexOf("\n", offset - 1)}`;
	return `${file}:${line}`;
}
var IDENT = /[A-Za-z0-9_$#\u0080-￿]/;
/** Tokens after which a `/` divides: an operand ends there. */
var ENDS_OPERAND = /^([A-Za-z0-9_$#\u0080-￿'"`]|[)\]}])/;
var KEYWORDS_BEFORE_REGEX = /* @__PURE__ */ new Set([
	"return",
	"typeof",
	"case",
	"do",
	"else",
	"in",
	"of",
	"new",
	"delete",
	"void",
	"throw",
	"instanceof",
	"yield",
	"await"
]);
/** Splits JavaScript into tokens: names, numbers, strings, templates and regular expressions whole, other characters one each. */
function tokenize(src) {
	const out = [];
	let i = 0;
	let nl = false;
	const n = src.length;
	const skipString = (q) => {
		i++;
		while (i < n && src[i] !== q) i += src[i] === "\\" ? 2 : 1;
		i++;
	};
	const skipTemplate = () => {
		i++;
		while (i < n && src[i] !== "`") if (src[i] === "\\") i += 2;
		else if (src[i] === "$" && src[i + 1] === "{") {
			i += 2;
			skipCode("}");
		} else i++;
		i++;
	};
	const skipCode = (close) => {
		let depth = 0;
		while (i < n) {
			const c = src[i];
			if (c === "'" || c === "\"") skipString(c);
			else if (c === "`") skipTemplate();
			else if (c === "{") {
				depth++;
				i++;
			} else if (c === close && depth === 0) {
				i++;
				return;
			} else {
				if (c === "}") depth--;
				i++;
			}
		}
	};
	while (i < n) {
		const c = src[i];
		if (c === "\n") {
			nl = true;
			i++;
			continue;
		}
		if (c === " " || c === "	" || c === "\r") {
			i++;
			continue;
		}
		if (c === "/" && src[i + 1] === "/") {
			while (i < n && src[i] !== "\n") i++;
			continue;
		}
		if (c === "/" && src[i + 1] === "*") {
			const end = src.indexOf("*/", i + 2);
			if (src.slice(i, end < 0 ? n : end).includes("\n")) nl = true;
			i = end < 0 ? n : end + 2;
			continue;
		}
		const s = i;
		if (c === "'" || c === "\"") skipString(c);
		else if (c === "`") skipTemplate();
		else if (c === "/" && (out[out.length - 1]?.t === "}" || !endsOperand(out, out.length - 1))) {
			let cls = false;
			i++;
			while (i < n && src[i] !== "\n" && (cls || src[i] !== "/")) {
				if (src[i] === "\\") i++;
				else if (src[i] === "[") cls = true;
				else if (src[i] === "]") cls = false;
				i++;
			}
			i++;
			while (i < n && /[a-z]/.test(src[i])) i++;
		} else if (IDENT.test(c) || c === "." && /[0-9]/.test(src[i + 1] ?? "")) {
			i++;
			while (i < n && (IDENT.test(src[i]) || src[i] === "." && /[0-9]/.test(src[s]))) i++;
		} else i++;
		out.push({
			t: src.slice(s, i),
			s,
			nl
		});
		nl = false;
	}
	return out;
}
/** True when the token at `i` ends an operand: a `/` after it divides, and a line break after it can end a field's initializer. */
function endsOperand(toks, i) {
	const t = toks[i];
	if (!t) return false;
	if (t.t.length > 1 && t.t[0] === "/") return true;
	const before = toks[i - 1];
	if ((t.t === "+" || t.t === "-") && before?.t === t.t && before.s === t.s - 1) return endsOperand(toks, i - 2);
	return ENDS_OPERAND.test(t.t) && !KEYWORDS_BEFORE_REGEX.has(t.t);
}
var OPEN = /* @__PURE__ */ new Set([
	"(",
	"[",
	"{"
]);
var CLOSE = /* @__PURE__ */ new Set([
	")",
	"]",
	"}"
]);
var MODIFIERS$1 = /* @__PURE__ */ new Set([
	"static",
	"async",
	"get",
	"set",
	"accessor"
]);
/** The index after the bracket that closes the one at `i`. */
function skipBalanced(toks, i) {
	let depth = 0;
	for (; i < toks.length; i++) if (OPEN.has(toks[i].t)) depth++;
	else if (CLOSE.has(toks[i].t) && --depth === 0) return i + 1;
	return i;
}
/** A token that can start a class member after a line break that ends a field's initializer. */
var startsMember = (t) => /^[A-Za-z_$#\u0080-￿'"]/.test(t.t) && t.t !== "in" && t.t !== "instanceof";
/** The instance fields a class's source text declares, and where its constructor calls super(). */
function scanClass(src) {
	const toks = tokenize(src);
	const fields = [];
	let superAt = null;
	let i = 0;
	for (let depth = 0; i < toks.length; i++) {
		const t = toks[i].t;
		if (t === "(" || t === "[") depth++;
		else if (t === ")" || t === "]") depth--;
		else if (t === "{" && depth === 0) break;
	}
	i++;
	while (i < toks.length && toks[i].t !== "}") {
		if (toks[i].t === ";") {
			i++;
			continue;
		}
		if (toks[i].t === "static" && toks[i + 1]?.t === "{") {
			i = skipBalanced(toks, i + 1);
			continue;
		}
		let isStatic = false;
		for (;;) {
			const t = toks[i];
			const next = toks[i + 1];
			if (t?.t === "*") i++;
			else if (t && MODIFIERS$1.has(t.t) && next && ![
				"(",
				"=",
				";",
				"}"
			].includes(next.t) && !(t.t === "async" && next.nl)) {
				if (t.t === "static") isStatic = true;
				i++;
			} else break;
		}
		const key = toks[i];
		if (!key) break;
		let name = null;
		if (key.t === "[") i = skipBalanced(toks, i);
		else {
			name = key.t[0] === "'" || key.t[0] === "\"" ? key.t.slice(1, -1) : key.t;
			i++;
		}
		if (toks[i]?.t === "(") {
			const body = skipBalanced(toks, i);
			const end = skipBalanced(toks, body);
			if (name === "constructor" && !isStatic) {
				for (let k = body; k < end - 1; k++) if (toks[k].t === "super" && toks[k + 1].t === "(") {
					superAt = toks[k].s;
					break;
				}
			}
			i = end;
			continue;
		}
		if (name !== null && !isStatic && !name.startsWith("#")) fields.push({
			name,
			at: key.s
		});
		if (toks[i]?.t !== "=") continue;
		i++;
		for (let depth = 0; i < toks.length; i++) {
			const t = toks[i];
			if (depth === 0) {
				if (t.t === ";") {
					i++;
					break;
				}
				if (t.t === "}") break;
				if (t.nl && endsOperand(toks, i - 1) && startsMember(t)) break;
			}
			if (OPEN.has(t.t)) depth++;
			else if (CLOSE.has(t.t)) depth--;
		}
	}
	return {
		fields,
		superAt
	};
}
// src/engine/node.ts
/**
* Where in the game's files a call was made, from the browser's stack: `scenes/level1.scene.js:12:5`, the line and
* column (1-based) of the called function's name, which is how the scene source names a `node(…)` call.
*/
function callerLocation(depth = 3) {
	const stack = (/* @__PURE__ */ new Error()).stack?.split("\n") ?? [];
	for (const line of stack.slice(depth)) {
		const m = line.match(/\/g\/\d+\/([^\s)]+?):(\d+):(\d+)/);
		if (m) return `${decodeURIComponent(m[1])}:${m[2]}:${m[3]}`;
	}
}
var NO_SITES = Object.freeze([]);
/**
* The stack of where the first instance of each script class was made (reserved.ts reads its fields' lines from it),
* as text: an Error keeps the objects of its frames, that first node among them, until its stack is read.
*/
var classStacks = /* @__PURE__ */ new WeakMap();
/**
* The base of every node: a three.js Object3D with Godot's node API. Add a node to the tree with `addChild`; it gets
* `ready()` once, then `physicsProcess(dt)` and `process(dt)` every tick if it defines them. A node moved to another
* parent within a tick keeps what its ready() started and does not get ready() again; one still out of the tree at the
* end of a tick has its timers, listeners and connections stopped, and gets ready() again if it comes back.
*/
var Node3D = class Node3D extends THREE.Object3D {
	/** The SceneTree this node is in, or null when it is not in one. */
	tree = null;
	/** Groups this node is in (`inGroup('coin')`, `tree.getNodesInGroup('coin')`). */
	groups = /* @__PURE__ */ new Set();
	/** While `tree.paused`: 'always' keeps processing (a pause menu), 'pausable' stops, 'inherit' does what its parent does. */
	processMode = "inherit";
	/** @internal handlers by signal, in the order they connected */
	_signals = null;
	/** @internal set when queueFree() was called */
	_freeing = false;
	/** @internal where the scene that made this node was written */
	_at;
	/**
	* @internal every `node(…)` call that made this node, outermost first: a sub-scene placed in a level has the level's
	* call and the sub-scene's root call. Empty for nodes made with `new`.
	*/
	_sites = NO_SITES;
	/** @internal an autoload or inside one: its timers last as long as the tree */
	_autoload = false;
	/** @internal the game time when it last left a tree; null while it is in one */
	_leftAt = null;
	/** @internal ready() ran and what it started still runs: a move within a tick keeps it, cleanupLeft stops it */
	_readied = false;
	constructor() {
		super();
		this.type = "Node3D";
		const cls = new.target;
		if (builtins.has(cls)) return;
		if (!classStacks.has(cls)) classStacks.set(cls, stackHere().stack ?? "");
		const bad = reservedFieldError(cls, classStacks.get(cls), void 0);
		if (bad) throw bad;
	}
	/** When the node and its children have entered the tree (children are ready first); a move within a tick keeps it. */
	ready() {}
	/** Every tick, before the physics step. Game logic and movement go here. */
	physicsProcess(_dt) {}
	/** Every tick, after the physics step. */
	process(_dt) {}
	/** When the node is about to leave the tree (freed or removed). */
	exitTree() {}
	/** @internal top-down, as the node enters the tree */
	_enterTree() {}
	/** @internal bottom-up, before ready(): bodies make their physics here, once their shapes are in */
	_setup() {}
	/** @internal as the node leaves the tree */
	_exitTree() {}
	/** Adds a child. If this node is in the tree, the child enters it now: ready() runs before addChild returns. */
	addChild(child) {
		if (child.parent) {
			if (child.parent instanceof Node3D) child.parent.removeChild(child);
			else child.parent.remove(child);
		}
		this.add(child);
		if (this.tree) this.tree._enter(child);
		return child;
	}
	/** Takes a child out (and out of the tree), without freeing it: it can be added again. */
	removeChild(child) {
		if (child.parent !== this) return;
		if (this.tree) this.tree._exit(child);
		this.remove(child);
	}
	/** Removes this node at the end of the tick. */
	queueFree() {
		if (this._freeing) return;
		this._freeing = true;
		if (this.tree) this.tree._queueFree(this);
		else this.parent?.remove(this);
	}
	getParent() {
		return this.parent instanceof Node3D ? this.parent : null;
	}
	/** The node's children that are nodes. */
	getChildren() {
		return this.children.filter((c) => c instanceof Node3D);
	}
	isInsideTree() {
		return this.tree !== null;
	}
	/**
	* Calls fn after this many seconds of game time, unless this node has left the tree by then. Returns a function
	* that cancels it.
	*/
	after(seconds, fn) {
		const s = ctx.tree.scheduler;
		const id = s.add("nodeAfter", fn, seconds, [], {
			owner: this,
			scope: "node"
		});
		return () => {
			s.cancel(id);
		};
	}
	/**
	* A node by path: `$('pickup')`, `$('model/lid-hinge')`, `$('../door')`. Each name is looked for among the children
	* first, then anywhere below, so paths reach the named parts inside an asset. Throws when nothing matches.
	*/
	$(path) {
		const found = this.getNodeOrNull(path);
		if (!found) {
			const names = this.children.map((c) => c.name || c.type).join(", ") || "none";
			throw new Error(`no node "${path}" under "${this.name || this.type}" (its children: ${names})`);
		}
		return found;
	}
	getNode(path) {
		return this.$(path);
	}
	getNodeOrNull(path) {
		let cur = path.startsWith("/") ? this.tree?.root ?? null : this;
		for (const part of path.split("/").filter(Boolean)) {
			if (!cur) return null;
			if (part === "..") cur = cur.parent;
			else if (part === ".") continue;
			else cur = cur.children.find((c) => c.name === part) ?? cur.getObjectByName(part) ?? null;
		}
		return cur;
	}
	/** The first node with this name anywhere below this one. */
	findChild(name) {
		return this.getObjectByName(name) ?? null;
	}
	inGroup(name) {
		return this.groups.has(name);
	}
	addToGroup(name) {
		if (this.groups.has(name)) return;
		this.groups.add(name);
		this.tree?._group(this, name, true);
	}
	removeFromGroup(name) {
		if (!this.groups.delete(name)) return;
		this.tree?._group(this, name, false);
	}
	/**
	* Connects fn to a signal. Returns a function that disconnects it. The connection belongs to the node whose code
	* connects it and goes when that node leaves the tree: a freed enemy's handler on the player's signal stops.
	*/
	on(signal, fn) {
		this._signals ??= /* @__PURE__ */ new Map();
		let map = this._signals.get(signal);
		if (!map) this._signals.set(signal, map = /* @__PURE__ */ new Map());
		if (!map.has(fn)) {
			const owner = currentOwner();
			const c = {
				emitter: this,
				signal,
				fn,
				owner,
				scope: scopeOf(owner),
				tree: ctx.tree,
				at: /* @__PURE__ */ new Error()
			};
			map.set(fn, c);
			c.tree?._connected(c);
		}
		return () => this.off(signal, fn);
	}
	/** Connects fn for one emission only. */
	once(signal, fn) {
		const off = this.on(signal, (...args) => {
			off();
			fn(...args);
		});
		return off;
	}
	off(signal, fn) {
		const c = this._signals?.get(signal)?.get(fn);
		if (c) this._disconnect(c);
	}
	/** @internal */
	_disconnect(c) {
		this._signals?.get(c.signal)?.delete(c.fn);
		c.tree?._disconnected(c);
	}
	/** Emits a signal: its handlers run now, in the order they connected. Custom signals need no declaration. */
	emit(signal, ...args) {
		this.tree?._signal(this, signal, args);
		const map = this._signals?.get(signal);
		if (!map?.size) return;
		for (const c of [...map.values()]) try {
			const r = asGame(c.owner, () => c.fn(...args));
			this.tree?._settle(r, this, handlerContext(c));
		} catch (e) {
			if (this.tree) this.tree._error(e, this, handlerContext(c));
			else throw e;
		}
	}
	/** The node's position in world space (a new vector). Set it with [x, y, z], { x, y, z } or a Vector3. */
	get globalPosition() {
		this.updateWorldMatrix(true, false);
		return new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
	}
	set globalPosition(v) {
		const w = _world.copy(vec3(v, `${this.name || this.type}.globalPosition`));
		const p = this.parent;
		if (!p) {
			this.position.copy(w);
			return;
		}
		p.updateWorldMatrix(true, false);
		this.position.copy(p.worldToLocal(w));
	}
	/** Turns the node so its +Z faces a world point: [x, y, z], { x, y, z }, a Vector3, or x, y, z. */
	lookAt(x, y, z) {
		if (typeof x === "number") super.lookAt(x, y, z);
		else super.lookAt(vec3(x, `${this.name || this.type}.lookAt`, _look));
	}
};
var _world = new THREE.Vector3();
var _look = new THREE.Vector3();
/**
* `v` as a Vector3: the Vector3 itself, or `out` set from [x, y, z] or { x, y, z }. Every engine method and setter that
* takes a point or a direction converts with this at its start, so the arrays scenes are written with work there too.
* Do not change the vector it returns: it can be the caller's.
*/
function vec3(v, what, out = new THREE.Vector3()) {
	const w = asVec3(v, out);
	if (w) return w;
	throw new Error(`${what} must be [x, y, z], { x, y, z } or a THREE.Vector3, got ${shownValue(v)}`);
}
/** `v` as vec3 takes it, or null when it is not [x, y, z], { x, y, z } or a THREE.Vector3. */
function asVec3(v, out) {
	if (v?.isVector3) return v;
	if (Array.isArray(v)) {
		if (v.length === 3 && typeof v[0] === "number" && typeof v[1] === "number" && typeof v[2] === "number") return out.set(v[0], v[1], v[2]);
	} else if (v && typeof v === "object") {
		const o = v;
		if (typeof o.x === "number" && typeof o.y === "number" && typeof o.z === "number") return out.set(o.x, o.y, o.z);
	}
	return null;
}
function shownValue(v) {
	if (Array.isArray(v)) return `[${v.map((x) => typeof x === "number" ? String(x) : typeof x).join(", ")}]`;
	if (v === null || v === void 0) return String(v);
	if (typeof v === "object") return v.constructor?.name ?? "an object";
	return typeof v === "string" ? JSON.stringify(v) : `${typeof v} ${String(v)}`;
}
/** "a bodyEntered handler connected at scripts/x.js:9:5 by Enemy": the `during` of a handler's errors. */
function handlerContext(c) {
	const site = callSite(c.at);
	let s = `a ${c.signal} handler` + (site ? ` connected at ${site}` : "");
	const o = c.owner;
	if (o) {
		s += ` by ${o.name || o.constructor.name}`;
		if (o.tree !== c.tree && o._leftAt !== null) s += `, which left the tree at ${o._leftAt.toFixed(3)} s`;
	}
	return s;
}
function isScene(v) {
	return !!v && typeof v === "object" && v.isScene === true;
}
/**
* Describes a node: `node(type, props, children)`. `type` is a node class (built in, or a script that extends one) or
* another scene, which places that scene here with these props on top. Plain three.js objects can be children too;
* they are cloned for each instance.
*/
function node(type, props = {}, children = []) {
	if (!isScene(type) && !(typeof type === "function" && type.prototype instanceof Node3D) && type !== Node3D) throw new Error(`node(): the type must be a node class (Node3D, CharacterBody3D, a script class…) or a scene, got ${describe$2(type)}`);
	if (!props || typeof props !== "object" || Array.isArray(props)) throw new Error("node(): props must be an object");
	if (!Array.isArray(children)) throw new Error("node(): children must be an array");
	const at = callerLocation(3);
	const merged = isScene(type) ? mergeProps(type.props, props) : props;
	rootClass(type).declare?.(merged);
	const scene = {
		isScene: true,
		type,
		props,
		children,
		at,
		instantiate: (override) => build(scene, override, [], override)
	};
	return scene;
}
function describe$2(v) {
	return v === null ? "null" : typeof v === "function" ? `function ${v.name || "(anonymous)"}` : typeof v;
}
function rootClass(s) {
	return isScene(s) ? rootClass(s.type) : s;
}
function mergeProps(base, over = {}) {
	const out = {
		...base,
		...over
	};
	if (base.groups || over.groups) out.groups = [...base.groups ?? [], ...over.groups ?? []];
	return out;
}
/**
* `outer`: the calls that placed this scene, outermost first (a level's `node(coin, …)` around coin's root call).
* `given`: the props a script passed to instantiate(), whose values the node gets as they are.
*/
function build(scene, override, outer = [], given) {
	const props = mergeProps(scene.props, override);
	const calls = [...outer, scene];
	let n;
	if (isScene(scene.type)) n = build(scene.type, props, calls, given);
	else {
		const cls = scene.type;
		try {
			n = new cls();
		} catch (e) {
			throw reservedFieldError(cls, classStacks.get(cls), scene.at) ?? e;
		}
		takeNodeFields(n, scene.at);
		n._at = scene.at;
		n._sites = calls.flatMap((s) => s.at ? [s.at] : []);
		applyProps(n, props, (key) => (calls.find((s) => Object.hasOwn(s.props, key)) ?? calls[0]).at, given);
	}
	for (const child of scene.children) if (isScene(child)) n.add(build(child));
	else if (child && child.isObject3D) n.add(child.clone());
	else throw new Error(`${scene.at ? scene.at + ": " : ""}a child of ${n.name || n.type} is not a node() or a three.js object`);
	return n;
}
/**
* Sets props on a node the way a scene does: transforms from [x, y, z], { x, y, z } or three's own, and any field the
* node (or its script) has. Plain arrays and objects are copied into script fields, except the values of `given`
* (what a script passed to instantiate(): its own objects, set as they are). `at` is where the props were written,
* for errors: one place, or the place of each key.
*/
function applyProps(n, props, at, given) {
	const place = typeof at === "function" ? at : () => at;
	const whereOf = (key) => {
		const a = place(key);
		return `${a ? a + ": " : ""}${n.constructor.name}`;
	};
	const unknown = Object.keys(props).filter((k) => props[k] !== void 0 && !(k in n));
	if (unknown.length) {
		const call = place(unknown[0]);
		const keys = unknown.filter((k) => place(k) === call);
		const list = keys.map((k) => `"${k}"`).join(", ");
		throw new Error(`${whereOf(keys[0])} has no ${keys.length > 1 ? "properties" : "property"} ${list} (${describeProps(n)})`);
	}
	for (const key of Object.keys(props)) {
		if (props[key] === void 0) continue;
		const text = reservedPropText(n.constructor, key, () => describeProps(n));
		if (text) {
			const a = place(key);
			throw new Error(`${a ? a + ": " : ""}${n.constructor.name}'s prop "${key}" ${text}`);
		}
	}
	for (const [key, value] of Object.entries(props)) {
		if (value === void 0) continue;
		const where = whereOf(key);
		switch (key) {
			case "name":
				n.name = String(value);
				break;
			case "position":
				n.position.copy(vec3(value, `${where}.position`));
				break;
			case "rotation":
				if (value instanceof THREE.Euler) n.rotation.copy(value);
				else n.rotation.setFromVector3(vec3(value, `${where}.rotation (radians)`));
				break;
			case "scale":
				if (typeof value === "number") n.scale.setScalar(value);
				else n.scale.copy(vec3(value, `${where}.scale`));
				break;
			case "visible":
				n.visible = !!value;
				break;
			case "groups":
				if (!Array.isArray(value)) throw new Error(`${where}.groups must be a list of names`);
				for (const g of value) n.groups.add(String(g));
				break;
			default: {
				const rec = n;
				const cur = rec[key];
				if (cur instanceof THREE.Vector3 && Array.isArray(value)) cur.copy(vec3(value, `${where}.${key}`));
				else if (cur instanceof THREE.Vector3 && value instanceof THREE.Vector3) cur.copy(value);
				else if (cur instanceof THREE.Vector2 && Array.isArray(value)) cur.fromArray(value);
				else if (cur instanceof THREE.Vector2 && value instanceof THREE.Vector2) cur.copy(value);
				else if (cur instanceof THREE.Color && (typeof value === "string" || typeof value === "number" || value instanceof THREE.Color)) cur.set(value);
				else rec[key] = given && Object.hasOwn(given, key) ? value : copyPlain(value, /* @__PURE__ */ new Map());
			}
		}
	}
}
/**
* Position, rotation, scale and groups that a script class declares as fields (`position = [0, 2, 0]`,
* `groups = ['enemy']`) work as the same props do. Such a field replaces the Vector3, Euler or Set the node keeps, which
* three.js and the engine go on using, so the node gets its own back and takes the field's value into it. The scene
* does this when it makes the node (its props come after), and the tree when a node made with `new` enters it. `at`
* is where the node was written, for a value that is none of these. The vectors a built-in class keeps behind an
* accessor of its own (ownAccessor: a body's velocity, a ray's targetPosition) are taken back the same way.
*/
function takeNodeFields(n, at) {
	let values = null;
	for (const key of [
		"position",
		"rotation",
		"scale"
	]) {
		const d = Object.getOwnPropertyDescriptor(n, key);
		if (!d?.writable) continue;
		(values ??= {})[key] = d.value;
		Object.defineProperty(n, key, {
			value: key === "rotation" ? eulerOf(n.quaternion) : key === "scale" ? new THREE.Vector3(1, 1, 1) : new THREE.Vector3(),
			configurable: true,
			enumerable: true
		});
	}
	if (!(n.groups instanceof Set)) {
		(values ??= {}).groups = n.groups;
		n.groups = /* @__PURE__ */ new Set();
	}
	for (let p = Object.getPrototypeOf(n); p && p !== Node3D.prototype; p = Object.getPrototypeOf(p)) for (const key of accessors.get(p) ?? []) {
		const d = Object.getOwnPropertyDescriptor(n, key);
		if (!d || !("value" in d)) continue;
		ownAccessor$2(n, p, key);
		(values ??= {})[key] = d.value;
	}
	if (values) applyProps(n, values, at);
}
/** The accessors ownAccessor put on instances, by the prototype that has them. */
var accessors = /* @__PURE__ */ new Map();
/**
* Defines `proto`'s accessor `key` on the node itself, as an own, enumerable property, so it lists among the node's
* fields in its place. A script class field of the same name replaces it with a plain value; takeNodeFields puts it
* back and sets the value through it.
*/
function ownAccessor$2(n, proto, key) {
	const d = Object.getOwnPropertyDescriptor(proto, key);
	Object.defineProperty(n, key, {
		get: d.get,
		set: d.set,
		enumerable: true,
		configurable: true
	});
	const keys = accessors.get(proto);
	if (!keys) accessors.set(proto, [key]);
	else if (!keys.includes(key)) keys.push(key);
}
/** A new Euler kept in step with `q` both ways, as three.js links an Object3D's rotation and quaternion. */
function eulerOf(q) {
	const e = new THREE.Euler().setFromQuaternion(q, void 0, false);
	e._onChange(() => q.setFromEuler(e, false));
	q._onChange(() => e.setFromQuaternion(q, void 0, false));
	return e;
}
/**
* A deep copy of plain data: arrays and objects written as [] and {}, at any depth. Anything else (three.js objects,
* class instances, functions, typed arrays, scenes) and frozen ones (`Object.freeze({ name: 'red' })`, which no node
* can change) are passed as they are.
*/
function copyPlain(v, seen) {
	if (!v || typeof v !== "object" || isScene(v) || !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype || Object.isFrozen(v)) return v;
	const done = seen.get(v);
	if (done) return done;
	if (Array.isArray(v)) {
		const out = [];
		seen.set(v, out);
		for (const x of v) out.push(copyPlain(x, seen));
		return out;
	}
	const out = {};
	seen.set(v, out);
	for (const [k, x] of Object.entries(v)) out[k] = copyPlain(x, seen);
	return out;
}
var builtins = /* @__PURE__ */ new Set();
/** Marks a class as a built-in node type, whose own fields are engine state rather than a script's data. */
function builtin(cls) {
	builtins.add(cls);
}
builtin(Node3D);
/** True for the engine's own node classes, false for scripts. */
function isBuiltin(cls) {
	return builtins.has(cls);
}
/** The built-in class a node class is or extends (CharacterBody3D for a Player script). */
function builtinOf(cls) {
	let c = cls;
	while (c && !builtins.has(c)) c = Object.getPrototypeOf(c);
	return c ?? Node3D;
}
var fresh = /* @__PURE__ */ new Map();
/** One new instance of a built-in, kept to read its defaults. Made without using up the game's random numbers: three gives every object a random uuid. */
function freshOf(cls) {
	let n = fresh.get(cls);
	if (!n) {
		n = withNativeRandom(() => new cls());
		fresh.set(cls, n);
	}
	return n;
}
/** The props every node takes, whatever its type. */
var NODE_PROPS = [
	"name",
	"position",
	"rotation",
	"scale",
	"visible",
	"groups",
	"processMode"
];
var typeProps = /* @__PURE__ */ new Map();
/**
* The props a built-in type takes beyond every node's: the public fields of a new instance (keys that start with `_`
* are the engine's) and the properties it has a setter for. A built-in's TypeScript `private` fields start with `_`
* too: at runtime they are ordinary keys.
*/
function builtinProps(cls) {
	let keys = typeProps.get(cls);
	if (!keys) {
		const base = new Set(Object.keys(freshOf(Node3D)));
		keys = Object.keys(freshOf(cls)).filter((k) => !base.has(k) && !k.startsWith("_"));
		for (let p = cls.prototype; p && p !== Node3D.prototype; p = Object.getPrototypeOf(p)) for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(p))) if (d.set && !k.startsWith("_") && !keys.includes(k)) keys.push(k);
		typeProps.set(cls, keys);
	}
	return keys;
}
var baseKeys = /* @__PURE__ */ new Map();
/** The fields a script added to a node (Godot's exported variables): what the inspector shows and traces read. */
function fieldsOf(n) {
	const base = builtinOf(n.constructor);
	let keys = baseKeys.get(base);
	if (!keys) {
		keys = new Set(Object.keys(freshOf(base)));
		baseKeys.set(base, keys);
	}
	return Object.keys(n).filter((k) => !keys.has(k) && !k.startsWith("_"));
}
/** Every prop a node takes, by where it comes from: every node's, its built-in type's, its script's fields. */
function propNames(n) {
	const base = builtinOf(n.constructor);
	return {
		node: NODE_PROPS,
		builtin: base === Node3D ? [] : builtinProps(base),
		script: fieldsOf(n)
	};
}
function describeProps(n) {
	const { node, builtin, script } = propNames(n);
	const base = builtinOf(n.constructor);
	const parts = [];
	if (base !== n.constructor) parts.push(`${n.constructor.name}'s fields: ${script.join(", ") || "none"}`);
	if (builtin.length) parts.push(`${base.name}'s: ${builtin.join(", ")}`);
	parts.push(`every node's: ${node.join(", ")}`);
	return parts.join("; ");
}
/** The node's path from the tree's root (`level/player/model`). */
function pathOf(n, root) {
	const parts = [];
	for (let o = n; o && o !== root; o = o.parent) parts.unshift(o.name || o.type);
	return parts.join("/");
}
// src/engine/harness/dom.ts
/** The body elements game code added that are still in the body. */
var tracked = /* @__PURE__ */ new Map();
/** How many body elements game code added on this page. */
var made = 0;
/** A mark: elements added from now on have this n or a larger one. */
function elementMark() {
	return made;
}
var installed = false;
/** Gives document.body its own appendChild, append, prepend and insertBefore, once per page (the first SceneTree does it). */
function installDom() {
	if (installed) return;
	installed = true;
	const body = document.body;
	body.appendChild = function(node) {
		record([node]);
		return Node.prototype.appendChild.call(this, node);
	};
	body.insertBefore = function(node, child) {
		record([node]);
		return Node.prototype.insertBefore.call(this, node, child);
	};
	body.append = function(...nodes) {
		const list = nodes.map(asNode);
		record(list);
		Element.prototype.append.apply(this, list);
	};
	body.prepend = function(...nodes) {
		const list = nodes.map(asNode);
		record(list);
		Element.prototype.prepend.apply(this, list);
	};
	new MutationObserver((records) => {
		for (const r of records) for (const n of r.removedNodes) if (n.parentNode !== body) tracked.delete(n);
	}).observe(body, { childList: true });
}
/** A string becomes the text node the browser would make for it, so it can be tracked. */
function asNode(n) {
	return typeof n === "string" ? document.createTextNode(n) : n;
}
function record(nodes) {
	if (!inGame()) return;
	const tree = ctx.tree;
	const owner = currentOwner();
	for (const n of nodes) if (n instanceof DocumentFragment) for (const c of n.childNodes) tracked.set(c, {
		tree,
		owner,
		n: made++
	});
	else tracked.set(n, {
		tree,
		owner,
		n: made++
	});
}
/** Gives the ownerless body elements added since `since` (a mark) to an autoload: its constructor added them. */
function adoptElements(tree, since, owner) {
	for (const r of tracked.values()) if (r.tree === tree && r.owner === null && r.n >= since) r.owner = owner;
}
/** Removes the tree's body elements that `test` picks, and forgets them; returns how many were still in the body. */
function dropElements(tree, test) {
	let n = 0;
	for (const [el, r] of [...tracked]) {
		if (r.tree !== tree || !test(r)) continue;
		tracked.delete(el);
		if (el.parentNode === document.body) {
			document.body.removeChild(el);
			n++;
		}
	}
	return n;
}
// src/engine/device-names.ts
/**
* KeyboardEvent codes and the names of device entries in recordings. No imports: the CLI checks `--press key:<code>`
* with this module, the page dispatches keys with its US key table.
*/
var KEY_CODE = /^(Key[A-Z]|Digit\d|Numpad\w+|Arrow(Up|Down|Left|Right)|F\d{1,2}|Space|Enter|Escape|Tab|Backspace|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Meta(Left|Right)|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|CapsLock|Delete|Insert|Home|End|PageUp|PageDown)$/;
/** A KeyboardEvent.code the engine knows: what a game.js binding, `--press key:<code>` and `t.key(code)` take. */
function isKeyCode(code) {
	return KEY_CODE.test(code);
}
/** What the message for a code that is not one says after the code. */
var KEY_CODE_EXAMPLES = "for example KeyA, Digit1, Space, ArrowLeft, Enter, Escape, ShiftLeft";
/** Device entries in recordings and scripted input: they are dispatched as DOM events, they are not actions. */
function isDeviceName(name) {
	return /^(key|pointer|wheel|click):/.test(name);
}
/** Load deliveries in recordings: [tick, "io", count], [tick, "io:<seq>", 1] and [0, "io:start", count]. */
function isIoName(name) {
	return name === "io" || name.startsWith("io:");
}
/** [key, key with Shift, keyCode] by code, US layout. */
var TABLE = /* @__PURE__ */ new Map([
	["Space", [
		" ",
		" ",
		32
	]],
	["Enter", [
		"Enter",
		"Enter",
		13
	]],
	["Escape", [
		"Escape",
		"Escape",
		27
	]],
	["Tab", [
		"Tab",
		"Tab",
		9
	]],
	["Backspace", [
		"Backspace",
		"Backspace",
		8
	]],
	["ArrowLeft", [
		"ArrowLeft",
		"ArrowLeft",
		37
	]],
	["ArrowUp", [
		"ArrowUp",
		"ArrowUp",
		38
	]],
	["ArrowRight", [
		"ArrowRight",
		"ArrowRight",
		39
	]],
	["ArrowDown", [
		"ArrowDown",
		"ArrowDown",
		40
	]],
	["ShiftLeft", [
		"Shift",
		"Shift",
		16
	]],
	["ShiftRight", [
		"Shift",
		"Shift",
		16
	]],
	["ControlLeft", [
		"Control",
		"Control",
		17
	]],
	["ControlRight", [
		"Control",
		"Control",
		17
	]],
	["AltLeft", [
		"Alt",
		"Alt",
		18
	]],
	["AltRight", [
		"Alt",
		"Alt",
		18
	]],
	["MetaLeft", [
		"Meta",
		"Meta",
		91
	]],
	["MetaRight", [
		"Meta",
		"Meta",
		93
	]],
	["CapsLock", [
		"CapsLock",
		"CapsLock",
		20
	]],
	["Minus", [
		"-",
		"_",
		189
	]],
	["Equal", [
		"=",
		"+",
		187
	]],
	["BracketLeft", [
		"[",
		"{",
		219
	]],
	["BracketRight", [
		"]",
		"}",
		221
	]],
	["Backslash", [
		"\\",
		"|",
		220
	]],
	["Semicolon", [
		";",
		":",
		186
	]],
	["Quote", [
		"'",
		"\"",
		222
	]],
	["Backquote", [
		"`",
		"~",
		192
	]],
	["Comma", [
		",",
		"<",
		188
	]],
	["Period", [
		".",
		">",
		190
	]],
	["Slash", [
		"/",
		"?",
		191
	]],
	["Delete", [
		"Delete",
		"Delete",
		46
	]],
	["Insert", [
		"Insert",
		"Insert",
		45
	]],
	["Home", [
		"Home",
		"Home",
		36
	]],
	["End", [
		"End",
		"End",
		35
	]],
	["PageUp", [
		"PageUp",
		"PageUp",
		33
	]],
	["PageDown", [
		"PageDown",
		"PageDown",
		34
	]],
	["NumpadAdd", [
		"+",
		"+",
		107
	]],
	["NumpadSubtract", [
		"-",
		"-",
		109
	]],
	["NumpadMultiply", [
		"*",
		"*",
		106
	]],
	["NumpadDivide", [
		"/",
		"/",
		111
	]],
	["NumpadDecimal", [
		".",
		".",
		110
	]],
	["NumpadEnter", [
		"Enter",
		"Enter",
		13
	]]
]);
for (let i = 0; i < 26; i++) {
	const c = String.fromCharCode(65 + i);
	TABLE.set(`Key${c}`, [
		c.toLowerCase(),
		c,
		65 + i
	]);
}
for (let i = 0; i < 10; i++) {
	TABLE.set(`Digit${i}`, [
		String(i),
		")!@#$%^&*("[i],
		48 + i
	]);
	TABLE.set(`Numpad${i}`, [
		String(i),
		String(i),
		96 + i
	]);
}
for (let i = 1; i <= 24; i++) TABLE.set(`F${i}`, [
	`F${i}`,
	`F${i}`,
	111 + i
]);
/** The key and keyCode a US keyboard gives for a code ("Unidentified" and 0 for a code it has not). */
function usKey(code, shift) {
	const k = TABLE.get(code);
	return k ? {
		key: shift ? k[1] : k[0],
		keyCode: k[2]
	} : {
		key: "Unidentified",
		keyCode: 0
	};
}
// src/engine/input.ts
var PAD_BUTTONS = {
	a: 0,
	b: 1,
	x: 2,
	y: 3,
	lb: 4,
	rb: 5,
	lt: 6,
	rt: 7,
	select: 8,
	start: 9,
	l3: 10,
	r3: 11,
	up: 12,
	down: 13,
	left: 14,
	right: 15
};
var PAD_AXES = {
	"lx-": [0, -1],
	"lx+": [0, 1],
	"ly-": [1, -1],
	"ly+": [1, 1],
	"rx-": [2, -1],
	"rx+": [2, 1],
	"ry-": [3, -1],
	"ry+": [3, 1]
};
var MOUSE = {
	left: 0,
	middle: 1,
	right: 2
};
/** Checks an input map; returns its problems (unknown bindings), empty when it is fine. */
function checkInputMap(map) {
	if (map === void 0) return [];
	if (!map || typeof map !== "object" || Array.isArray(map)) return ["input must be an object of { action: [bindings] }"];
	const problems = [];
	for (const [action, list] of Object.entries(map)) {
		if (!Array.isArray(list)) {
			problems.push(`input.${action} must be a list of bindings, like ['KeyA', 'ArrowLeft', 'pad:left']`);
			continue;
		}
		for (const b of list) if (typeof b !== "string") problems.push(`input.${action}: a binding must be a string`);
		else if (b.startsWith("pad:")) {
			const k = b.slice(4);
			if (!(k in PAD_BUTTONS) && !(k in PAD_AXES)) problems.push(`input.${action}: unknown gamepad input "${b}"`);
		} else if (b.startsWith("mouse:")) {
			if (!(b.slice(6) in MOUSE)) problems.push(`input.${action}: unknown mouse button "${b}" (mouse:left, mouse:right, mouse:middle)`);
		} else if (!isKeyCode(b)) problems.push(`input.${action}: unknown key "${b}" (use KeyboardEvent.code names: KeyA, Space, ArrowLeft, ShiftLeft…)`);
	}
	return problems;
}
/** The mouse's press on a [data-action] element, in DeviceInput's presses by pointer (pointer ids are 0 or more). */
var MOUSE_POINTER = -1;
/**
* Live input: keyboard, mouse buttons and gamepads, read once per tick. A press on an element with data-action holds
* that action until the pointer comes up (a mouse's last button or a finger; a press and release within one tick is
* held for that tick). Only a person's events count: an event that game code or the harness dispatches is not trusted
* and presses nothing.
*/
var DeviceInput = class {
	map;
	keys = /* @__PURE__ */ new Set();
	mouse = /* @__PURE__ */ new Set();
	/** Pressed since the last read: a tap shorter than a tick still counts for one tick. */
	latchedKeys = /* @__PURE__ */ new Set();
	latchedMouse = /* @__PURE__ */ new Set();
	/** The action each pointer holds down on a [data-action] element: a finger's by its pointer id, the mouse's as MOUSE_POINTER. */
	pointers = /* @__PURE__ */ new Map();
	latchedActions = /* @__PURE__ */ new Set();
	cleanup = [];
	constructor(map, target, surface) {
		this.map = map;
		const down = (ev) => {
			const e = ev;
			if (!e.isTrusted) return;
			if (this.bound(e.code)) e.preventDefault();
			this.keys.add(e.code);
			this.latchedKeys.add(e.code);
		};
		const up = (e) => {
			if (e.isTrusted) this.keys.delete(e.code);
		};
		const blur = () => {
			this.keys.clear();
			this.mouse.clear();
			this.pointers.clear();
		};
		const hold = (id, target) => {
			const action = target?.closest?.("[data-action]")?.dataset.action;
			if (!action) return false;
			this.pointers.set(id, action);
			this.latchedActions.add(action);
			return true;
		};
		const pdown = (ev) => {
			const e = ev;
			if (e.isTrusted && e.pointerType !== "mouse") hold(e.pointerId, e.target);
		};
		const pend = (ev) => {
			const e = ev;
			if (e.isTrusted) this.pointers.delete(e.pointerType === "mouse" ? MOUSE_POINTER : e.pointerId);
		};
		const mdown = (ev) => {
			const e = ev;
			if (!e.isTrusted || hold(MOUSE_POINTER, e.target)) return;
			this.mouse.add(e.button);
			this.latchedMouse.add(e.button);
		};
		const mup = (ev) => {
			const e = ev;
			if (!e.isTrusted) return;
			this.mouse.delete(e.button);
			if (!e.buttons) this.pointers.delete(MOUSE_POINTER);
		};
		this.cleanup.push(natives.listen(target, "keydown", down), natives.listen(target, "keyup", up), natives.listen(target, "blur", blur), natives.listen(surface, "pointerdown", pdown), ...["pointerup", "pointercancel"].map((type) => natives.listen(target, type, pend, { capture: true })), natives.listen(surface, "mousedown", mdown), natives.listen(target, "mouseup", mup));
		natives.listen(surface, "contextmenu", (e) => e.preventDefault());
	}
	bound(code) {
		return Object.values(this.map).some((list) => list.includes(code));
	}
	read() {
		const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads().filter((p) => !!p) : [];
		const out = /* @__PURE__ */ new Map();
		for (const [action, list] of Object.entries(this.map)) {
			let s = 0;
			for (const b of list) if (b.startsWith("pad:")) {
				const k = b.slice(4);
				for (const pad of pads) if (k in PAD_BUTTONS) s = Math.max(s, pad.buttons[PAD_BUTTONS[k]]?.value ?? 0);
				else if (k in PAD_AXES) {
					const [axis, sign] = PAD_AXES[k];
					const v = (pad.axes[axis] ?? 0) * sign;
					if (v > .2) s = Math.max(s, Math.min(1, (v - .2) / .8));
				}
			} else if (b.startsWith("mouse:")) {
				const m = MOUSE[b.slice(6)];
				if (this.mouse.has(m) || this.latchedMouse.has(m)) s = 1;
			} else if (this.keys.has(b) || this.latchedKeys.has(b)) s = 1;
			if (this.latchedActions.has(action) || [...this.pointers.values()].includes(action)) s = 1;
			if (s > 0) out.set(action, Math.round(s * 1e3) / 1e3);
		}
		this.latchedKeys.clear();
		this.latchedMouse.clear();
		this.latchedActions.clear();
		return out;
	}
	dispose() {
		for (const f of this.cleanup) f();
	}
};
/**
* Input from a list of events (a recording or a script): an action keeps its strength until its next event. Device
* entries are kept apart, by tick, for the tick boundary to dispatch (devices(tick)). In a scripted run the keys and
* buttons those events press hold the actions bound to them, as in live play: the tick boundary reports them (press,
* tap). A replay's actions come from its recording only. Load deliveries are not input here (io.ts reads them).
*/
var ScriptedInput = class {
	byTick = /* @__PURE__ */ new Map();
	deviceByTick = /* @__PURE__ */ new Map();
	state = /* @__PURE__ */ new Map();
	/** Keys and mouse buttons (bindings: KeyD, mouse:left) the dispatched events hold. */
	held = /* @__PURE__ */ new Set();
	/** Pressed since the tick before: a press and release within one tick hold their actions for that tick. */
	latched = /* @__PURE__ */ new Set();
	/** Actions a press on a [data-action] element holds until the last mouse button comes up, and those pressed since the tick before. */
	pointerHeld = /* @__PURE__ */ new Set();
	tapped = /* @__PURE__ */ new Set();
	/**
	* The mouse buttons down after the device entries of the ticks peek has read (a click: entry presses and releases the
	* left one). Every button counts: a press on a [data-action] element with the back button ends when it comes up too,
	* though it binds no action.
	*/
	buttons = /* @__PURE__ */ new Set();
	/** The actions keys, buttons and taps held at the tick peek computed last, and at the tick before it. */
	byDevices = /* @__PURE__ */ new Set();
	byDevicesBefore = /* @__PURE__ */ new Set();
	lastTick = -1;
	/** The actions of the tick peek computed last. */
	peeked = null;
	/** A function of the game state that sets actions each tick, over the events (a playtest's bot). */
	drive = null;
	constructor(events = []) {
		this.add(events);
	}
	add(events) {
		for (const e of events) {
			if (isIoName(e[1])) continue;
			const by = isDeviceName(e[1]) ? this.deviceByTick : this.byTick;
			const list = by.get(e[0]) ?? [];
			list.push(e);
			by.set(e[0], list);
		}
	}
	/** Sets an action from this tick on (a playtest's hold and release). */
	set(tick, action, strength) {
		this.add([[
			tick,
			action,
			strength
		]]);
	}
	/** The device entries of a tick, in order. */
	devices(tick) {
		return this.deviceByTick.get(tick) ?? [];
	}
	/** A key or mouse button that a dispatched event pressed or released: it holds the actions bound to it. */
	press(binding, down) {
		if (down) {
			this.held.add(binding);
			this.latched.add(binding);
		} else this.held.delete(binding);
	}
	/**
	* A mouse button pressed on a [data-action] element: the action is held until the last button comes up (the tick
	* whose entries leave none down, as the pointerup ends it live), and for one tick at least, as DeviceInput holds it.
	*/
	tap(action) {
		this.pointerHeld.add(action);
		this.tapped.add(action);
	}
	/** Whether keys, buttons or taps held the action at the tick peek computed last or at the one before. */
	heldByDevices(action) {
		return this.byDevices.has(action) || this.byDevicesBefore.has(action);
	}
	/**
	* The actions at this tick, computed once (drive runs once) and kept for read(tick): the tick boundary looks at them
	* before the tick reads them. Keys, buttons and taps merge with the action entries by max.
	*/
	peek(tick, map) {
		if (this.peeked?.tick === tick) return this.peeked.actions;
		for (let t = this.lastTick + 1; t <= tick; t++) {
			for (const [, action, strength] of this.byTick.get(t) ?? []) if (strength > 0) this.state.set(action, strength);
			else this.state.delete(action);
			for (const [, name, v] of this.deviceByTick.get(t) ?? []) if (name === "pointer:down") this.buttons.add(v);
			else if (name === "pointer:up") this.buttons.delete(v);
			else if (name.startsWith("click:")) this.buttons.delete(0);
		}
		this.lastTick = tick;
		if (!this.buttons.size) this.pointerHeld.clear();
		const out = new Map(this.state);
		this.byDevicesBefore = this.byDevices;
		this.byDevices = /* @__PURE__ */ new Set();
		for (const [action, list] of Object.entries(map)) if (this.pointerHeld.has(action) || this.tapped.has(action) || list.some((b) => this.held.has(b) || this.latched.has(b))) this.byDevices.add(action);
		for (const action of this.byDevices) out.set(action, 1);
		this.latched.clear();
		this.tapped.clear();
		const driven = this.drive?.(tick);
		if (driven) for (const [a, v] of Object.entries(driven)) {
			const s = typeof v === "boolean" ? v ? 1 : 0 : Math.max(0, Math.min(1, Number(v) || 0));
			if (s > 0) out.set(a, s);
			else out.delete(a);
		}
		this.peeked = {
			tick,
			actions: out
		};
		return out;
	}
	read(tick, map) {
		return this.peek(tick, map);
	}
};
/** The actions of a tree, tick by tick, and the record of every change (a replayable recording). */
var InputState = class {
	map;
	source;
	strength = /* @__PURE__ */ new Map();
	pressedAt = /* @__PURE__ */ new Map();
	releasedAt = /* @__PURE__ */ new Map();
	tick = -1;
	/** Every change of an action's strength, by tick. */
	recording = [];
	constructor(map, source) {
		this.map = map;
		this.source = source;
	}
	/** Reads this tick's actions from the source. */
	update(tick) {
		this.tick = tick;
		const next = this.source.read(tick, this.map);
		for (const [a, s] of next) {
			const before = this.strength.get(a) ?? 0;
			if (s !== before) this.recording.push([
				tick,
				a,
				s
			]);
			if (before < .5 && s >= .5) this.pressedAt.set(a, tick);
			this.strength.set(a, s);
		}
		for (const [a, before] of this.strength) {
			if (next.has(a)) continue;
			this.recording.push([
				tick,
				a,
				0
			]);
			if (before >= .5) this.releasedAt.set(a, tick);
			this.strength.delete(a);
		}
	}
	/**
	* An action game.js does not define is never pressed and reads 0. The tree's trace gets one warning per name, with
	* the line that first asked for it; the names one call asks for that are new go in one warning (`getVector('left',
	* 'right', 'up', 'down')`). Names asked at one line by different calls (`flip ? 'jmup' : 'jupm'`) get one each.
	* `draum check` finds the literal names too, with nothing run.
	*/
	known(...actions) {
		const unknown = [...new Set(actions)].filter((a) => !(a in this.map) && !this.warned.has(a));
		if (!unknown.length) return;
		for (const a of unknown) this.warned.add(a);
		const at = callSite();
		const names = unknown.map((a) => `"${a}"`).join(", ");
		const text = `no action${unknown.length > 1 ? "s" : ""} ${names} in game.js input (actions: ${Object.keys(this.map).join(", ") || "none"})${at ? ` at ${at}` : ""}`;
		ctx.tree?._warn(text, void 0, {
			rule: "unknown-action",
			at: at ?? void 0,
			about: names
		});
	}
	warned = /* @__PURE__ */ new Set();
	isActionPressed(action) {
		this.known(action);
		return (this.strength.get(action) ?? 0) >= .5;
	}
	isActionJustPressed(action) {
		this.known(action);
		return this.pressedAt.get(action) === this.tick;
	}
	isActionJustReleased(action) {
		this.known(action);
		return this.releasedAt.get(action) === this.tick;
	}
	getActionStrength(action) {
		this.known(action);
		return this.strength.get(action) ?? 0;
	}
	/** positive − negative, from −1 to 1. */
	getAxis(negative, positive) {
		this.known(negative, positive);
		return this.axis(negative, positive);
	}
	/** A 2D direction from four actions, no longer than 1. */
	getVector(negX, posX, negY, posY) {
		this.known(negX, posX, negY, posY);
		const v = new THREE.Vector2(this.axis(negX, posX), this.axis(negY, posY));
		if (v.lengthSq() > 1) v.normalize();
		return v;
	}
	axis(negative, positive) {
		return (this.strength.get(positive) ?? 0) - (this.strength.get(negative) ?? 0);
	}
	/** The actions held now, for the inspector and traces. */
	held() {
		return Object.fromEntries(this.strength);
	}
};
var active = null;
/** @internal the tree being run sets this */
function setActiveInput(state) {
	active = state;
}
function need() {
	if (!active) throw new Error("Input is read while a game runs (in ready, physicsProcess or process)");
	return active;
}
/** Godot's Input singleton, over the running tree's actions. */
var Input = {
	isActionPressed: (action) => need().isActionPressed(action),
	isActionJustPressed: (action) => need().isActionJustPressed(action),
	isActionJustReleased: (action) => need().isActionJustReleased(action),
	getActionStrength: (action) => need().getActionStrength(action),
	getAxis: (negative, positive) => need().getAxis(negative, positive),
	getVector: (negX, posX, negY, posY) => need().getVector(negX, posX, negY, posY)
};
// src/engine/parts.ts
/** Objects the engine made for a node (a mesh, a lens, a light, debug lines): not game objects. */
var parts = /* @__PURE__ */ new WeakSet();
function markPart(...objs) {
	for (const o of objs) parts.add(o);
}
function isPart(o) {
	return parts.has(o);
}
// src/engine/physics.ts
/**
* Physics through Rapier's deterministic build, in Godot's shapes: bodies are nodes, their shapes are CollisionShape3D
* children, areas report what enters them with signals.
*/
var ready = null;
/** Loads Rapier's wasm (once per page). */
function initPhysics() {
	ready ??= RAPIER.init();
	return ready;
}
var _v = new THREE.Vector3();
var _q$1 = new THREE.Quaternion();
var _s = new THREE.Vector3();
var _m$1 = new THREE.Matrix4();
function groups(layer, mask) {
	return (layer & 65535) << 16 | mask & 65535;
}
var pose = () => ({
	position: new THREE.Vector3(),
	quaternion: new THREE.Quaternion()
});
function bodyPose(rb, out) {
	const t = rb.translation();
	const r = rb.rotation();
	out.position.set(t.x, t.y, t.z);
	out.quaternion.set(r.x, r.y, r.z, r.w);
	return out;
}
/**
* Kinematic bodies are velocity based: before a step this sets the velocities that take the body to `to` in that step
* (Rapier turns a body about its centre of mass), and after the step they go back to zero. So between steps a moving
* platform has no velocity, and Rapier's character controller does not drag what stands on it along on some ticks
* and not on others; riders are carried by CharacterBody3D instead, every tick.
*/
function driveTo(rb, to, dt) {
	const from = bodyPose(rb, _now);
	const dq = _dq.copy(to.quaternion).multiply(_qi.copy(from.quaternion).invert());
	if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
	const lc = rb.localCom();
	const com = _c$1.set(lc.x, lc.y, lc.z);
	const lin = _c2.copy(com).applyQuaternion(to.quaternion).add(to.position).sub(com.applyQuaternion(from.quaternion).add(from.position));
	lin.divideScalar(dt);
	const s = Math.hypot(dq.x, dq.y, dq.z);
	const k = s > 1e-12 ? 2 * Math.atan2(s, dq.w) / s / dt : 0;
	rb.setLinvel({
		x: lin.x,
		y: lin.y,
		z: lin.z
	}, true);
	rb.setAngvel({
		x: dq.x * k,
		y: dq.y * k,
		z: dq.z * k
	}, true);
}
function stop(rb) {
	rb.setLinvel({
		x: 0,
		y: 0,
		z: 0
	}, false);
	rb.setAngvel({
		x: 0,
		y: 0,
		z: 0
	}, false);
}
var _now = pose();
var _from = pose();
var _to = pose();
var _dq = new THREE.Quaternion();
var _qi = new THREE.Quaternion();
var _c$1 = new THREE.Vector3();
var _c2 = new THREE.Vector3();
var _size = new THREE.Vector3();
var _rayFrom = new THREE.Vector3();
var _rayTo = new THREE.Vector3();
var _i = new THREE.Vector3();
var _at$1 = new THREE.Vector3();
/** A tree's physics world. */
var Physics = class {
	dt;
	world;
	events = new RAPIER.EventQueue(true);
	owners = /* @__PURE__ */ new Map();
	objects = /* @__PURE__ */ new Set();
	pairs = /* @__PURE__ */ new Map();
	/** The pairs each body or area is in: removing one goes through its own pairs, not every pair. */
	pairsOf = /* @__PURE__ */ new Map();
	/**
	* Colliders removed before this step because their shape changed or was switched off. Their owners stay known
	* until the step's events are read, and what they stop touching counts after what their new colliders start to
	* touch: a resized shape reports no exit and no entry.
	*/
	retired = /* @__PURE__ */ new Set();
	/** ms spent in the last step. */
	lastMs = 0;
	constructor(gravity, dt) {
		this.dt = dt;
		this.world = new RAPIER.World({
			x: 0,
			y: gravity,
			z: 0
		});
		this.world.timestep = dt;
	}
	get bodyCount() {
		return this.objects.size;
	}
	/** @internal */
	_add(obj) {
		this.objects.add(obj);
		for (const c of obj._colliders) this.owners.set(c.handle, obj);
	}
	/** @internal removes a body and tells what it overlapped that it is gone */
	_remove(obj) {
		for (const p of this.pairsOf.get(obj) ?? []) {
			this.pairs.delete(p.key);
			const other = p.a === obj ? p.b : p.a;
			this.pairsOf.get(other).delete(p);
			if (other.tree) exited(other, obj);
		}
		this.pairsOf.delete(obj);
		for (const c of obj._colliders) this.owners.delete(c.handle);
		this.objects.delete(obj);
		if (obj._rb) this.world.removeRigidBody(obj._rb);
	}
	/** @internal a collider made for a body that is in the world already (its shape changed) */
	_addCollider(obj, c) {
		this.owners.set(c.handle, obj);
	}
	/** @internal removes a collider of a body that stays (its shape changed or was switched off); see retired */
	_retire(c) {
		this.retired.add(c.handle);
		this.world.removeCollider(c, true);
	}
	/** @internal the bodies and areas `obj` touches now */
	_touching(obj) {
		return [...this.pairsOf.get(obj) ?? []].map((p) => p.a === obj ? p.b : p.a);
	}
	ownerOf(c) {
		return c ? this.owners.get(c.handle) ?? null : null;
	}
	/**
	* One step: characters standing on moving bodies move with them, kinematic bodies follow their nodes, the world
	* steps, dynamic bodies move their nodes, signals fire.
	*/
	step(root) {
		const t0 = natives.now();
		root.updateMatrixWorld();
		let carried = false;
		for (const o of this.objects) if (o._carry()) carried = true;
		if (carried) root.updateMatrixWorld();
		for (const o of this.objects) {
			o._syncColliders();
			o._beforeStep();
		}
		asEngine(() => this.world.step(this.events));
		for (const o of this.objects) o._afterStep();
		const late = [];
		this.events.drainCollisionEvents((h1, h2, started) => {
			if (!started && (this.retired.has(h1) || this.retired.has(h2))) late.push([h1, h2]);
			else this.contact(h1, h2, started);
		});
		for (const [h1, h2] of late) this.contact(h1, h2, false);
		for (const h of this.retired) this.owners.delete(h);
		this.retired.clear();
		this.lastMs = natives.now() - t0;
	}
	/** Two colliders start or stop touching: their owners enter or exit each other when it is their first or last pair. */
	contact(h1, h2, started) {
		const a = this.owners.get(h1);
		const b = this.owners.get(h2);
		if (!a || !b || a === b || related(a, b)) return;
		const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
		const p = this.pairs.get(key);
		if (started) {
			if (p) p.n++;
			else {
				const made = {
					key,
					a,
					b,
					n: 1
				};
				this.pairs.set(key, made);
				for (const o of [a, b]) {
					const mine = this.pairsOf.get(o);
					if (mine) mine.add(made);
					else this.pairsOf.set(o, /* @__PURE__ */ new Set([made]));
				}
				entered(a, b);
				entered(b, a);
			}
		} else if (p && --p.n <= 0) {
			this.pairs.delete(key);
			this.pairsOf.get(a).delete(p);
			this.pairsOf.get(b).delete(p);
			exited(a, b);
			exited(b, a);
		}
	}
	/**
	* The first solid body a ray from `from` to `to` hits. `areas: true` hits areas too. The points are [x, y, z],
	* { x, y, z } or Vector3s; the hit's point and normal are Vector3s.
	*/
	raycast(from, to, opts = {}) {
		const a = vec3(from, "physics.raycast's from", _rayFrom);
		const dir = _v.copy(vec3(to, "physics.raycast's to", _rayTo)).sub(a);
		const len = dir.length();
		if (len < 1e-9) return null;
		dir.divideScalar(len);
		const ray = new RAPIER.Ray({
			x: a.x,
			y: a.y,
			z: a.z
		}, {
			x: dir.x,
			y: dir.y,
			z: dir.z
		});
		const exclude = new Set(opts.exclude ?? []);
		const hit = this.world.castRayAndGetNormal(ray, len, true, opts.areas ? void 0 : RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(65535, opts.mask ?? 65535), void 0, void 0, exclude.size ? (c) => !exclude.has(this.owners.get(c.handle)) : void 0);
		if (!hit) return null;
		const node = this.owners.get(hit.collider.handle);
		if (!node) return null;
		return {
			node,
			point: new THREE.Vector3(a.x + dir.x * hit.timeOfImpact, a.y + dir.y * hit.timeOfImpact, a.z + dir.z * hit.timeOfImpact),
			normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
			distance: hit.timeOfImpact
		};
	}
	/** The bodies (and areas, with `areas: true`) that overlap a sphere. `center` is [x, y, z], { x, y, z } or a Vector3. */
	overlapSphere(center, radius, opts = {}) {
		const out = /* @__PURE__ */ new Set();
		const at = vec3(center, "physics.overlapSphere's center", _rayFrom);
		this.world.intersectionsWithShape({
			x: at.x,
			y: at.y,
			z: at.z
		}, {
			x: 0,
			y: 0,
			z: 0,
			w: 1
		}, new RAPIER.Ball(radius), (c) => {
			const o = this.owners.get(c.handle);
			if (o) out.add(o);
			return true;
		}, opts.areas ? void 0 : RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(65535, opts.mask ?? 65535));
		return [...out];
	}
	debug = null;
	/** Lines of every collider, for the dev page's physics view. */
	debugLines() {
		if (!this.debug) {
			const geo = new THREE.BufferGeometry();
			this.debug = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
				vertexColors: true,
				depthTest: false,
				transparent: true
			}));
			this.debug.name = "physics-debug";
			this.debug.renderOrder = 999;
			this.debug.frustumCulled = false;
		}
		const { vertices, colors } = this.world.debugRender();
		const geo = this.debug.geometry;
		geo.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
		geo.setAttribute("color", new THREE.BufferAttribute(colors, 4));
		return this.debug;
	}
	dispose() {
		this.world.free();
		this.events.free();
	}
};
function related(a, b) {
	for (let p = a.parent; p; p = p.parent) if (p === b) return true;
	for (let p = b.parent; p; p = p.parent) if (p === a) return true;
	return false;
}
function entered(self, other) {
	if (self instanceof Area3D) {
		if (other instanceof Area3D) {
			self._areas.add(other);
			self.emit("areaEntered", other);
		} else {
			self._bodies.add(other);
			self.emit("bodyEntered", other);
		}
	} else if (self instanceof RigidBody3D && self.contactMonitor && !(other instanceof Area3D)) self.emit("bodyEntered", other);
}
function exited(self, other) {
	if (self instanceof Area3D) {
		if (other instanceof Area3D) {
			if (self._areas.delete(other)) self.emit("areaExited", other);
		} else if (self._bodies.delete(other)) self.emit("bodyExited", other);
	} else if (self instanceof RigidBody3D && self.contactMonitor && !(other instanceof Area3D)) self.emit("bodyExited", other);
}
/**
* A collision shape for the body it is a direct child of. `box` (size), `sphere` (radius), `capsule` and `cylinder`
* (radius, height; along Y), `convex` and `trimesh` (from meshes). `fit: 'model'` sizes it to the node named model
* among its siblings (`fit: true`: everything the body draws); sizes given as well win over the fitted ones.
*
* Its fields can be changed while the game runs: a new shape, size (also `size[1] = 2`), radius, height or fit, a
* move, a turn or a scale of the shape node, and `disabled` rebuild its collider in the next physics step. Shapes
* added to a body or removed from it count from that step too. A resized area reports nothing; a shape switched off
* reports what it touched leaving.
*/
var CollisionShape3D = class extends Node3D {
	shape = "box";
	/** A box's size: [x, y, z], { x, y, z } or a Vector3. None (undefined or null) is 1 m, or the fitted size. */
	size = void 0;
	radius = void 0;
	height = void 0;
	fit = void 0;
	disabled = false;
	constructor() {
		super();
		this.type = "CollisionShape3D";
	}
	/** @internal the Rapier collider description, placed in the body's frame (body world transform without scale) */
	_desc(body, bodyInv) {
		const kind = this.shape;
		const where = `${this._at ? this._at + ": " : ""}CollisionShape3D "${this.name || this.shape}" of ${body.name || body.type}`;
		this.updateWorldMatrix(true, false);
		_m$1.multiplyMatrices(bodyInv, this.matrixWorld).decompose(_v, _q$1, _s);
		const offset = _v.clone();
		const rot = _q$1.clone();
		const scale = _s.clone();
		let target = null;
		if (this.fit) {
			target = this.fit === true ? body : body.getNodeOrNull(this.fit);
			if (!target) throw new Error(`${where}: fit "${this.fit}": no such node in ${body.name || body.type}`);
		}
		if (kind === "convex" || kind === "trimesh") {
			const { vertices, indices } = meshData(target ?? this.parent, bodyInv, kind === "trimesh");
			if (!vertices.length) throw new Error(`${where}: a ${kind} shape needs meshes to build from (set fit to a node that draws)`);
			const desc = kind === "convex" ? RAPIER.ColliderDesc.convexHull(vertices) : RAPIER.ColliderDesc.trimesh(vertices, indices);
			if (!desc) throw new Error(`${where}: could not build a convex hull (flat or too few points)`);
			return desc;
		}
		let size = new THREE.Vector3(1, 1, 1);
		let center = new THREE.Vector3();
		if (target) {
			const box = boundsIn(target, bodyInv, this);
			if (box.isEmpty()) throw new Error(`${where}: fit "${this.fit}" draws nothing to fit to`);
			box.getSize(size);
			box.getCenter(center);
		}
		const sx = Math.abs(scale.x);
		const sy = Math.abs(scale.y);
		const sz = Math.abs(scale.z);
		let desc;
		if (kind === "box") {
			const s = this.size != null ? new THREE.Vector3().copy(vec3(this.size, `${where}: size`)).multiply(new THREE.Vector3(sx, sy, sz)) : size;
			desc = RAPIER.ColliderDesc.cuboid(Math.max(s.x / 2, .001), Math.max(s.y / 2, .001), Math.max(s.z / 2, .001));
		} else if (kind === "sphere") {
			const r = this.radius !== void 0 ? this.radius * Math.max(sx, sy, sz) : target ? Math.max(size.x, size.y, size.z) / 2 : .5;
			desc = RAPIER.ColliderDesc.ball(Math.max(r, .001));
		} else if (kind === "capsule" || kind === "cylinder") {
			const r = this.radius !== void 0 ? this.radius * Math.max(sx, sz) : target ? Math.max(size.x, size.z) / 2 : .5;
			const h = this.height !== void 0 ? this.height * sy : target ? size.y : 2;
			if (kind === "capsule") desc = RAPIER.ColliderDesc.capsule(Math.max((h - 2 * r) / 2, .001), Math.max(r, .001));
			else desc = RAPIER.ColliderDesc.cylinder(Math.max(h / 2, .001), Math.max(r, .001));
		} else throw new Error(`${where}: unknown shape "${kind}" (box, sphere, capsule, cylinder, convex, trimesh)`);
		const c = target ? center : offset;
		desc.setTranslation(c.x, c.y, c.z);
		if (!target) desc.setRotation({
			x: rot.x,
			y: rot.y,
			z: rot.z,
			w: rot.w
		});
		return desc;
	}
};
builtin(CollisionShape3D);
/**
* Puts a node's vector accessor (`proto`'s velocity, linearVelocity, upDirection, targetPosition…) on the node as an
* own, enumerable property, so it lists among the node's fields in its place, and returns the Vector3 it reads. The
* setter copies into that vector, which stays the node's: `ball.linearVelocity = [0, 5, 0]` does what
* `ball.linearVelocity.set(0, 5, 0)` does. A script class field of the same name goes into it too (takeNodeFields).
*/
function ownVector(n, proto, key) {
	ownAccessor$2(n, proto, key);
	return new THREE.Vector3();
}
/** A shape as its collider was built from it: what a change of its fields or of its place is checked against. */
var BuiltShape = class {
	shape;
	/** Null while the shape is switched off, or when it could not be built. */
	collider = null;
	disabled;
	kind;
	/** The size as it was given: compared by its numbers when it is a size, else as the value (_desc reported it once). */
	size;
	sized;
	sizeIs = new THREE.Vector3();
	radius;
	height;
	fit;
	p;
	q;
	s;
	constructor(shape) {
		this.shape = shape;
		this.disabled = shape.disabled;
		this.kind = shape.shape;
		this.size = shape.size;
		const v = asVec3(shape.size, this.sizeIs);
		this.sized = v !== null;
		if (v) this.sizeIs.copy(v);
		this.radius = shape.radius;
		this.height = shape.height;
		this.fit = shape.fit;
		this.p = shape.position.clone();
		this.q = shape.quaternion.clone();
		this.s = shape.scale.clone();
	}
	/** True while the shape has the values its collider was built from. */
	same() {
		const s = this.shape;
		const v = asVec3(s.size, _size);
		return (v ? this.sized && v.equals(this.sizeIs) : !this.sized && (s.size === this.size || s.size == null && this.size == null)) && s.shape === this.kind && s.radius === this.radius && s.height === this.height && s.fit === this.fit && s.disabled === this.disabled && s.position.equals(this.p) && s.quaternion.equals(this.q) && s.scale.equals(this.s);
	}
};
/** The bounds of what `target` draws, in the body's frame. */
function boundsIn(target, bodyInv, skip) {
	const box = new THREE.Box3();
	const b = new THREE.Box3();
	const m = new THREE.Matrix4();
	target.updateWorldMatrix(true, true);
	target.traverse((o) => {
		const mesh = o;
		if (!mesh.isMesh || !mesh.geometry || o === skip || o.isInstancedMesh2) return;
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		b.copy(mesh.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(bodyInv, mesh.matrixWorld));
		box.union(b);
	});
	return box;
}
function meshData(target, bodyInv, withIndex) {
	const verts = [];
	const idx = [];
	const m = new THREE.Matrix4();
	const p = new THREE.Vector3();
	target.updateWorldMatrix(true, true);
	target.traverse((o) => {
		const mesh = o;
		if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
		m.multiplyMatrices(bodyInv, mesh.matrixWorld);
		const pos = mesh.geometry.attributes.position;
		const base = verts.length / 3;
		for (let i = 0; i < pos.count; i++) {
			p.fromBufferAttribute(pos, i).applyMatrix4(m);
			verts.push(p.x, p.y, p.z);
		}
		if (withIndex) {
			const index = mesh.geometry.index;
			if (index) for (let i = 0; i < index.count; i++) idx.push(base + index.getX(i));
			else for (let i = 0; i < pos.count; i++) idx.push(base + i);
		}
	});
	return {
		vertices: new Float32Array(verts),
		indices: new Uint32Array(idx)
	};
}
/**
* The base of bodies and areas (Godot's CollisionObject3D): collision `layer` and `mask` bits, and its shapes.
* The engine's own state and helpers on these classes start with `_`, so a script's fields and methods with plain
* names (target, moving, force, follow…) do not replace them.
*/
var CollisionObject3D = class extends Node3D {
	/** The layers this object is on (bit field, 16 layers). */
	layer = 1;
	/**
	* The layers this object collides with (bit field; all by default). Two objects touch when each one's mask has a
	* bit of the other's layer: enemies on layer 2 with mask 1 hit the world (layer 1) and the player, not each other.
	*/
	mask = 65535;
	friction = .5;
	bounce = 0;
	/** @internal */
	_rb = null;
	/** @internal */
	_colliders = [];
	_sensor() {
		return false;
	}
	_events() {
		return false;
	}
	_colliderMass(_count) {}
	/** @internal */
	_setup() {
		const tree = this.tree;
		const phys = tree.physics;
		this.updateWorldMatrix(true, false);
		this.matrixWorld.decompose(_v, _q$1, _s);
		const pos = _v.clone();
		const rot = _q$1.clone();
		const inv = new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1)).invert();
		const shapes = this.children.filter((c) => c instanceof CollisionShape3D);
		if (!shapes.length) tree._warn(`${this.name || this.type}: a ${this.type} without a CollisionShape3D child collides with nothing`, this);
		const desc = this._bodyDesc().setTranslation(pos.x, pos.y, pos.z).setRotation({
			x: rot.x,
			y: rot.y,
			z: rot.z,
			w: rot.w
		});
		this._rb = phys.world.createRigidBody(desc);
		this._mass = this._colliderMass(shapes.filter((s) => !s.disabled).length);
		this._shapes = shapes.map((s) => this._build(new BuiltShape(s), inv));
		this._colliders = this._shapes.flatMap((b) => b.collider ? [b.collider] : []);
		this._applied = [
			this.layer,
			this.mask,
			this.friction,
			this.bounce
		];
		phys._add(this);
		this._collidersChanged();
	}
	/** The shapes its colliders were built from, in children order. */
	_shapes = [];
	/** The mass each collider was given (RigidBody3D: its mass shared out among its colliders). */
	_mass = void 0;
	/** Makes the collider of a shape that is switched on. */
	_build(b, inv) {
		if (b.disabled) return b;
		const tree = this.tree;
		let cd;
		try {
			cd = b.shape._desc(this, inv);
		} catch (e) {
			tree._error(e, b.shape, "making its collision shape");
			return b;
		}
		cd.setCollisionGroups(groups(this.layer, this.mask)).setFriction(this.friction).setRestitution(this.bounce);
		if (this._sensor()) cd.setSensor(true).setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
		if (this._events()) cd.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
		if (this._mass !== void 0) cd.setMass(this._mass);
		b.collider = tree.physics.world.createCollider(cd, this._rb);
		return b;
	}
	/** True while its shape children are the ones its colliders were built from, with the same values. */
	_shapesSame() {
		let i = 0;
		for (const c of this.children) {
			if (!(c instanceof CollisionShape3D)) continue;
			const b = this._shapes[i++];
			if (b?.shape !== c || !b.same()) return false;
		}
		return i === this._shapes.length;
	}
	/** Builds the colliders of shapes that changed, were added or were switched on; removes those of shapes that went or were switched off. */
	_rebuild() {
		const phys = this.tree.physics;
		this.updateWorldMatrix(true, false);
		this.matrixWorld.decompose(_v, _q$1, _s);
		const inv = new THREE.Matrix4().compose(_v, _q$1, new THREE.Vector3(1, 1, 1)).invert();
		const old = new Map(this._shapes.map((b) => [b.shape, b]));
		this._shapes = this.children.filter((c) => c instanceof CollisionShape3D).map((s) => {
			const b = old.get(s);
			old.delete(s);
			if (b?.same()) return b;
			if (b?.collider) phys._retire(b.collider);
			const made = this._build(new BuiltShape(s), inv);
			if (made.collider) phys._addCollider(this, made.collider);
			return made;
		});
		for (const b of old.values()) if (b.collider) phys._retire(b.collider);
		this._colliders = this._shapes.flatMap((b) => b.collider ? [b.collider] : []);
		this._collidersChanged();
	}
	/** @internal its colliders were made, or made again because a shape changed */
	_collidersChanged() {}
	_applied = [];
	/** @internal shapes, mass, layer, mask, friction and bounce changed since setup go to the colliders */
	_syncColliders() {
		if (!this._shapesSame()) this._rebuild();
		const mass = this._colliderMass(this._colliders.length);
		if (mass !== this._mass) {
			for (const c of this._colliders) c.setMass(mass);
			this._mass = mass;
		}
		const a = this._applied;
		if (a[0] === this.layer && a[1] === this.mask && a[2] === this.friction && a[3] === this.bounce) return;
		for (const c of this._colliders) {
			c.setCollisionGroups(groups(this.layer, this.mask));
			c.setFriction(this.friction);
			c.setRestitution(this.bounce);
		}
		this._applied = [
			this.layer,
			this.mask,
			this.friction,
			this.bounce
		];
	}
	/** @internal moves a body standing on a moving one along with it, before the step; true if it moved */
	_carry() {
		return false;
	}
	/**
	* @internal where this body is (`from`) and where the coming step takes it (`to`), for what stands on it; false when
	* it does not move by itself.
	*/
	_stepMotion(_from, _to) {
		return false;
	}
	/** @internal */
	_exitTree() {
		if (!this._rb || !this.tree) return;
		this.tree.physics._remove(this);
		this._rb = null;
		this._colliders = [];
		this._shapes = [];
	}
	/** @internal */
	_beforeStep() {}
	/** @internal */
	_afterStep() {}
	/** Moves the physics body to where the node is now (kinematic bodies and areas follow their node). */
	_follow() {
		const rb = this._rb;
		this.matrixWorld.decompose(_v, _q$1, _s);
		const t = rb.translation();
		const r = rb.rotation();
		if (t.x === _v.x && t.y === _v.y && t.z === _v.z && r.x === _q$1.x && r.y === _q$1.y && r.z === _q$1.z && r.w === _q$1.w) return;
		rb.setNextKinematicTranslation({
			x: _v.x,
			y: _v.y,
			z: _v.z
		});
		rb.setNextKinematicRotation({
			x: _q$1.x,
			y: _q$1.y,
			z: _q$1.z,
			w: _q$1.w
		});
	}
	/** Puts the node where the physics body is. */
	_pull() {
		const rb = this._rb;
		const t = rb.translation();
		const r = rb.rotation();
		_v.set(t.x, t.y, t.z);
		_q$1.set(r.x, r.y, r.z, r.w);
		const p = this.parent;
		if (p && p.parent) {
			p.updateWorldMatrix(true, false);
			_m$1.copy(p.matrixWorld).invert();
			_v.applyMatrix4(_m$1);
			_q$1.premultiply(new THREE.Quaternion().setFromRotationMatrix(p.matrixWorld).invert());
		}
		this.position.copy(_v);
		this.quaternion.copy(_q$1);
	}
};
/** A body that does not move (floors, walls). */
var StaticBody3D = class extends CollisionObject3D {
	constructor() {
		super();
		this.type = "StaticBody3D";
	}
	_bodyDesc() {
		return RAPIER.RigidBodyDesc.fixed();
	}
};
builtin(StaticBody3D);
/**
* A body moved by code (moving platforms, lifts, doors): set its position or rotation in physicsProcess and it moves
* there in that tick's physics step. It pushes dynamic bodies, and a CharacterBody3D standing on it moves with it.
*/
var AnimatableBody3D = class extends CollisionObject3D {
	/** Where the body was last sent: the node's pose then. */
	_sentPose = pose();
	_moving = false;
	constructor() {
		super();
		this.type = "AnimatableBody3D";
	}
	_bodyDesc() {
		return RAPIER.RigidBodyDesc.kinematicVelocityBased();
	}
	/** @internal */
	_setup() {
		super._setup();
		this.matrixWorld.decompose(this._sentPose.position, this._sentPose.quaternion, _s);
	}
	/** @internal */
	_stepMotion(from, to) {
		this.matrixWorld.decompose(to.position, to.quaternion, _s);
		if (to.position.equals(this._sentPose.position) && to.quaternion.equals(this._sentPose.quaternion)) return false;
		bodyPose(this._rb, from);
		return true;
	}
	/** @internal */
	_beforeStep() {
		if (!this._stepMotion(_from, _to)) return;
		driveTo(this._rb, _to, this.tree.dt);
		this._sentPose.position.copy(_to.position);
		this._sentPose.quaternion.copy(_to.quaternion);
		this._moving = true;
	}
	/** @internal */
	_afterStep() {
		if (!this._moving) return;
		stop(this._rb);
		this._moving = false;
	}
};
builtin(AnimatableBody3D);
/**
* A body moved by physics: gravity, impulses, collisions. Set `contactMonitor` to get bodyEntered / bodyExited.
* Every field can be changed while the game runs and counts from the next physics step: mass, gravityScale,
* linearDamp, angularDamp, lockRotation, ccd, canSleep and contactMonitor (turned on, it reports what the body
* touches already). With every shape switched off (`disabled`) it keeps its mass and falls through everything.
*/
var RigidBody3D = class RigidBody3D extends CollisionObject3D {
	mass = 1;
	gravityScale = 1;
	linearDamp = 0;
	angularDamp = 0;
	/** Keeps it upright: no rotation from collisions. Turning it on stops the body turning. */
	lockRotation = false;
	/** Continuous collision detection, for fast small bodies. */
	ccd = false;
	canSleep = true;
	contactMonitor = false;
	_linearVelocity = ownVector(this, RigidBody3D.prototype, "linearVelocity");
	_angularVelocity = ownVector(this, RigidBody3D.prototype, "angularVelocity");
	_seen = {
		p: new THREE.Vector3(),
		q: new THREE.Quaternion(),
		lv: new THREE.Vector3(),
		av: new THREE.Vector3()
	};
	_force = new THREE.Vector3();
	_torque = new THREE.Vector3();
	/** The settings as last given to the physics body; `bare` is the mass it has without colliders. */
	_given = {
		gravityScale: 1,
		linearDamp: 0,
		angularDamp: 0,
		lockRotation: false,
		ccd: false,
		contactMonitor: false,
		bare: 0
	};
	constructor() {
		super();
		this.type = "RigidBody3D";
	}
	/** m/s. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
	get linearVelocity() {
		return this._linearVelocity;
	}
	set linearVelocity(v) {
		this._linearVelocity.copy(vec3(v, `${this.name || this.type}.linearVelocity`));
	}
	/** Radians per second about each axis. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
	get angularVelocity() {
		return this._angularVelocity;
	}
	set angularVelocity(v) {
		this._angularVelocity.copy(vec3(v, `${this.name || this.type}.angularVelocity`));
	}
	_bodyDesc() {
		const d = RAPIER.RigidBodyDesc.dynamic().setGravityScale(this.gravityScale).setLinearDamping(this.linearDamp).setAngularDamping(this.angularDamp).setCcdEnabled(this.ccd).setLinvel(this.linearVelocity.x, this.linearVelocity.y, this.linearVelocity.z).setAngvel({
			x: this.angularVelocity.x,
			y: this.angularVelocity.y,
			z: this.angularVelocity.z
		});
		if (this.lockRotation) d.lockRotations();
		return d;
	}
	_events() {
		return true;
	}
	_colliderMass(count) {
		return count ? this.mass / count : void 0;
	}
	/** @internal */
	_setup() {
		super._setup();
		const { gravityScale, linearDamp, angularDamp, lockRotation, ccd, contactMonitor } = this;
		this._given = {
			gravityScale,
			linearDamp,
			angularDamp,
			lockRotation,
			ccd,
			contactMonitor,
			bare: 0
		};
		this._remember();
	}
	/** The settings changed since the last step go to the physics body. */
	_giveSettings(rb) {
		const g = this._given;
		const bare = this._colliders.length ? 0 : this.mass;
		if (g.bare !== bare) rb.setAdditionalMass(g.bare = bare, true);
		if (g.gravityScale !== this.gravityScale) {
			rb.setGravityScale(g.gravityScale = this.gravityScale, false);
			rb.wakeUp();
		}
		if (g.linearDamp !== this.linearDamp) rb.setLinearDamping(g.linearDamp = this.linearDamp);
		if (g.angularDamp !== this.angularDamp) rb.setAngularDamping(g.angularDamp = this.angularDamp);
		if (g.ccd !== this.ccd) rb.enableCcd(g.ccd = this.ccd);
		if (g.lockRotation !== this.lockRotation) {
			rb.lockRotations(g.lockRotation = this.lockRotation, true);
			if (this.lockRotation) this.angularVelocity.set(0, 0, 0);
		}
		if (!this.canSleep) rb.wakeUp();
		if (g.contactMonitor !== this.contactMonitor) {
			g.contactMonitor = this.contactMonitor;
			if (this.contactMonitor) {
				for (const o of this.tree.physics._touching(this)) if (!(o instanceof Area3D)) this.emit("bodyEntered", o);
			}
		}
	}
	_remember() {
		this._seen.p.copy(this.position);
		this._seen.q.copy(this.quaternion);
		this._seen.lv.copy(this.linearVelocity);
		this._seen.av.copy(this.angularVelocity);
	}
	/** @internal what a script changed since the last step goes to the body */
	_beforeStep() {
		const rb = this._rb;
		this._giveSettings(rb);
		if (!this.position.equals(this._seen.p) || !this.quaternion.equals(this._seen.q)) {
			this.matrixWorld.decompose(_v, _q$1, _s);
			rb.setTranslation({
				x: _v.x,
				y: _v.y,
				z: _v.z
			}, true);
			rb.setRotation({
				x: _q$1.x,
				y: _q$1.y,
				z: _q$1.z,
				w: _q$1.w
			}, true);
		}
		if (!this.linearVelocity.equals(this._seen.lv)) rb.setLinvel(this.linearVelocity, true);
		if (!this.angularVelocity.equals(this._seen.av)) rb.setAngvel(this.angularVelocity, true);
		if (this._force.lengthSq()) rb.addForce(this._force, true);
		if (this._torque.lengthSq()) rb.addTorque(this._torque, true);
	}
	/** @internal */
	_afterStep() {
		const rb = this._rb;
		if (this._force.lengthSq() || this._torque.lengthSq()) {
			rb.resetForces(false);
			rb.resetTorques(false);
			this._force.set(0, 0, 0);
			this._torque.set(0, 0, 0);
		}
		if (!rb.isSleeping()) {
			this._pull();
			const lv = rb.linvel();
			const av = rb.angvel();
			this.linearVelocity.set(lv.x, lv.y, lv.z);
			this.angularVelocity.set(av.x, av.y, av.z);
		}
		this._remember();
	}
	applyCentralImpulse(impulse) {
		this._rb?.applyImpulse(vec3(impulse, `${this.name || this.type}.applyCentralImpulse`, _i), true);
	}
	/** An impulse at a point in world space. */
	applyImpulse(impulse, at) {
		if (!at) return this.applyCentralImpulse(impulse);
		const what = `${this.name || this.type}.applyImpulse`;
		this._rb?.applyImpulseAtPoint(vec3(impulse, what, _i), vec3(at, `${what}'s at`, _at$1), true);
	}
	applyTorqueImpulse(impulse) {
		this._rb?.applyTorqueImpulse(vec3(impulse, `${this.name || this.type}.applyTorqueImpulse`, _i), true);
	}
	/** A force for this tick. */
	applyCentralForce(force) {
		this._force.add(vec3(force, `${this.name || this.type}.applyCentralForce`, _i));
	}
	applyTorque(torque) {
		this._torque.add(vec3(torque, `${this.name || this.type}.applyTorque`, _i));
	}
	get sleeping() {
		return this._rb?.isSleeping() ?? false;
	}
};
builtin(RigidBody3D);
var LEAVE = [
	"addVelocity",
	"addUpwardVelocity",
	"doNothing"
];
/** CharacterBody3D controller settings before any is applied. */
var unapplied = () => ({
	up: new THREE.Vector3(NaN, NaN, NaN),
	angle: NaN,
	step: NaN,
	leave: ""
});
/** The gap Rapier's character controller keeps between a character and what it touches. */
var OFFSET = .02;
/** A contact this close counts as touching (the offset plus a little). */
var TOUCH = .03;
/** Godot's FLOOR_ANGLE_THRESHOLD: a floor exactly at floorMaxAngle still counts. */
var ANGLE_SLACK = .01;
/** A floor hit on the way ranks below the floor a body stands on where the move ends. */
var ON_THE_WAY = Number.MAX_VALUE;
/** Shapes made of many pieces, where one contact query gives only the nearest piece. */
var COMPOSITE = /* @__PURE__ */ new Set([
	RAPIER.ShapeType.TriMesh,
	RAPIER.ShapeType.HeightField,
	RAPIER.ShapeType.Compound,
	RAPIER.ShapeType.Polyline,
	RAPIER.ShapeType.Voxels
]);
/** The radius of a ball around a shape's centre that holds all of it. */
function boundingRadius(s) {
	if (s instanceof RAPIER.Ball) return s.radius;
	if (s instanceof RAPIER.Capsule) return s.halfHeight + s.radius;
	if (s instanceof RAPIER.Cylinder) return Math.hypot(s.halfHeight, s.radius);
	if (s instanceof RAPIER.Cuboid) return Math.hypot(s.halfExtents.x, s.halfExtents.y, s.halfExtents.z);
	const v = s.vertices;
	let r = 0;
	if (v) for (let i = 0; i < v.length; i += 3) r = Math.max(r, Math.hypot(v[i], v[i + 1], v[i + 2]));
	return r || 1;
}
var vec = (v) => new THREE.Vector3(v.x, v.y, v.z);
/**
* A body moved by code with collision response, for players and enemies (Godot's CharacterBody3D): set `velocity`,
* call `moveAndSlide()`, then ask `isOnFloor()`. Built on Rapier's kinematic character controller.
*
* Every moveAndSlide() finds the floor anew, also when standing still: floor is a contact whose normal is within
* floorMaxAngle of upDirection (steeper ones are wall or ceiling), and a body that was on the floor and is not moving
* up snaps down onto one up to floorSnapLength below. Standing on a moving body (an AnimatableBody3D, another
* CharacterBody3D) carries it along in every tick that calls moveAndSlide(), round the turn when it rotates (the
* position; the facing stays); leaving one adds its velocity (platformOnLeave).
* Its fields can be changed at any time.
*/
var CharacterBody3D = class CharacterBody3D extends CollisionObject3D {
	_velocity = ownVector(this, CharacterBody3D.prototype, "velocity");
	_upDirection = ownVector(this, CharacterBody3D.prototype, "upDirection").set(0, 1, 0);
	/** The steepest slope that counts as floor, in radians. */
	floorMaxAngle = Math.PI / 4;
	/** How far down it snaps onto the floor when walking off a step or down a slope (0: off). */
	floorSnapLength = .1;
	/** Steps up to this height are climbed (0: off). */
	stepHeight = 0;
	/** On leaving a moving floor: add its velocity, add it without the downward part, or nothing. */
	platformOnLeave = "addVelocity";
	_ctrl = null;
	/** The controller's settings as last applied. */
	_cfg = unapplied();
	_onFloor = false;
	_onWall = false;
	_onCeiling = false;
	_floorNormal = new THREE.Vector3(0, 1, 0);
	_floorBody = null;
	/** The moving body it stands on, carried along in the coming step. */
	_platform = null;
	/** The moving body it just left, carried along once more in the coming step. */
	_left = null;
	_platformVelocity = new THREE.Vector3();
	/** moveAndSlide() ran since the last physics step: only then does the step carry it. */
	_slid = false;
	_collisions = [];
	/** Where the engine last put the node (world): anything else means a script moved it. */
	_placed = new THREE.Vector3();
	/** Where the body was last sent (world). */
	_sent = new THREE.Vector3();
	_moving = false;
	_probe = null;
	/** How much free top a step needs to be climbed. */
	_stepWidth = .05;
	constructor() {
		super();
		this.type = "CharacterBody3D";
	}
	/** m/s: what moveAndSlide() moves it by. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
	get velocity() {
		return this._velocity;
	}
	set velocity(v) {
		this._velocity.copy(vec3(v, `${this.name || this.type}.velocity`));
	}
	/** Which way is up: floor, wall and ceiling are told apart by it. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
	get upDirection() {
		return this._upDirection;
	}
	set upDirection(v) {
		this._upDirection.copy(vec3(v, `${this.name || this.type}.upDirection`));
	}
	_bodyDesc() {
		return RAPIER.RigidBodyDesc.kinematicVelocityBased();
	}
	/** @internal */
	_setup() {
		super._setup();
		const c = this.tree.physics.world.createCharacterController(OFFSET);
		c.setSlideEnabled(true);
		c.disableSnapToGround();
		this._ctrl = c;
		this._cfg = unapplied();
		this._placed.setFromMatrixPosition(this.matrixWorld);
		this._sent.copy(this._placed);
	}
	/** @internal its collider was made, or made again because its shape changed: the floor probe and the step width follow it */
	_collidersChanged() {
		this._probe = null;
		this._stepWidth = .05;
		this._cfg.step = NaN;
		const col = this._colliders[0];
		if (!col) return;
		this._probe = new RAPIER.Ball(boundingRadius(col.shape) + TOUCH);
		const s = col.shape;
		if (s instanceof RAPIER.Capsule || s instanceof RAPIER.Ball) this._stepWidth = s.radius / 2;
	}
	/** @internal */
	_exitTree() {
		if (this._ctrl && this.tree) this.tree.physics.world.removeCharacterController(this._ctrl);
		this._ctrl = null;
		this._platform = null;
		this._left = null;
		this._platformVelocity.set(0, 0, 0);
		this._floorBody = null;
		super._exitTree();
	}
	/** Applies the controller settings that changed since the last move (and checks platformOnLeave). */
	_configure(c) {
		const k = this._cfg;
		if (k.leave !== this.platformOnLeave) {
			if (!LEAVE.includes(this.platformOnLeave)) throw new Error(`${this.name || "CharacterBody3D"}: platformOnLeave is "${this.platformOnLeave}"; it takes ${LEAVE.map((s) => `"${s}"`).join(", ")}`);
			k.leave = this.platformOnLeave;
		}
		if (!k.up.equals(this.upDirection)) {
			const u = _v.copy(this.upDirection).normalize();
			c.setUp({
				x: u.x,
				y: u.y,
				z: u.z
			});
			k.up.copy(this.upDirection);
		}
		if (k.angle !== this.floorMaxAngle) {
			c.setMaxSlopeClimbAngle(this.floorMaxAngle + ANGLE_SLACK);
			c.setMinSlopeSlideAngle(this.floorMaxAngle + ANGLE_SLACK);
			k.angle = this.floorMaxAngle;
		}
		if (k.step !== this.stepHeight) {
			if (this.stepHeight > 0) c.enableAutostep(this.stepHeight, this._stepWidth, false);
			else c.disableAutostep();
			k.step = this.stepHeight;
		}
	}
	/**
	* Moves by velocity × dt, sliding along what it hits. Afterwards isOnFloor(), isOnWall() and isOnCeiling() describe
	* the move, and velocity loses the parts that pushed into the floor, the ceiling or a wall. Returns true if it hit
	* or touches something. With every shape switched off (`disabled`) it moves by velocity through everything.
	*/
	moveAndSlide() {
		const tree = this.tree;
		const rb = this._rb;
		const col = this._colliders[0];
		const ctrl = this._ctrl;
		if (!tree || !rb || !ctrl) throw new Error(`${this.name || "CharacterBody3D"}: moveAndSlide() works once the body is in the tree (in physicsProcess)`);
		const phys = tree.physics;
		this._configure(ctrl);
		this.updateWorldMatrix(true, false);
		const start = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
		if (start.distanceToSquared(this._placed) > 1e-18) {
			rb.setTranslation({
				x: start.x,
				y: start.y,
				z: start.z
			}, true);
			phys.world.propagateModifiedBodyPositionsToColliders();
			this._sent.copy(start);
		}
		const dt = tree.dt;
		const up = new THREE.Vector3().copy(this.upDirection).normalize();
		const wasOnFloor = this._onFloor;
		const movingUp = this.velocity.dot(up) > 0;
		this._onFloor = false;
		this._onWall = false;
		this._onCeiling = false;
		this._floorNormal.copy(up);
		this._floorBody = null;
		this._collisions = [];
		if (!col) return this._endMove(start.addScaledVector(this.velocity, dt), up);
		const solid = (c) => {
			const o = phys.ownerOf(c);
			return o !== this && !(o instanceof CharacterBody3D && o._platform === this);
		};
		const filter = groups(65535, this.mask);
		ctrl.computeColliderMovement(col, {
			x: this.velocity.x * dt,
			y: this.velocity.y * dt,
			z: this.velocity.z * dt
		}, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, solid);
		const m = ctrl.computedMovement();
		const end = start.clone().add(new THREE.Vector3(m.x, m.y, m.z));
		const cosFloor = Math.cos(this.floorMaxAngle + ANGLE_SLACK);
		let floorGap = 1e400;
		const floor = (n, body, gap) => {
			this._onFloor = true;
			if (gap >= floorGap) return;
			floorGap = gap;
			this._floorNormal.copy(n);
			this._floorBody = body;
		};
		for (let i = 0; i < ctrl.numComputedCollisions(); i++) {
			const c = ctrl.computedCollision(i);
			if (!c) continue;
			const n = vec(c.normal1);
			const body = phys.ownerOf(c.collider);
			this._collisions.push({
				collider: body,
				normal: n,
				position: vec(c.witness1)
			});
			const d = n.dot(up);
			if (d >= cosFloor) floor(n, body, ON_THE_WAY);
			else if (-d >= cosFloor) this._onCeiling = true;
			else {
				this._onWall = true;
				const across = n.clone().addScaledVector(up, -d);
				if (across.lengthSq() > 1e-12) {
					across.normalize();
					const into = this.velocity.dot(across);
					if (into < 0) this.velocity.addScaledVector(across, -into);
				}
			}
		}
		const at = col.translation();
		const pos = {
			x: at.x + m.x,
			y: at.y + m.y,
			z: at.z + m.z
		};
		const rot = col.rotation();
		const down = {
			x: -up.x,
			y: -up.y,
			z: -up.z
		};
		const standOn = (other, n, point, gap) => {
			const body = phys.ownerOf(other);
			if (!this._collisions.some((s) => s.collider === body)) this._collisions.push({
				collider: body,
				normal: n,
				position: vec(point)
			});
			floor(n, body, gap);
		};
		if (!movingUp && this._probe) {
			const pieces = /* @__PURE__ */ new Set();
			phys.world.intersectionsWithShape(pos, rot, this._probe, (other) => {
				const ct = other.contactShape(col.shape, pos, rot, TOUCH);
				if (!ct) return true;
				const n = vec(ct.normal1);
				if (n.dot(up) >= cosFloor) standOn(other, n, ct.point1, ct.distance);
				else if (COMPOSITE.has(other.shapeType())) pieces.add(other.handle);
				return true;
			}, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, col, void 0, solid);
			if (pieces.size) {
				const hit = phys.world.castShape(pos, rot, down, col.shape, 0, TOUCH, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, col, void 0, (c) => pieces.has(c.handle));
				const n = hit && vec(hit.normal1);
				if (hit && n && n.dot(up) >= cosFloor) standOn(hit.collider, n, hit.witness1, hit.time_of_impact);
			}
		}
		if (!this._onFloor && wasOnFloor && !movingUp && this.floorSnapLength > 0) {
			const hit = phys.world.castShape(pos, rot, down, col.shape, OFFSET, this.floorSnapLength, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, filter, col, void 0, solid);
			if (hit) {
				const n = vec(hit.normal1);
				if (n.dot(up) >= cosFloor) {
					end.addScaledVector(up, -hit.time_of_impact);
					const body = phys.ownerOf(hit.collider);
					this._collisions.push({
						collider: body,
						normal: n,
						position: vec(hit.witness1)
					});
					floor(n, body, OFFSET);
				}
			}
		}
		return this._endMove(end, up);
	}
	/** Puts the node where the move ended, and takes off the velocity into the floor or the ceiling it ended on. */
	_endMove(end, up) {
		this.globalPosition = end;
		this._placed.copy(end);
		const vUp = this.velocity.dot(up);
		if (this._onFloor && vUp < 0 || this._onCeiling && vUp > 0) this.velocity.addScaledVector(up, -vUp);
		const fb = this._floorBody;
		const platform = fb instanceof AnimatableBody3D || fb instanceof CharacterBody3D ? fb : null;
		const prev = this._platform;
		if (prev && !this._onFloor && !this._onWall) {
			if (this.platformOnLeave !== "doNothing") {
				const v = this._platformVelocity.clone();
				const vu = v.dot(up);
				if (this.platformOnLeave === "addUpwardVelocity" && vu < 0) v.addScaledVector(up, -vu);
				this.velocity.add(v);
			}
			this._left = prev;
		}
		if (platform !== prev) this._platformVelocity.set(0, 0, 0);
		this._platform = platform;
		this._slid = true;
		return this._collisions.length > 0;
	}
	/**
	* @internal moves with the floor it stands on (or has just left), in the step that moves the floor; only after a
	* moveAndSlide(), as in Godot, so a body that stopped moving itself stays where it is
	*/
	_carry() {
		const slid = this._slid;
		const left = this._left;
		this._slid = false;
		this._left = null;
		const pf = this._platform ?? left;
		const rb = this._rb;
		const col = this._colliders[0];
		if (!pf || !rb || !col || !this.tree) return false;
		if (!slid || !pf.tree || !pf._rb || related(this, pf)) {
			this._platform = null;
			this._platformVelocity.set(0, 0, 0);
			return false;
		}
		if (!pf._stepMotion(_from, _to)) {
			this._platformVelocity.set(0, 0, 0);
			return false;
		}
		this.updateWorldMatrix(true, false);
		const p = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
		const dq = _dq.copy(_to.quaternion).multiply(_qi.copy(_from.quaternion).invert());
		const delta = p.clone().sub(_from.position).applyQuaternion(dq).add(_to.position).sub(p);
		if (pf === this._platform) this._platformVelocity.copy(delta).divideScalar(this.tree.dt);
		const len = delta.length();
		if (len < 1e-12) return false;
		const phys = this.tree.physics;
		const t = rb.translation();
		const c = col.translation();
		const dir = delta.divideScalar(len);
		const hit = phys.world.castShape({
			x: c.x + p.x - t.x,
			y: c.y + p.y - t.y,
			z: c.z + p.z - t.z
		}, col.rotation(), {
			x: dir.x,
			y: dir.y,
			z: dir.z
		}, col.shape, OFFSET, len, false, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, groups(65535, this.mask), col, void 0, (o) => {
			const owner = phys.ownerOf(o);
			return owner !== this && owner !== pf && !(owner instanceof CharacterBody3D);
		});
		const moved = dir.multiplyScalar(hit ? Math.max(0, hit.time_of_impact) : len);
		this.globalPosition = p.add(moved);
		this._placed.add(moved);
		return true;
	}
	/** @internal */
	_stepMotion(from, to) {
		this.updateWorldMatrix(true, false);
		to.position.setFromMatrixPosition(this.matrixWorld);
		if (to.position.distanceToSquared(this._sent) <= 1e-18) return false;
		bodyPose(this._rb, from);
		to.quaternion.copy(from.quaternion);
		return true;
	}
	/**
	* @internal the body moves by velocity to where moveAndSlide and the floor put the node, so the solver sees the
	* motion; what a script moved the node by after that is a teleport
	*/
	_beforeStep() {
		const rb = this._rb;
		this.updateWorldMatrix(true, false);
		const p = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
		if (p.distanceToSquared(this._sent) <= 1e-18) return;
		const from = this._sent;
		if (p.distanceToSquared(this._placed) > 1e-18) {
			from.add(p).sub(this._placed);
			rb.setTranslation({
				x: from.x,
				y: from.y,
				z: from.z
			}, true);
			this._placed.copy(p);
		}
		if (from.distanceToSquared(p) > 1e-18) {
			bodyPose(rb, _to);
			_to.position.copy(p);
			driveTo(rb, _to, this.tree.dt);
			this._moving = true;
		}
		this._sent.copy(p);
	}
	/** @internal */
	_afterStep() {
		if (!this._moving) return;
		stop(this._rb);
		this._moving = false;
	}
	isOnFloor() {
		return this._onFloor;
	}
	isOnWall() {
		return this._onWall;
	}
	isOnCeiling() {
		return this._onCeiling;
	}
	/** The floor's normal (upDirection when not on the floor). */
	getFloorNormal() {
		return this._floorNormal.clone();
	}
	/** The body it stands on (null in the air). */
	getFloorCollider() {
		return this._onFloor && this._floorBody?.tree ? this._floorBody : null;
	}
	/** The velocity of the floor where the body stands, m/s, from the last physics step (zero on still ground). */
	getPlatformVelocity() {
		return this._platformVelocity.clone();
	}
	getSlideCollisionCount() {
		return this._collisions.length;
	}
	getSlideCollision(i) {
		return this._collisions[i];
	}
};
builtin(CharacterBody3D);
/**
* A region that reports what enters and leaves it: `bodyEntered(body)`, `bodyExited(body)`, `areaEntered(area)`,
* `areaExited(area)`. It follows its node, so it can ride on a player. It does not report the body it belongs to.
*/
var Area3D = class extends CollisionObject3D {
	/** @internal */
	_bodies = /* @__PURE__ */ new Set();
	/** @internal */
	_areas = /* @__PURE__ */ new Set();
	constructor() {
		super();
		this.type = "Area3D";
	}
	_bodyDesc() {
		return RAPIER.RigidBodyDesc.kinematicPositionBased();
	}
	_sensor() {
		return true;
	}
	_events() {
		return true;
	}
	/** @internal */
	_beforeStep() {
		this._follow();
	}
	/** @internal */
	_exitTree() {
		super._exitTree();
		this._bodies.clear();
		this._areas.clear();
	}
	getOverlappingBodies() {
		return [...this._bodies];
	}
	getOverlappingAreas() {
		return [...this._areas];
	}
	overlapsBody(body) {
		return this._bodies.has(body);
	}
};
builtin(Area3D);
/** A ray from the node to `targetPosition` (in the node's space), checked when asked, once per tick. */
var RayCast3D = class RayCast3D extends Node3D {
	_targetPosition = ownVector(this, RayCast3D.prototype, "targetPosition").set(0, -1, 0);
	enabled = true;
	/** The layers it hits (all by default). */
	mask = 65535;
	/** Ignores the body this ray belongs to. */
	excludeParent = true;
	collideWithAreas = false;
	_castTick = -1;
	_result = null;
	constructor() {
		super();
		this.type = "RayCast3D";
	}
	/** Where the ray ends, in the node's space. Assigning [x, y, z], { x, y, z } or a Vector3 copies it in. */
	get targetPosition() {
		return this._targetPosition;
	}
	set targetPosition(v) {
		this._targetPosition.copy(vec3(v, `${this.name || this.type}.targetPosition`));
	}
	/** Casts now, even if it was cast this tick. */
	forceRaycastUpdate() {
		const tree = this.tree;
		this._result = null;
		if (!tree || !this.enabled) return;
		this.updateWorldMatrix(true, false);
		const from = new THREE.Vector3().setFromMatrixPosition(this.matrixWorld);
		const to = this.targetPosition.clone().applyMatrix4(this.matrixWorld);
		const exclude = [];
		if (this.excludeParent) {
			for (let p = this.parent; p; p = p.parent) if (p instanceof CollisionObject3D) exclude.push(p);
		}
		this._result = tree.physics.raycast(from, to, {
			mask: this.mask,
			exclude,
			areas: this.collideWithAreas
		});
		this._castTick = tree.tick;
	}
	_fresh() {
		if (this.tree && this._castTick !== this.tree.tick) this.forceRaycastUpdate();
		return this._result;
	}
	isColliding() {
		return this._fresh() !== null;
	}
	getCollider() {
		return this._fresh()?.node ?? null;
	}
	getCollisionPoint() {
		return this._fresh()?.point.clone() ?? null;
	}
	getCollisionNormal() {
		return this._fresh()?.normal.clone() ?? null;
	}
	getCollisionDistance() {
		return this._fresh()?.distance ?? 1e400;
	}
};
builtin(RayCast3D);
// src/engine/tree.ts
/** Built-in signals that fire often; they are counted in the trace but not listed one by one. */
var QUIET = /* @__PURE__ */ new Set(["timeout"]);
/**
* Godot's SceneTree: the root of the running game, its clock, its physics world, its random numbers and its groups.
* Nodes reach it as `this.tree`.
*
* Lifetimes: repeating things (setInterval, requestAnimationFrame loops, event listeners, signal connections) belong
* to the node that made them and stop when it leaves the tree. One-shots (setTimeout, tree.after) belong to the scene:
* they fire after their node is freed, and a scene change or reload cancels them; the listeners and connections a
* freed node's one-shot makes belong to the scene too. `this.after(seconds, fn)` belongs to its node. Autoloads keep
* everything until the tree ends, and the methods their classes add run as their code wherever they are called from. A
* scene change also removes what the scene's code added to tree.scene and to the page's body, and puts the HUD back as
* ui.html has it.
*/
var SceneTree = class {
	host;
	/** The top node: autoloads and the current scene are its children. */
	root;
	/** The three.js scene that renders (the root is in it). */
	scene = new THREE.Scene();
	/** The scene that was changed to last. */
	current = null;
	/** Its path, when it was changed to by path; null for a scene object (an imported scene). */
	currentPath = null;
	/** The scene it was made from, by path or as an object: what reloadCurrentScene makes again. */
	currentScene = null;
	random;
	physics;
	input;
	trace = new Trace();
	/** Ticks since the start. */
	tick = 0;
	/** Ticks the tree ran unpaused: the clock of the timers of nodes that stop while it is paused. */
	activeTick = 0;
	/** Seconds of game time since the start (tick × dt). */
	time = 0;
	/** Seconds per tick. */
	dt;
	/** Gravity along Y in m/s² (negative is down). */
	gravity;
	/** While true, only nodes with processMode 'always' process, and physics stands still. */
	paused = false;
	/** @internal the pause state the current tick began with: its nodes, timers and frames go by it. */
	_tickPaused = false;
	/** Set by quit(): the run is over. */
	ended = null;
	_camera = null;
	/** tree.camera's camera was in tree.scene at the end of a tick since it was set */
	cameraIn = false;
	/** Timers, intervals and animation frames on game time. */
	scheduler = new Scheduler(this);
	/**
	* What was cleaned up. Of nodes that left: timers, listeners and signal connections. At scene changes: timers
	* (sceneTimers), the scene's listeners and connections, objects in tree.scene, body elements and HUD restores.
	*/
	cleanup = {
		timers: 0,
		listeners: 0,
		signals: 0,
		sceneObjects: 0,
		elements: 0,
		hudRestores: 0,
		sceneTimers: 0
	};
	/** @internal objects game code added to tree.scene itself that are still in it, and the node whose code added each (null: none). */
	_rawOwners = /* @__PURE__ */ new Map();
	/** When each of those was added, in the order of rawCount (see Mark). */
	rawAt = /* @__PURE__ */ new WeakMap();
	rawCount = 0;
	/** Where what the next autoload's constructor makes starts. */
	autoMark;
	/** Signal connections made while this tree ran, by the node whose code made them (null: none, or the scene's). */
	connections = /* @__PURE__ */ new Map();
	/** Nodes that left the tree since the last cleanup. */
	left = /* @__PURE__ */ new Set();
	/** The autoloads game.js names (children of the root; nodes added to the root later are not). */
	autoloads = /* @__PURE__ */ new Set();
	/** Classes checked for async hooks. */
	checked = /* @__PURE__ */ new Set();
	groups = /* @__PURE__ */ new Map();
	physicsNodes = /* @__PURE__ */ new Set();
	processNodes = /* @__PURE__ */ new Set();
	tickers = /* @__PURE__ */ new Set();
	renderHooks = /* @__PURE__ */ new Set();
	/** Light nodes in the tree (the engine lights a scene that has none). */
	lights = 0;
	freeQueue = /* @__PURE__ */ new Set();
	pendingScene = null;
	/** Nodes in the tree. */
	nodeCount = 0;
	/** Hooks for the page: a node entered or left (the inspector). */
	onChange = null;
	constructor(host, opts) {
		this.host = host;
		this.dt = 1 / opts.tickRate;
		this.gravity = opts.gravity;
		this.random = new Random(opts.seed);
		this.physics = new Physics(opts.gravity, this.dt);
		this.input = opts.input;
		this.root = new Node3D();
		this.root.name = "root";
		this.root.tree = this;
		installListeners();
		installDom();
		installConsole();
		const scene = this.scene;
		scene.add = (...objs) => {
			THREE.Scene.prototype.add.apply(scene, objs);
			if (inGame()) {
				const owner = currentOwner();
				for (const o of objs) {
					if (isPart(o) || o.parent !== scene) continue;
					this._rawOwners.set(o, owner);
					this.rawAt.set(o, this.rawCount++);
				}
			}
			return scene;
		};
		scene.remove = (...objs) => {
			for (const o of objs) this._rawOwners.delete(o);
			return THREE.Scene.prototype.remove.apply(scene, objs);
		};
		this._addInternal(this.root);
		this.autoMark = this.mark();
	}
	get ui() {
		return this.host.ui;
	}
	/** The canvas the game draws in (null without WebGL). */
	get canvas() {
		return this.host.renderer?.domElement ?? null;
	}
	/** The camera that renders: the current Camera3D's, or a THREE camera a script set. */
	get camera() {
		return this._camera;
	}
	set camera(c) {
		if (c !== null && !c.isCamera) throw new Error(`tree.camera must be a THREE camera (got ${c?.type ?? typeof c})`);
		this._camera = c;
		this.cameraIn = false;
	}
	/**
	* The first THREE camera in tree.scene (depth first, in children order), and whether the scene has a light that is
	* not one of a node's own: what draws when no camera is set, and whether the default lights are needed.
	*/
	findCamera() {
		let camera = null;
		let rawLight = false;
		const walk = (o) => {
			if (!camera && o.isCamera) camera = o;
			if (!rawLight && o.isLight && !isPart(o)) rawLight = true;
			if (camera && rawLight) return true;
			for (const c of o.children) if (walk(c)) return true;
			return false;
		};
		walk(this.scene);
		return {
			camera,
			rawLight
		};
	}
	/** @internal adds the engine's own objects to tree.scene. */
	_addInternal(...objs) {
		markPart(...objs);
		THREE.Scene.prototype.add.call(this.scene, ...objs);
	}
	/** Makes this tree the one Input, Math.random, timers and print() talk to. */
	activate() {
		setActiveInput(this.input);
		ctx.tree = this;
		activeTree = this;
	}
	/** Switches to another scene (a path from the game folder, or a scene) at the end of this tick. */
	changeScene(target) {
		const failed = typeof target === "string" ? this.host.sceneErrors.get(normalise$1(target)) : void 0;
		if (failed) throw new Error(`the scene "${normalise$1(target)}" did not load: ${failed.at ? failed.at + ": " : ""}${failed.message}`);
		const scene = typeof target === "string" ? this.host.scenes.get(normalise$1(target)) : target;
		if (!scene || !isScene(scene)) {
			const known = [...this.host.scenes.keys()].join(", ") || "none";
			throw new Error(`changeScene: no scene "${String(target)}" (scenes: ${known}; scene files are named <name>.scene.js and export default node(…))`);
		}
		this.pendingScene = {
			scene,
			path: typeof target === "string" ? normalise$1(target) : null
		};
		if (!this.current) this.applyScene();
	}
	/**
	* Starts over: the same scene from a fresh instance (keeps the tick count). A scene changed to as an object
	* (`changeScene(arena)` with an imported scene) reloads too. With no scene started yet it is an error.
	*/
	reloadCurrentScene() {
		if (!this.currentScene) throw new Error("reloadCurrentScene: there is no scene to reload (the first scene did not start)");
		this.changeScene(this.currentPath ?? this.currentScene);
	}
	applyScene() {
		const next = this.pendingScene;
		if (!next) return;
		this.pendingScene = null;
		const ui = this.host.ui;
		const from = this.mark();
		ui.hold();
		let made;
		try {
			made = next.scene.instantiate();
		} catch (e) {
			ui.held();
			if (!this.current) this._error(e, null, `making the scene ${next.path ?? ""}`);
			else {
				const { message, at } = locate(e);
				const what = next.path ? JSON.stringify(next.path) : "a scene object";
				this._error(/* @__PURE__ */ new Error(`changeScene(${what}) failed, so the current scene stays: ${message}`), null, void 0, { at });
			}
			return;
		}
		const held = ui.held();
		if (this.current) this.endScene(this.current, made, from, this.mark(), held);
		this.current = made;
		this.currentPath = next.path;
		this.currentScene = next.scene;
		this.trace.add({
			tick: this.tick,
			t: this.time,
			kind: "scene",
			text: next.path ?? made.name
		});
		this.root.addChild(made);
	}
	/**
	* The scene change (changeScene, reloadCurrentScene). What the old scene started goes with it: as its nodes leave,
	* everything its nodes owned, then one-shot timers, the scene's listeners and connections, the objects its code added
	* to tree.scene and the elements it added to the page's body, its exitTree's included. The HUD goes back to ui.html.
	* What autoloads started, added or changed stays. `next` is made already and comes in after: what its constructors
	* started and added (from mark `from` to mark `to`) and wrote in the HUD (`held`) stays too.
	*/
	endScene(old, next, from, to, held) {
		const ctor = (n, k) => n >= from[k] && n < to[k];
		this.root.removeChild(old);
		this.cleanup.sceneTimers += this.scheduler.cancelScene(from.timers, to.timers);
		this.cleanup.listeners += dropListeners(this, (r) => r.scope === "scene" && !ctor(r.n, "listeners"));
		for (const c of [...this.connections.get(null) ?? []]) {
			if (!c.owner && (c.emitter.tree === this && !isInside(c.emitter, old) || isInside(c.emitter, next))) continue;
			c.emitter._disconnect(c);
			this.cleanup.signals++;
		}
		this.cleanupLeft();
		for (const [o, owner] of [...this._rawOwners]) {
			if (owner?._autoload || ctor(this.rawAt.get(o), "raw")) continue;
			this.scene.remove(o);
			this.cleanup.sceneObjects++;
		}
		this.cleanup.elements += dropElements(this, (r) => !r.owner?._autoload && !ctor(r.n, "elements"));
		this.host.ui.restore(held);
		this.cleanup.hudRestores++;
	}
	/**
	* Runs one tick: input, physicsProcess, the physics step and its signals, process, built-in updates, timers,
	* animation frames, frees, the scene change. Engine.tick() is its only caller: it delivers loads first. The promise
	* resolves once the code after the awaits of the tick's timer and frame callbacks has run as theirs (null: none had
	* an owner).
	*/
	step() {
		if (this.ended) return null;
		this.activate();
		return asGame(null, () => this.runTick());
	}
	runTick() {
		const t0 = natives.now();
		this.input.update(this.tick);
		const dt = this.dt;
		const paused = this._tickPaused = this.paused;
		for (const n of this.physicsNodes) {
			if (n.tree !== this || paused && !runsWhilePaused(n)) continue;
			const prev = enterOwner(n);
			try {
				this._settle(n.physicsProcess(dt), n, "physicsProcess");
			} catch (e) {
				this._error(e, n, "physicsProcess");
			} finally {
				leaveOwner(n, prev);
			}
		}
		const t1 = natives.now();
		if (!paused) try {
			this.physics.step(this.root);
		} catch (e) {
			this._error(e, null, "the physics step");
		}
		const t2 = natives.now();
		for (const n of this.processNodes) {
			if (n.tree !== this || paused && !runsWhilePaused(n)) continue;
			const prev = enterOwner(n);
			try {
				this._settle(n.process(dt), n, "process");
			} catch (e) {
				this._error(e, n, "process");
			} finally {
				leaveOwner(n, prev);
			}
		}
		for (const n of this.tickers) {
			if (n.tree !== this || paused && !runsWhilePaused(n)) continue;
			const prev = enterOwner(n);
			try {
				n._tick(dt);
			} catch (e) {
				this._error(e, n, "its update");
			} finally {
				leaveOwner(n, prev);
			}
		}
		this.scheduler.fire(this);
		this.scheduler.frame(this);
		const chains = this.scheduler.endChains();
		for (const n of this.freeQueue) if (n.parent instanceof Node3D) n.parent.removeChild(n);
		else n.parent?.remove(n);
		this.freeQueue.clear();
		this.applyScene();
		this.cleanupLeft();
		this.dropRemovedCamera();
		this.tick++;
		if (!paused) this.activeTick++;
		this.time = this.tick * dt;
		const t3 = natives.now();
		this.trace.tickDone(t3 - t0, t1 - t0 + (t3 - t2), this.physics.lastMs, this.tick);
		return chains;
	}
	/**
	* Stops what nodes that left the tree and are still out of it started: their intervals, frames and this.after, their
	* listeners and their signal connections. A node moved within a tick is back in and keeps them (and its ready() does
	* not run again). Under an autoload they last as long as the tree. The connections to a node's own signals stay on
	* the node, but the tree stops holding them (so a freed node can be collected); they are held again if it comes back
	* (see track).
	*/
	cleanupLeft() {
		if (!this.left.size) return;
		const gone = /* @__PURE__ */ new Set();
		for (const n of this.left) if (n.tree !== this) gone.add(n);
		this.left.clear();
		if (!gone.size) return;
		for (const n of gone) {
			n._readied = false;
			this.cleanup.timers += this.scheduler.cancelOwner(n);
			for (const c of [...this.connections.get(n) ?? []]) {
				if (c.scope !== "node") continue;
				c.emitter._disconnect(c);
				this.cleanup.signals++;
			}
			for (const map of n._signals?.values() ?? []) for (const c of map.values()) this._disconnected(c);
		}
		this.cleanup.listeners += dropListeners(this, (r) => r.scope === "node" && gone.has(r.owner));
	}
	/**
	* A raw camera a script took out of tree.scene stops being tree.camera at the end of the tick, as a node's camera
	* does when its node leaves; one moved within the tick stays, and so does one a script never added to the scene.
	*/
	dropRemovedCamera() {
		if (!this._camera) return;
		if (isInside(this._camera, this.scene)) this.cameraIn = true;
		else if (this.cameraIn) this.camera = null;
	}
	/**
	* A node enters: the tree holds the connections to its signals again. One whose owner left the tree while the node
	* was out, and was cleaned up, goes now.
	*/
	track(o) {
		for (const map of o._signals.values()) for (const c of [...map.values()]) {
			if (c.tree !== this) continue;
			if (c.scope === "node" && c.owner.tree !== this && !this.left.has(c.owner)) {
				o._disconnect(c);
				this.cleanup.signals++;
			} else this._connected(c);
		}
	}
	/** @internal a signal connection was made while this tree ran */
	_connected(c) {
		const key = keyOf(c);
		let set = this.connections.get(key);
		if (!set) this.connections.set(key, set = /* @__PURE__ */ new Set());
		set.add(c);
	}
	/** @internal */
	_disconnected(c) {
		const key = keyOf(c);
		const set = this.connections.get(key);
		if (!set?.delete(c)) return;
		if (!set.size) this.connections.delete(key);
	}
	/** The first node with this name (depth first from the root). */
	find(name) {
		let found = null;
		const walk = (o) => {
			for (const c of o.children) {
				if (found) return;
				if (c instanceof Node3D) {
					if (c.name === name) {
						found = c;
						return;
					}
					walk(c);
				}
			}
		};
		walk(this.root);
		return found;
	}
	getNodesInGroup(group) {
		return [...this.groups.get(group) ?? []];
	}
	/** The first node of a group, or null. */
	getFirstNodeInGroup(group) {
		for (const n of this.groups.get(group) ?? []) return n;
		return null;
	}
	/**
	* Calls fn after this many seconds of game time. Returns a function that cancels it. It belongs to the scene: a scene
	* change cancels it (under an autoload it lasts as long as the tree).
	*/
	after(seconds, fn) {
		const id = this.scheduler.add("after", fn, seconds);
		return () => {
			this.scheduler.cancel(id);
		};
	}
	/**
	* Plays a sound from game.js's sounds. `at` places it in the world: [x, y, z], { x, y, z } or a Vector3 (null or
	* none: not placed). Headless runs only trace it. A name game.js does not have plays nothing and is not traced as a
	* sound: it warns, once per name.
	*/
	playSound(name, opts = {}) {
		const at = opts.at == null ? void 0 : vec3(opts.at, "playSound's at");
		if (!this._soundKnown(name)) return;
		this.trace.add({
			tick: this.tick,
			t: this.time,
			kind: "sound",
			name
		});
		this.host.audio.play(name, {
			...opts,
			at
		});
	}
	unknownSounds = /* @__PURE__ */ new Set();
	/**
	* @internal true when game.js has the sound `name`. Else it warns once per name, at the line that asked for it (or
	* at the node() call of `n`, an AudioStreamPlayer3D, when no game code is on the stack).
	*/
	_soundKnown(name, n) {
		const sounds = this.host.audio.sounds;
		if (Object.hasOwn(sounds, name)) return true;
		if (!this.unknownSounds.has(name)) {
			this.unknownSounds.add(name);
			const at = callSite() ?? n?._at;
			const list = Object.keys(sounds).join(", ") || "none";
			this._warn(`no sound ${JSON.stringify(name)} in game.js sounds (sounds: ${list})${at ? ` at ${at}` : ""}`, n, {
				rule: "unknown-sound",
				at,
				about: name
			});
		}
		return false;
	}
	/** Ends the run with a result (`quit('won')`). A headless run stops here; the dev page shows it. */
	quit(result = null) {
		if (this.ended) return;
		this.ended = {
			result,
			tick: this.tick,
			time: this.time
		};
		this.trace.add({
			tick: this.tick,
			t: this.time,
			kind: "quit",
			text: JSON.stringify(result)
		});
	}
	/** Prints to the console and the trace. */
	print(...args) {
		const text = printText(args);
		this.trace.add({
			tick: this.tick,
			t: this.time,
			kind: "print",
			text
		});
		if (this.trace.echo) console.log(text);
	}
	/** @internal a subtree enters: top-down enter, then bottom-up setup and ready (children are ready first). */
	_enter(obj) {
		asGame(null, () => this.enterHooks(obj));
		this.onChange?.();
	}
	enterHooks(obj) {
		const entered = /* @__PURE__ */ new Set();
		const down = (o) => {
			if (o instanceof Node3D && o.tree !== this) {
				o.tree = this;
				o._freeing = false;
				o._leftAt = null;
				o._autoload = this.underAutoload(o);
				this.nodeCount++;
				try {
					takeNodeFields(o, o._at);
				} catch (e) {
					this._error(e, o, "entering the tree");
				}
				for (const g of o.groups) this._group(o, g, true);
				if (o.physicsProcess !== Node3D.prototype.physicsProcess) this.physicsNodes.add(o);
				if (o.process !== Node3D.prototype.process) this.processNodes.add(o);
				if (o._tick) this.tickers.add(o);
				if (o._preRender) this.renderHooks.add(o);
				if (o._signals) this.track(o);
				this.checkAsyncHooks(o);
				const prev = enterOwner(o);
				try {
					o._enterTree();
				} catch (e) {
					this._error(e, o, "entering the tree");
				} finally {
					leaveOwner(o, prev);
				}
				entered.add(o);
			}
			for (const c of [...o.children]) down(c);
		};
		down(obj);
		const up = (o) => {
			for (const c of [...o.children]) up(c);
			if (!(o instanceof Node3D) || !entered.has(o) || o.tree !== this) return;
			const prev = enterOwner(o);
			try {
				o._setup();
			} catch (e) {
				this._error(e, o, "setting up");
			}
			if (o._readied) {
				leaveOwner(o, prev);
				return;
			}
			o._readied = true;
			try {
				this._settle(o.ready(), o, "ready");
			} catch (e) {
				this._error(e, o, "ready");
			} finally {
				leaveOwner(o, prev);
			}
		};
		up(obj);
	}
	/**
	* @internal adds an autoload game.js names: it and the nodes below it keep their timers until the tree ends. What its
	* constructor (and its fields) started, listened to and added had no owner yet: it becomes the autoload's.
	*/
	_addAutoload(n) {
		const m = this.autoMark;
		this.scheduler.adopt(m.timers, n);
		adoptListeners(this, m.listeners, n);
		adoptElements(this, m.elements, n);
		for (const [o, owner] of this._rawOwners) if (owner === null && this.rawAt.get(o) >= m.raw) this._rawOwners.set(o, n);
		this.host.ui.keep();
		runsAsItself(n);
		this.autoloads.add(n);
		this.root.addChild(n);
		this.autoMark = this.mark();
	}
	/** Where what is made from now on starts. */
	mark() {
		return {
			timers: this.scheduler.mark(),
			listeners: listenerMark(),
			elements: elementMark(),
			raw: this.rawCount
		};
	}
	/** An autoload is a child of the root that Engine.start added as one; nodes below one are under it too. */
	underAutoload(o) {
		let p = o.parent;
		while (p && !(p instanceof Node3D)) p = p.parent;
		if (p === this.root) return this.autoloads.has(o);
		return !!p?._autoload;
	}
	/** Warns once per class whose process, physicsProcess or exitTree is async. */
	checkAsyncHooks(o) {
		const cls = o.constructor;
		if (this.checked.has(cls)) return;
		this.checked.add(cls);
		for (const m of [
			"process",
			"physicsProcess",
			"exitTree"
		]) if (o[m] instanceof AsyncFunction) this._warn(`${cls.name}.${m} is async: ticks do not wait for it, so code after its first await runs between ticks. Keep it synchronous; start loads in ready()`, o, { rule: "async-hook" });
	}
	/** @internal a subtree leaves: children first. */
	_exit(obj) {
		asGame(null, () => this.exitHooks(obj));
		if (this._camera && isInside(this._camera, obj)) this._camera = null;
		this.onChange?.();
	}
	exitHooks(obj) {
		const up = (o) => {
			for (const c of [...o.children]) up(c);
			if (!(o instanceof Node3D) || o.tree !== this) return;
			const prev = enterOwner(o);
			try {
				this._settle(o.exitTree(), o, "exitTree");
			} catch (e) {
				this._error(e, o, "exitTree");
			}
			try {
				o._exitTree();
			} catch (e) {
				this._error(e, o, "leaving the tree");
			} finally {
				leaveOwner(o, prev);
			}
			for (const g of o.groups) this.groups.get(g)?.delete(o);
			this.physicsNodes.delete(o);
			this.processNodes.delete(o);
			this.tickers.delete(o);
			this.renderHooks.delete(o);
			this.freeQueue.delete(o);
			o.tree = null;
			o._leftAt = this.time;
			this.left.add(o);
			this.nodeCount--;
		};
		up(obj);
	}
	/** Before a frame renders: shaders get the time and update, lights follow the camera, instanced meshes upload their instances. */
	prepareRender() {
		this.host.shaders.prepare(this);
		for (const n of this.renderHooks) try {
			n._preRender();
		} catch (e) {
			this._error(e, n, "preparing a frame");
		}
	}
	/** @internal */
	_queueFree(n) {
		this.freeQueue.add(n);
	}
	/** @internal */
	_group(n, group, add) {
		let set = this.groups.get(group);
		if (add) {
			if (!set) this.groups.set(group, set = /* @__PURE__ */ new Set());
			set.add(n);
		} else set?.delete(n);
	}
	/** @internal starts per-tick updates for a built-in (an animation that starts playing) */
	_ticks(n, on) {
		if (on && n.tree === this) this.tickers.add(n);
		else this.tickers.delete(n);
	}
	/** @internal */
	_signal(n, name, _args) {
		if (QUIET.has(name)) return;
		this.trace.add({
			tick: this.tick,
			t: this.time,
			kind: "signal",
			node: n.name || n.type,
			name
		});
	}
	/** @internal `during` names what ran ("process", "a setTimeout set at …"); extra.at replaces the error's own site. */
	/**
	* @internal what a hook, timer, listener or signal handler of the game returned: an async one returns a promise.
	* Ticks do not wait for it, but an error after its first await is the game's error, as one before it is.
	*/
	_settle(r, n, during) {
		if (r instanceof Promise) r.catch((e) => this._error(e, n, `${during} (after an await)`));
	}
	_error(e, n, during, extra = {}) {
		this.trace.error(e, this.tick, this.time, n ? pathOf(n, this.root) : void 0, during, extra);
	}
	/**
	* @internal a warning, once per rule and site (or per text when it has no rule or no site). `about` is what a warning
	* about names names (misspelt actions or a sound): such warnings are kept once per rule, site and names.
	*/
	_warn(text, n, extra = {}) {
		const { about, ...rest } = extra;
		if (this.trace.warn({
			tick: this.tick,
			t: this.time,
			kind: "warn",
			node: n ? n.name || n.type : void 0,
			text,
			...rest
		}, about) && this.trace.echo) console.warn(text);
	}
	/** The tree ends: everything it started goes, autoloads' too. */
	dispose() {
		if (this.current) this.root.removeChild(this.current);
		for (const c of [...this.root.children]) this.root.removeChild(c);
		for (const n of this.left) n._readied = false;
		this.left.clear();
		this.scheduler.cancelAll();
		dropListeners(this, () => true);
		dropElements(this, () => true);
		for (const set of [...this.connections.values()]) for (const c of [...set]) c.emitter._disconnect(c);
		for (const o of [...this._rawOwners.keys()]) this.scene.remove(o);
		this.physics.dispose();
		if (ctx.tree === this) ctx.tree = null;
		if (activeTree === this) activeTree = null;
	}
};
var AsyncFunction = (async () => {}).constructor;
/** Where the tree keeps a connection: under the node whose code made it, or under null for the scene's. */
function keyOf(c) {
	return c.scope === "scene" ? null : c.owner;
}
/**
* The methods an autoload's classes add to Node3D's run as its code wherever they are called from: what
* `GameState.addScore(10)` called from a level writes in the HUD, starts or adds is the autoload's and lasts as long as
* the tree. Node3D's methods (on, emit, addChild…) stay the caller's, and its hooks (ready, process…) run as the
* autoload's already.
*/
function runsAsItself(n) {
	for (let p = Object.getPrototypeOf(n); p && p !== Node3D.prototype; p = Object.getPrototypeOf(p)) for (const k of Object.getOwnPropertyNames(p)) {
		if (k in Node3D.prototype || k.startsWith("_") || Object.hasOwn(n, k)) continue;
		const fn = Object.getOwnPropertyDescriptor(p, k).value;
		if (typeof fn !== "function") continue;
		Object.defineProperty(n, k, {
			configurable: true,
			writable: true,
			value(...args) {
				if (ctx.owner === n || !n._autoload) return fn.apply(this, args);
				const prev = enterOwner(n);
				try {
					return fn.apply(this, args);
				} finally {
					leaveOwner(n, prev);
				}
			}
		});
	}
}
/** o is `root` or below it. */
function isInside(o, root) {
	for (let p = o; p; p = p.parent) if (p === root) return true;
	return false;
}
var activeTree = null;
/** Prints to the console and the running game's trace (Godot's print). */
function print(...args) {
	if (activeTree) activeTree.print(...args);
	else console.log(...args);
}
/** The tree that is running (for code outside nodes). */
function getTree() {
	return activeTree;
}
function normalise$1(p) {
	return p.replace(/^\.?\//, "").replace(/^res:\/\//, "");
}
function printText(args) {
	return args.map((a) => typeof a === "string" ? a : safeJson(a)).join(" ");
}
var consoleInstalled = false;
/**
* console.log, info, debug and warn from the game's code are prints of the run when the trace does not echo (a
* headless run): `run` lists them under prints with their game time, as it lists print(). Live play shows the
* console, and a playtest's log takes the console's lines itself.
*/
function installConsole() {
	if (consoleInstalled) return;
	consoleInstalled = true;
	for (const level of [
		"log",
		"info",
		"debug",
		"warn"
	]) {
		const native = console[level];
		console[level] = function(...args) {
			const tree = ctx.tree;
			if (tree && inGame() && !tree.trace.echo) {
				const text = `${level === "warn" ? "warning: " : ""}${printText(args)}`;
				tree.trace.add({
					tick: tree.tick,
					t: tree.time,
					kind: "print",
					text,
					fromConsole: true
				});
			}
			return native.apply(console, args);
		};
	}
}
function safeJson(v) {
	if (v instanceof THREE.Vector3) return `(${round(v.x)}, ${round(v.y)}, ${round(v.z)})`;
	if (v instanceof THREE.Vector2) return `(${round(v.x)}, ${round(v.y)})`;
	if (v instanceof Node3D) return v.name || v.type;
	try {
		return JSON.stringify(v, (_k, x) => typeof x === "number" ? round(x) : x);
	} catch {
		return String(v);
	}
}
function round(n) {
	return Math.round(n * 1e3) / 1e3;
}
// src/engine/literals.ts
var MESH_SHAPES = [
	"box",
	"sphere",
	"plane",
	"cylinder",
	"capsule",
	"cone",
	"torus"
];
/** The keys each shape takes, besides `shape`. */
var SHAPE_KEYS = {
	box: ["size", "segments"],
	sphere: ["radius", "segments"],
	plane: ["size", "segments"],
	cylinder: [
		"radius",
		"height",
		"segments"
	],
	capsule: [
		"radius",
		"height",
		"segments"
	],
	cone: [
		"radius",
		"height",
		"segments"
	],
	torus: [
		"radius",
		"tube",
		"segments"
	]
};
var MATERIAL_KEYS = [
	"color",
	"roughness",
	"metalness",
	"emissive",
	"emissiveIntensity",
	"opacity",
	"transparent",
	"flatShading",
	"map",
	"repeat",
	"offset"
];
/** The colour MeshInstance3D draws with when it has no material. */
var DEFAULT_COLOR = "#b8bcc4";
var DEFAULT_ROUGHNESS = .7;
/** A plain object written as data (not a three.js object or a class instance). */
function isLiteral(v) {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const proto = Object.getPrototypeOf(v);
	return proto === Object.prototype || proto === null;
}
var shown$3 = (v) => typeof v === "string" ? JSON.stringify(v) : Array.isArray(v) ? JSON.stringify(v) : String(v);
var geometries = /* @__PURE__ */ new Map();
/**
* Forgets the geometries and materials built so far, and the tiled textures (repeat, offset): the engine calls it on
* every start, so each run builds its own and changes a script made to a shared one stay in that run. The loaded
* images are kept, and a tiled texture made again shares its image.
*/
function resetLiterals() {
	geometries.clear();
	materials.clear();
	for (const e of textures.values()) e.placed.clear();
}
/** The geometry for a mesh literal (shared by equal literals). `what` names the prop in errors. */
function meshFromLiteral(lit, what) {
	const shape = lit.shape;
	if (shape === void 0) throw new Error(`${what} needs a shape: { shape: '${MESH_SHAPES.join("' | '")}', … }`);
	if (typeof shape !== "string" || !MESH_SHAPES.includes(shape)) throw new Error(`${what}: unknown shape ${shown$3(shape)} (${MESH_SHAPES.join(", ")})`);
	const kind = shape;
	const keys = SHAPE_KEYS[kind];
	for (const k of Object.keys(lit)) if (k !== "shape" && !keys.includes(k)) throw new Error(`${what}: a ${kind} has no "${k}" (it takes ${keys.join(", ")})`);
	const num = (k, def) => {
		const v = lit[k];
		if (v === void 0) return def;
		if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`${what}.${k} must be a number above 0 (metres), got ${shown$3(v)}`);
		return v;
	};
	const round = kind !== "box" && kind !== "plane";
	const segDefault = kind === "torus" ? 48 : round ? 32 : 1;
	const seg = lit.segments === void 0 ? segDefault : lit.segments;
	const segMin = round ? 3 : 1;
	if (!Number.isInteger(seg) || seg < segMin || seg > 512) throw new Error(`${what}.segments must be a whole number from ${segMin} to 512, got ${shown$3(lit.segments)}`);
	let size = [];
	if (kind === "box" || kind === "plane") {
		const n = kind === "box" ? 3 : 2;
		const v = lit.size ?? (kind === "box" ? [
			1,
			1,
			1
		] : [2, 2]);
		if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x > 0)) throw new Error(`${what}.size must be ${kind === "box" ? "[x, y, z]" : "[width, depth]"} in metres, each above 0, got ${shown$3(v)}`);
		size = v;
	}
	const radius = num("radius", kind === "torus" ? .75 : .5);
	const height = num("height", kind === "cone" ? 1 : 2);
	const tube = num("tube", .25);
	if (kind === "capsule" && height < 2 * radius) throw new Error(`${what}: a capsule's height is its whole length, caps included: ${height} is less than twice the radius ${radius}`);
	if (kind === "torus" && tube > radius) throw new Error(`${what}: the torus's tube ${tube} is thicker than its radius ${radius}`);
	const key = JSON.stringify([
		kind,
		size,
		radius,
		height,
		tube,
		seg
	]);
	let g = geometries.get(key);
	if (g) return g;
	switch (kind) {
		case "box":
			g = new THREE.BoxGeometry(size[0], size[1], size[2], seg, seg, seg);
			break;
		case "plane":
			g = new THREE.PlaneGeometry(size[0], size[1], seg, seg).rotateX(-Math.PI / 2);
			break;
		case "sphere":
			g = new THREE.SphereGeometry(radius, seg, Math.max(2, Math.round(seg / 2)));
			break;
		case "cylinder":
			g = new THREE.CylinderGeometry(radius, radius, height, seg);
			break;
		case "cone":
			g = new THREE.ConeGeometry(radius, height, seg);
			break;
		case "capsule":
			g = new THREE.CapsuleGeometry(radius, height - 2 * radius, Math.max(2, Math.round(seg / 4)), seg);
			break;
		case "torus": g = new THREE.TorusGeometry(radius, tube, Math.max(3, Math.round(seg / 3)), seg).rotateX(Math.PI / 2);
	}
	g.name = kind;
	geometries.set(key, g);
	return g;
}
var materials = /* @__PURE__ */ new Map();
var _c = new THREE.Color();
/** The image files a map may name. */
var IMAGE = /\.(png|jpe?g|webp|gif|avif)$/i;
/** '#rrggbb' for a colour a scene may write ('#abc', '#aabbcc', a CSS name, 'rgb(…)', 'hsl(…)', 0xaabbcc), or null. */
function colorHex(v) {
	if (typeof v === "number") return Number.isInteger(v) && v >= 0 && v <= 0xffffff ? `#${v.toString(16).padStart(6, "0")}` : null;
	if (typeof v !== "string") return null;
	const s = v.trim().toLowerCase();
	if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) && !(s in THREE.Color.NAMES) && !/^(rgb|hsl)a?\([^)]*\)$/.test(s)) return null;
	_c.r = -1;
	_c.setStyle(s);
	return _c.r === -1 ? null : `#${_c.getHexString()}`;
}
/** The material for a material literal (shared by equal literals). `what` names the prop in errors. */
function materialFromLiteral(lit, what) {
	for (const k of Object.keys(lit)) if (!MATERIAL_KEYS.includes(k)) throw new Error(`${what} has no "${k}" (it takes ${MATERIAL_KEYS.join(", ")})`);
	const color = (k, def) => {
		if (lit[k] === void 0) return def;
		const hex = colorHex(lit[k]);
		if (!hex) throw new Error(`${what}.${k} must be a colour like '#c0a060' or 'tomato', got ${shown$3(lit[k])}`);
		return hex;
	};
	const unit = (k, def, max = 1) => {
		const v = lit[k];
		if (v === void 0) return def;
		if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max) throw new Error(`${what}.${k} must be a number from 0 to ${max}, got ${shown$3(v)}`);
		return v;
	};
	const flag = (k, def) => {
		const v = lit[k];
		if (v === void 0) return def;
		if (typeof v !== "boolean") throw new Error(`${what}.${k} must be true or false, got ${shown$3(v)}`);
		return v;
	};
	let map = null;
	if (lit.map !== void 0 && lit.map !== null) {
		const v = lit.map;
		if (typeof v !== "string" || !IMAGE.test(v) || v.startsWith("/") || v.includes("://") || v.split("/").includes("..")) throw new Error(`${what}.map must be an image file in the game folder, like 'textures/bricks.png', got ${shown$3(v)}`);
		map = normalise$1(v);
	}
	const pair = (k, meaning) => {
		const v = lit[k];
		if (v === void 0) return null;
		if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error(`${what}.${k} must be [u, v], two numbers (${meaning}), got ${shown$3(v)}`);
		if (!map) throw new Error(`${what}.${k} places the map's image, and there is no map: add one, like map: 'textures/grass.png'`);
		return [v[0], v[1]];
	};
	const repeat = pair("repeat", "how many times the map fits across and along");
	const offset = pair("offset", "how far the map moves across and along, in map widths");
	const opacity = unit("opacity", 1);
	const spec = {
		color: color("color", map ? "#ffffff" : DEFAULT_COLOR),
		roughness: unit("roughness", DEFAULT_ROUGHNESS),
		metalness: unit("metalness", 0),
		emissive: color("emissive", "#000000"),
		emissiveIntensity: unit("emissiveIntensity", 1, 100),
		opacity,
		transparent: flag("transparent", opacity < 1),
		flatShading: flag("flatShading", false),
		map,
		repeat,
		offset
	};
	const key = JSON.stringify(spec);
	let m = materials.get(key);
	if (m) return m;
	m = new THREE.MeshStandardMaterial({
		color: spec.color,
		roughness: spec.roughness,
		metalness: spec.metalness,
		emissive: spec.emissive,
		emissiveIntensity: spec.emissiveIntensity,
		opacity: spec.opacity,
		transparent: spec.transparent,
		flatShading: spec.flatShading,
		map: map ? repeat || offset ? placedTexture(map, repeat ?? [1, 1], offset ?? [0, 0], `${what}.map`) : textureAt(map, `${what}.map`) : null
	});
	materials.set(key, m);
	return m;
}
var textures = /* @__PURE__ */ new Map();
var textureSource = null;
/**
* A game image as a texture (sRGB), shared by path. It fills in when the image has loaded. Once the game is booting,
* a path that names no file of the game throws (`what` names the prop in that error).
*/
function textureAt(path, what = "texture") {
	const p = normalise$1(path);
	let e = textures.get(p);
	if (!e) {
		if (textureSource && !textureSource.files.includes(p)) {
			const images = textureSource.files.filter((f) => IMAGE.test(f));
			const list = images.length ? `images in the game: ${images.slice(0, 10).join(", ")}${images.length > 10 ? ", …" : ""}` : "the game has no images";
			throw new Error(`${what}: there is no file ${p} in the game folder (${list})`);
		}
		const texture = new THREE.Texture();
		texture.name = p;
		texture.colorSpace = THREE.SRGBColorSpace;
		e = {
			texture,
			started: false,
			done: null,
			placed: /* @__PURE__ */ new Map()
		};
		textures.set(p, e);
	}
	if (textureSource && !e.started) startLoad(p, e, textureSource);
	return e.texture;
}
/**
* The image at `path` tiled `repeat` times across and along and moved by `offset` (in map widths): a texture of its
* own that wraps (RepeatWrapping) and shares the image, so the map's other users keep theirs. Shared by path,
* repeat and offset.
*/
function placedTexture(path, repeat, offset, what) {
	const base = textureAt(path, what);
	const e = textures.get(normalise$1(path));
	const key = `${repeat}|${offset}`;
	let t = e.placed.get(key);
	if (!t) {
		t = new THREE.Texture();
		t.source = base.source;
		t.name = base.name;
		t.colorSpace = base.colorSpace;
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		t.repeat.fromArray(repeat);
		t.offset.fromArray(offset);
		if (base.image) t.needsUpdate = true;
		e.placed.set(key, t);
	}
	return t;
}
function startLoad(path, e, source) {
	e.started = true;
	if (!source.files.includes(path)) e.done = Promise.resolve(`material map ${path}: there is no such file in the game folder`);
	else e.done = asEngine(() => new THREE.ImageLoader().loadAsync(source.url(path))).then((img) => {
		e.texture.image = img;
		e.texture.needsUpdate = true;
		for (const t of e.placed.values()) t.needsUpdate = true;
		return null;
	}, () => `material map ${path} did not load (is it an image?)`);
	const tree = getTree();
	if (tree) e.done.then((problem) => problem && tree._error(new Error(problem), null, "loading a texture"));
}
/**
* Where textures load from. The engine sets it when it boots, before the scenes load, so a map that names no file
* throws where the scene or script wrote it; textures asked for before then start loading now.
*/
function setTextureSource(source) {
	textureSource = source;
	for (const [p, e] of textures) if (!e.started) startLoad(p, e, source);
}
/**
* Waits until every texture asked for so far has loaded or failed, those asked for meanwhile included, and returns
* what went wrong. Boot reports these as load errors; a headless frame waits on it so it never draws a texture that
* is still loading (ticks are synchronous there, so an image would otherwise never arrive between them).
*/
async function texturesLoaded() {
	for (;;) {
		const entries = [...textures.values()];
		const problems = await Promise.all(entries.map((e) => e.done));
		if (textures.size === entries.length) return problems.filter((p) => !!p);
	}
}
// src/engine/nodes.ts
/** `value` as a geometry: a three.js geometry, a mesh literal, or null. */
function toGeometry(value, where) {
	if (value === null || value === void 0) return null;
	if (value.isBufferGeometry) return value;
	if (isLiteral(value)) return meshFromLiteral(value, `${where}.mesh`);
	throw new Error(`${where}.mesh must be { shape: 'box', size: [1, 1, 1] } (or sphere, plane, cylinder, capsule, cone, torus) or a three.js geometry, got ${describe$1(value)}`);
}
/** `value` as a material: a three.js material, a material literal, a list of either (one per geometry group), or null. */
function toMaterial(value, where) {
	if (value === null || value === void 0) return null;
	const one = (v, what) => {
		if (v.isMaterial) return v;
		if (isLiteral(v)) return materialFromLiteral(v, what);
		throw new Error(`${what} must be { color: '#c0a060', roughness: 0.5, … } or a three.js material, got ${describe$1(v)}`);
	};
	if (Array.isArray(value)) return value.map((v, i) => one(v, `${where}.material[${i}]`));
	return one(value, `${where}.material`);
}
function describe$1(v) {
	if (v === null || v === void 0) return String(v);
	if (typeof v === "object") return v.constructor?.name ?? "an object";
	return typeof v === "string" ? JSON.stringify(v) : `${typeof v} ${String(v)}`;
}
/** The keys below are own, enumerable accessors (they list and inspect like the fields of other nodes). */
var MESH_KEYS = [
	"mesh",
	"material",
	"shadows",
	"shader",
	"params"
];
/**
* Draws a geometry with a material. Both can be written as data: `node(MeshInstance3D, { mesh: { shape: 'box', size:
* [4, 0.5, 2] }, material: { color: '#c0a060', roughness: 0.4 } })`, or be three.js objects. Equal literals share one
* geometry and one material: to change one node's colour alone, give it its own copy first
* (`this.material = this.material.clone()`). Assigning `mesh`, `material` or `shadows` at any time redraws it.
*
* `shader: 'shaders/water.shader.js'` draws it with a shader asset instead (built on `material` as its base, with
* `params` over the shader's defaults); assigning `shader` or `params` rebuilds it. `object.material` is the material
* drawn, shared by the nodes with the same shader, params and base.
*/
var MeshInstance3D = class extends Node3D {
	/** The three.js Mesh it draws with (made when the node enters the tree). */
	object = null;
	_mesh = null;
	_material = null;
	_shadows = true;
	_shader = null;
	_params = {};
	/** The default material of a node given none: its own, made when it is first drawn. */
	_default = null;
	constructor() {
		super();
		this.type = "MeshInstance3D";
		for (const k of MESH_KEYS) ownAccessor$1(this, k);
	}
	/** Checks literal meshes and materials when the scene is written, and loads the textures and the shader they name with the game. */
	static declare(props) {
		toGeometry(props.mesh, this.name);
		toMaterial(props.material, this.name);
		declareShader(shaderPath(props.shader, `${this.name}.shader`));
		shaderParams(props.params, `${this.name}.params`);
	}
	/** The geometry (a mesh literal becomes one). Takes `{ shape, size, radius, height, tube, segments }` or a three.js geometry. */
	get mesh() {
		return this._mesh;
	}
	set mesh(value) {
		const g = toGeometry(value, this.where());
		if (this.object) {
			if (!g) throw new Error(`${this.where()}.mesh cannot be null once it is in the tree (hide it with visible = false)`);
			this.object.geometry = g;
		}
		this._mesh = g;
	}
	/**
	* The material (a material literal becomes a shared MeshStandardMaterial). A node given none reads its own default
	* grey material once it is drawn (it entered the tree), the one it draws with, so `material.color.set('red')` changes
	* that node only. Before that, and with a shader and no material, it reads null.
	*/
	get material() {
		return this._material ?? (this._shader ? null : this._default);
	}
	set material(value) {
		const m = toMaterial(value, this.where());
		this._material = m;
		this.redraw();
	}
	/** A shader asset to draw with ('shaders/water.shader.js'), or null for the material as it is. */
	get shader() {
		return this._shader;
	}
	set shader(value) {
		this._shader = shaderPath(value, `${this.where()}.shader`);
		this.redraw();
	}
	/** The shader's params, over its defaults and its params.json. Assign a new object to change them. */
	get params() {
		return this._params;
	}
	set params(value) {
		this._params = shaderParams(value, `${this.where()}.params`);
		if (this._shader) this.redraw();
	}
	/** Draws with the material (or shader) now; a node out of the tree builds its shader when it enters again. */
	redraw() {
		if (this.object && (this.tree || !this._shader)) this.object.material = this.drawn();
	}
	/** The material to draw: the shader built on the material (on each of a list), or the material itself. */
	drawn() {
		const path = this._shader;
		if (!path) return this._material ?? this.ownDefault();
		const lib = this.tree.host.shaders;
		const shaded = (base) => lib.material(path, this._params, base, this);
		return Array.isArray(this._material) ? this._material.map(shaded) : shaded(this._material);
	}
	/** This node's own default grey material: each MeshInstance3D without a material has its own, so changing one's colour changes only that one. */
	ownDefault() {
		return this._default ??= new THREE.MeshStandardMaterial({
			color: DEFAULT_COLOR,
			roughness: DEFAULT_ROUGHNESS
		});
	}
	/** @internal for the dev page: a shader file changed */
	_usesShader(path) {
		return this._shader === path;
	}
	/** @internal builds the shader again */
	_applyShaders() {
		this.redraw();
	}
	/** Casts and receives shadows. */
	get shadows() {
		return this._shadows;
	}
	set shadows(value) {
		this._shadows = !!value;
		if (this.object) {
			this.object.castShadow = this._shadows;
			this.object.receiveShadow = this._shadows;
		}
	}
	where() {
		return `${this._at ? this._at + ": " : ""}${this.constructor.name}`;
	}
	/** @internal */
	_enterTree() {
		if (this.object) {
			if (this._shader) this.object.material = this.drawn();
			return;
		}
		for (const k of MESH_KEYS) {
			const d = Object.getOwnPropertyDescriptor(this, k);
			if (d && "value" in d) {
				const rec = this;
				delete rec[k];
				ownAccessor$1(this, k);
				rec[k] = d.value;
			}
		}
		if (!this._mesh) throw new Error(`${this.where()} needs mesh: { shape: 'box', size: [1, 1, 1] } (or sphere, plane, cylinder, capsule, cone, torus) or a three.js geometry`);
		this.object = new THREE.Mesh(this._mesh, this.drawn());
		this.object.name = "mesh";
		this.object.castShadow = this._shadows;
		this.object.receiveShadow = this._shadows;
		markPart(this.object);
		this.add(this.object);
	}
};
builtin(MeshInstance3D);
/** Defines key on n as an own, enumerable property that uses MeshInstance3D's getter and setter. */
function ownAccessor$1(n, key) {
	const d = Object.getOwnPropertyDescriptor(MeshInstance3D.prototype, key);
	Object.defineProperty(n, key, {
		get: d.get,
		set: d.set,
		enumerable: true,
		configurable: true
	});
}
var _m = new THREE.Matrix4();
var _q = new THREE.Quaternion();
var _eye = new THREE.Vector3();
var _at = new THREE.Vector3();
/** Turns a node so its -Z axis points at a world point: the way cameras and lights face (models face +Z). */
function aimMinusZ(n, x, y, z) {
	if (typeof x === "number") _at.set(x, y ?? 0, z ?? 0);
	else _at.copy(vec3(x, `${n.name || n.type}.lookAt`, _at));
	n.updateWorldMatrix(true, false);
	_eye.setFromMatrixPosition(n.matrixWorld);
	_m.lookAt(_eye, _at, n.up);
	n.quaternion.setFromRotationMatrix(_m);
	if (n.parent) {
		_m.extractRotation(n.parent.matrixWorld);
		_q.setFromRotationMatrix(_m);
		n.quaternion.premultiply(_q.invert());
	}
}
/** The camera the game renders through. The first one in the tree is current, or the one with `current: true`. */
var Camera3D = class Camera3D extends Node3D {
	/** Vertical field of view in degrees. */
	fov = 70;
	near = .05;
	far = 2e3;
	/** Out of the tree: whether it draws when it enters. */
	_current = false;
	camera;
	constructor() {
		super();
		this.type = "Camera3D";
		this.camera = new THREE.PerspectiveCamera(this.fov, 16 / 9, this.near, this.far);
		this.camera.name = "lens";
		markPart(this.camera);
		this.add(this.camera);
		currentField(this);
	}
	/**
	* Whether the game draws through this camera. In the tree it reads true for the one camera that draws and false for
	* every other. Set it to true and this camera draws (the one that drew reads false from then on). Set it to false on
	* the camera that draws and the next camera in the tree draws instead. Out of the tree it says whether the camera
	* draws when it enters.
	*/
	get current() {
		const tree = this.tree;
		if (!tree) return this._current;
		return (tree.camera ?? firstCamera(tree, null)) === this.camera;
	}
	set current(on) {
		const tree = this.tree;
		if (tree && on) {
			const prev = tree.camera?.parent;
			if (prev instanceof Camera3D && prev.camera === tree.camera && prev !== this) prev._current = false;
			tree.camera = this.camera;
		} else if (tree && this.current) tree.camera = firstCamera(tree, this.camera);
		this._current = !!on;
	}
	/** @internal */
	_enterTree() {
		const d = Object.getOwnPropertyDescriptor(this, "current");
		if (d && "value" in d) {
			delete this.current;
			currentField(this);
			this._current = !!d.value;
		}
		this.camera.fov = this.fov;
		this.camera.near = this.near;
		this.camera.far = this.far;
		this.camera.updateProjectionMatrix();
		if (this._current || !this.tree.camera) this.current = true;
	}
	/** Draws through this camera: the same as `current = true`. */
	makeCurrent() {
		this.current = true;
	}
	/** The same as reading `current`. */
	isCurrent() {
		return this.current;
	}
	/** Points the camera at a world point (its -Z axis, the way it looks). */
	lookAt(x, y, z) {
		aimMinusZ(this, x, y, z);
	}
	/** @internal */
	_preRender() {
		if (this.camera.fov !== this.fov || this.camera.near !== this.near || this.camera.far !== this.far) {
			this.camera.fov = this.fov;
			this.camera.near = this.near;
			this.camera.far = this.far;
			this.camera.updateProjectionMatrix();
		}
	}
};
builtin(Camera3D);
/** Defines `current` on a camera as an own, enumerable property (it lists and inspects like a field) with Camera3D's accessor. */
function currentField(n) {
	const d = Object.getOwnPropertyDescriptor(Camera3D.prototype, "current");
	Object.defineProperty(n, "current", {
		get: d.get,
		set: d.set,
		enumerable: true,
		configurable: true
	});
}
/**
* The first camera the game has in tree.scene other than `skip`, depth first in children order: a Camera3D's lens or
* a THREE camera a script added. What draws when tree.camera is null. The walk is engine.ts's walkGame: it goes into
* no object the engine made for a node (a Camera3D's lens is the one it visits) and into no CubeCamera.
*/
function firstCamera(tree, skip) {
	const walk = (o) => {
		if (isPart(o) && o !== tree.root) return o.parent instanceof Camera3D && o.parent.camera === o && o !== skip ? o.parent.camera : null;
		if (o.isCamera && o !== skip) return o;
		if (o.type === "CubeCamera") return null;
		for (const c of o.children) {
			const found = walk(c);
			if (found) return found;
		}
		return null;
	};
	return walk(tree.scene);
}
var AIM_KEYS = ["target", "direction"];
var _pos$1 = new THREE.Vector3();
var _dir = new THREE.Vector3();
/** Scratch for shadowAutoRange's per-frame bounds measure (see shadowBounds). */
var _bounds = new THREE.Box3();
var _sphere = new THREE.Sphere();
/**
* `v` as an aim, checked: [x, y, z], { x, y, z } or a THREE.Vector3 of finite numbers, or null. { x, y, z } becomes the
* Vector3 vec3 makes of it; an array or a Vector3 is kept as it is given (a light aimed at a node's position follows
* it). A NaN (a direction divided by a zero length) would put the light at NaN, and it would go dark with no error.
*/
function checkAim(given, what) {
	if (given === null) return null;
	const v = given && typeof given === "object" && !Array.isArray(given) ? asVec3(given, new THREE.Vector3()) ?? given : given;
	const vector = v?.isVector3 === true;
	const xyz = vector ? v.toArray() : v;
	if (Array.isArray(xyz) && xyz.length === 3 && xyz.every((x) => Number.isFinite(x))) return v;
	const items = Array.isArray(xyz) ? `[${xyz.map((x) => typeof x === "number" ? String(x) : describe$1(x)).join(", ")}]` : null;
	const got = items === null ? describe$1(v) : vector ? `Vector3 ${items}` : items;
	throw new Error(`${what} must be [x, y, z], { x, y, z } or a THREE.Vector3 of finite numbers, or null, got ${got}`);
}
/**
* Defines a light's `target` or `direction` as an own, enumerable field (it lists and inspects like the fields of
* other nodes) that checks what it is set to: a bad value fails where it is written, at the node() call or the line
* of the script that sets it, in every mode.
*/
function aimField(n, key) {
	const own = key === "target" ? "_target" : "_direction";
	Object.defineProperty(n, key, {
		get: () => n[own],
		set: (v) => {
			n[own] = checkAim(v, `${n._at ? n._at + ": " : ""}${n.constructor.name}.${key}`);
		},
		enumerable: true,
		configurable: true
	});
}
/** A script class that declares `target = …` (or direction) as a field replaced the checked field with a plain value: put the check back. */
function keepAimChecked(n) {
	for (const key of AIM_KEYS) {
		const d = Object.getOwnPropertyDescriptor(n, key);
		if (d && "value" in d) {
			delete n[key];
			aimField(n, key);
			n[key] = d.value;
		}
	}
}
/**
* The way a light shines, in world space (a unit vector): from the node toward `target`, or along `direction`, else
* along the node's −Z. A target at the node's own position gives no direction, so the −Z aim holds there too. It
* reads the node and never writes its rotation.
*/
function shineDirection(n, out) {
	const aim = (v) => v.isVector3 ? out.copy(v) : out.fromArray(v);
	n.updateWorldMatrix(true, false);
	if (n.target !== null) aim(n.target).sub(_pos$1.setFromMatrixPosition(n.matrixWorld));
	else if (n.direction !== null) aim(n.direction);
	else out.set(0, 0, 0);
	if (out.lengthSq() === 0) return out.set(0, 0, -1).transformDirection(n.matrixWorld);
	return out.normalize();
}
/** The camera each tree's game draws from (tree.camera, else the first THREE camera in its scene; null for none). */
var gameCameras = /* @__PURE__ */ new WeakMap();
/** @internal for the engine: the game camera of the frame it is about to prepare, found once for every light. */
function _setGameCamera(tree, cam) {
	gameCameras.set(tree, cam);
}
/** The point a camera looks at, for lights whose shadows follow it: 12 m in front of it. */
function cameraFocus(cam, out) {
	if (!cam) return out.set(0, 0, 0);
	cam.updateWorldMatrix(true, false);
	const p = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
	const dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
	return out.copy(p).addScaledVector(dir, 12);
}
/**
* The bounds of what actually lands in a shadow map: the visible meshes that cast or receive shadows. Hidden props
* (pooled bullets parked below the map, inactive arena levels) and scenery that casts nothing (cloud drifts) are left
* out — invisible subtrees are skipped whole — so the box fits the play space instead of every object in the scene.
* Measuring everything would let one stray parked mesh or a distant cloud ring inflate the frustum and cost the
* arena its shadow resolution. World space; `out` is filled and returned.
*/
function shadowBounds(scene, out) {
	out.makeEmpty();
	const b = new THREE.Box3();
	scene.updateWorldMatrix(true, true);
	const visit = (o) => {
		if (!o.visible) return;
		const mesh = o;
		if (mesh.isMesh && mesh.geometry && (mesh.castShadow || mesh.receiveShadow)) {
			if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
			if (mesh.geometry.boundingBox) {
				b.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
				out.union(b);
			}
		}
		for (const c of o.children) visit(c);
	};
	visit(scene);
	return out;
}
/**
* Sunlight from the node's −Z (rotate the node to aim it), or toward `target` (a world point, seen from the node's
* position), or along `direction` (a world direction). It casts shadows unless `shadows: false`; they cover
* `shadowRange` metres around what the camera looks at, and follow it — or, with `shadowAutoRange`, cover the
* whole scene. Each shadow-casting light draws the scene again into its shadow map, so a fill light usually wants
* `shadows: false`.
*/
var DirectionalLight3D = class extends Node3D {
	color = "#ffffff";
	energy = 2.5;
	shadows = true;
	shadowRange = 20;
	/**
	* Size and centre the shadow box on the scene's own bounds instead of a fixed `shadowRange` around the camera's
	* focus. The camera-focus box (the default) drifts off a big arena as the camera orbits, so its far half loses
	* shadows; this fits the box to what is actually in the scene, so the whole of it stays shadowed from any angle.
	* One flag instead of a hand-guessed range. Recomputed when nodes enter or leave, not every frame.
	*/
	shadowAutoRange = false;
	/** @internal */
	_target = null;
	/** @internal */
	_direction = null;
	light = new THREE.DirectionalLight();
	/** Points the light at a world point (its -Z axis, the way it shines). */
	lookAt(x, y, z) {
		aimMinusZ(this, x, y, z);
	}
	constructor() {
		super();
		this.type = "DirectionalLight3D";
		this.rotation.set(-.9, .5, 0);
		for (const k of AIM_KEYS) aimField(this, k);
	}
	/** @internal */
	_enterTree() {
		this.tree.lights++;
		keepAimChecked(this);
		const l = this.light;
		l.color.set(this.color);
		l.intensity = this.energy;
		l.castShadow = this.shadows;
		l.shadow.mapSize.set(2048, 2048);
		l.shadow.bias = -5e-4;
		l.shadow.normalBias = .02;
		markPart(l, l.target);
		this.tree.scene.add(l, l.target);
	}
	/** @internal */
	_exitTree() {
		this.light.removeFromParent();
		this.light.target.removeFromParent();
		if (this.tree) this.tree.lights--;
	}
	/** @internal */
	_preRender() {
		const l = this.light;
		l.color.set(this.color);
		l.intensity = this.energy;
		l.castShadow = this.shadows;
		const dir = shineDirection(this, _dir);
		const cam = l.shadow.camera;
		if (this.shadowAutoRange) {
			const s = shadowBounds(this.tree.scene, _bounds).getBoundingSphere(_sphere);
			if (Number.isFinite(s.radius) && s.radius > 0) {
				const r = s.radius * 1.1 + 2;
				const back = s.radius + 60;
				l.target.position.copy(s.center);
				l.position.copy(s.center).addScaledVector(dir, -back);
				if (cam.right !== r) {
					cam.left = -r;
					cam.right = r;
					cam.top = r;
					cam.bottom = -r;
					cam.near = 1;
					cam.far = 2 * s.radius + 150;
					cam.updateProjectionMatrix();
				}
				l.target.updateMatrixWorld();
				return;
			}
		}
		const focus = cameraFocus(gameCameras.get(this.tree) ?? null, new THREE.Vector3());
		l.target.position.copy(focus);
		l.position.copy(focus).addScaledVector(dir, -60);
		const r = this.shadowRange;
		if (cam.right !== r) {
			cam.left = -r;
			cam.right = r;
			cam.top = r;
			cam.bottom = -r;
			cam.near = 1;
			cam.far = 150;
			cam.updateProjectionMatrix();
		}
		l.target.updateMatrixWorld();
	}
};
builtin(DirectionalLight3D);
/** A point light (Godot's OmniLight3D). */
var OmniLight3D = class extends Node3D {
	color = "#ffffff";
	energy = 20;
	/** How far it reaches, in metres (0: no limit). */
	range = 10;
	/** Point-light shadows draw the scene six more times: off by default. */
	shadows = false;
	light = new THREE.PointLight();
	constructor() {
		super();
		this.type = "OmniLight3D";
		markPart(this.light);
		this.add(this.light);
	}
	/** @internal */
	_enterTree() {
		this._preRender();
		this.tree.lights++;
	}
	/** @internal */
	_exitTree() {
		if (this.tree) this.tree.lights--;
	}
	/** @internal */
	_preRender() {
		this.light.color.set(this.color);
		this.light.intensity = this.energy;
		this.light.distance = this.range;
		this.light.castShadow = this.shadows;
	}
};
builtin(OmniLight3D);
/**
* A cone of light along the node's −Z, or toward `target` (a world point), or along `direction` (a world direction).
* `angle` is the cone's half angle in radians.
*/
var SpotLight3D = class extends Node3D {
	color = "#ffffff";
	energy = 30;
	range = 15;
	angle = Math.PI / 6;
	shadows = false;
	/** @internal */
	_target = null;
	/** @internal */
	_direction = null;
	light = new THREE.SpotLight();
	/** Points the light at a world point (its -Z axis, the way it shines). */
	lookAt(x, y, z) {
		aimMinusZ(this, x, y, z);
	}
	constructor() {
		super();
		this.type = "SpotLight3D";
		markPart(this.light, this.light.target);
		this.add(this.light, this.light.target);
		this.light.position.set(0, 0, 0);
		this.light.target.position.set(0, 0, -1);
		for (const k of AIM_KEYS) aimField(this, k);
	}
	/** @internal */
	_enterTree() {
		this.tree.lights++;
		keepAimChecked(this);
		this._preRender();
	}
	/** @internal */
	_exitTree() {
		if (this.tree) this.tree.lights--;
	}
	/** @internal */
	_preRender() {
		this.light.color.set(this.color);
		this.light.intensity = this.energy;
		this.light.distance = this.range;
		this.light.angle = this.angle;
		this.light.castShadow = this.shadows;
		const dir = shineDirection(this, _dir);
		const t = this.light.target;
		t.position.copy(this.worldToLocal(_pos$1.setFromMatrixPosition(this.matrixWorld).add(dir)));
		t.updateMatrixWorld();
	}
};
builtin(SpotLight3D);
var roomEnv = null;
/**
* The sky, ambient light and fog. `background`: a colour, or [top, bottom] for a gradient sky. `environment: 'studio'`
* gives metal and glossy materials something to reflect; `environmentIntensity` sets how strong (it brightens every
* surface a little, so it stays low: lights light the scene, the environment makes metal look like metal).
* The ambient light, exposure and environment follow changes at any time; background and fog are read when it enters.
*/
var WorldEnvironment = class extends Node3D {
	background = ["#7fb2e5", "#dfe9f2"];
	ambientColor = "#ffffff";
	ambientEnergy = .6;
	/** Ground colour of the ambient light (a hemisphere light: sky above, ground below). */
	groundColor = "#6b5a48";
	/** { color, near, far } for linear fog, or { color, density } for exponential fog. */
	fog = null;
	environment = "none";
	/** How strong the environment's reflections are (three.js's scene.environmentIntensity; 1 is its full strength). */
	environmentIntensity = .3;
	exposure = 1;
	_hemi = new THREE.HemisphereLight();
	constructor() {
		super();
		this.type = "WorldEnvironment";
	}
	/** @internal */
	_enterTree() {
		const tree = this.tree;
		const scene = tree.scene;
		scene.background = Array.isArray(this.background) ? gradient(this.background[0], this.background[1]) : new THREE.Color(this.background);
		markPart(this._hemi);
		scene.add(this._hemi);
		if (this.fog) scene.fog = this.fog.density !== void 0 ? new THREE.FogExp2(this.fog.color, this.fog.density) : new THREE.Fog(this.fog.color, this.fog.near ?? 10, this.fog.far ?? 80);
		this._preRender();
		tree.lights++;
	}
	/** @internal */
	_preRender() {
		this._hemi.color.set(this.ambientColor);
		this._hemi.groundColor.set(this.groundColor);
		this._hemi.intensity = this.ambientEnergy;
		const data = this.tree.scene.userData;
		data.exposure = this.exposure;
		data.environment = this.environment;
		data.environmentIntensity = this.environmentIntensity;
	}
	/** @internal */
	_exitTree() {
		const scene = this.tree?.scene;
		this._hemi.removeFromParent();
		if (scene) {
			scene.background = null;
			scene.fog = null;
			scene.environment = null;
			delete scene.userData.exposure;
			delete scene.userData.environment;
			delete scene.userData.environmentIntensity;
			this.tree.lights--;
		}
	}
};
builtin(WorldEnvironment);
/** A vertical gradient as a background texture. */
function gradient(top, bottom) {
	if (typeof document === "undefined") return new THREE.Texture();
	const c = document.createElement("canvas");
	c.width = 4;
	c.height = 256;
	const ctx = c.getContext("2d");
	const g = ctx.createLinearGradient(0, 0, 0, 256);
	g.addColorStop(0, top);
	g.addColorStop(1, bottom);
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, 4, 256);
	const t = new THREE.CanvasTexture(c);
	t.colorSpace = THREE.SRGBColorSpace;
	return t;
}
/** The studio reflections texture (RoomEnvironment through PMREM), made once per renderer. */
function studioEnvironment(renderer) {
	if (!roomEnv) {
		const pmrem = new THREE.PMREMGenerator(renderer);
		roomEnv = pmrem.fromScene(new RoomEnvironment(), .04).texture;
		pmrem.dispose();
	}
	return roomEnv;
}
/** Counts down `waitTime` seconds of game time, then emits `timeout`. `oneShot` stops it after one. */
var Timer = class extends Node3D {
	waitTime = 1;
	oneShot = false;
	autostart = false;
	/** Seconds left; 0 when stopped. */
	timeLeft = 0;
	_running = false;
	constructor() {
		super();
		this.type = "Timer";
	}
	/** @internal */
	_enterTree() {
		if (this.autostart && !this._running) this.start();
	}
	start(time) {
		if (time !== void 0) this.waitTime = time;
		this.timeLeft = this.waitTime;
		this._running = true;
	}
	stop() {
		this._running = false;
		this.timeLeft = 0;
	}
	isStopped() {
		return !this._running;
	}
	/** @internal */
	_tick(dt) {
		if (!this._running) return;
		this.timeLeft -= dt;
		if (this.timeLeft > 1e-9) return;
		if (this.oneShot) this.stop();
		else this.timeLeft += this.waitTime;
		this.emit("timeout");
	}
};
builtin(Timer);
/** A shader file's name: `water.shader.js`. */
var SHADER_FILE = /\.shader\.m?js$/;
var SHADER_KINDS = ["material", "screen"];
/** The meshes `draum see` draws a material shader on; any other `--mesh` is an asset file. */
var PREVIEW_MESHES = [
	"sphere",
	"plane",
	"box",
	"knot"
];
function shaderStatus(problems) {
	return problems.some((p) => p.level === "error") ? "broken" : problems.some((p) => p.level === "warning") ? "warn" : "ok";
}
var HEADER_KEYS = [
	"format",
	"kind",
	"name",
	"tags",
	"description",
	"author",
	"license"
];
/** Reads a shader header. Errors (no header, another format, no kind or name) make the shader broken. */
function readShaderHeader(raw) {
	const problems = [];
	const error = (message) => problems.push({
		level: "error",
		message
	});
	const warning = (message) => problems.push({
		level: "warning",
		message
	});
	if (raw === void 0) {
		error(`not a shader: needs a header, export const shader = { format: 1, kind: 'material', name: '…' }`);
		return {
			header: null,
			problems
		};
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		error("the shader header must be an object literal");
		return {
			header: null,
			problems
		};
	}
	const r = raw;
	if (r.format !== 1) error(r.format === void 0 ? `the header needs format: 1` : `shader format ${String(r.format)} is not one this engine reads (1)`);
	if (!SHADER_KINDS.includes(r.kind)) error(`the header needs kind: 'material' (a material for meshes) or 'screen' (a pass over the frame, for ScreenEffect), got ${shown$2(r.kind)}`);
	if (typeof r.name !== "string" || !r.name.trim()) error("the header needs a name");
	for (const k of Object.keys(r)) if (!HEADER_KEYS.includes(k)) warning(`header: unknown key "${k}" (known: ${HEADER_KEYS.join(", ")})`);
	let tags = [];
	if (r.tags !== void 0) {
		if (Array.isArray(r.tags) && r.tags.every((t) => typeof t === "string")) tags = r.tags;
		else warning("header: tags must be a list of strings");
	}
	const text = (k) => {
		if (r[k] === void 0) return void 0;
		if (typeof r[k] === "string") return r[k];
		warning(`header: ${k} must be a string`);
	};
	if (problems.some((p) => p.level === "error")) return {
		header: null,
		problems
	};
	return {
		header: {
			format: 1,
			kind: r.kind,
			name: r.name.slice(0, 120),
			tags,
			description: text("description"),
			author: text("author"),
			license: text("license")
		},
		problems
	};
}
/** The keys each type takes besides type, default and label. */
var PARAM_KEYS = {
	number: [
		"min",
		"max",
		"step"
	],
	int: [
		"min",
		"max",
		"step"
	],
	boolean: [],
	color: [],
	select: ["options"],
	string: [],
	vec2: [
		"min",
		"max",
		"step"
	],
	vec3: [
		"min",
		"max",
		"step"
	],
	vec4: [
		"min",
		"max",
		"step"
	],
	texture: []
};
var SHADER_PARAM_TYPES = Object.keys(PARAM_KEYS);
var HEX = /^#[0-9a-fA-F]{6}$/;
/** The image files a texture param may name. */
var IMAGE_FILE = /\.(png|jpe?g|webp|gif|avif)$/i;
var finite = (v) => typeof v === "number" && Number.isFinite(v);
var VEC = {
	vec2: 2,
	vec3: 3,
	vec4: 4
};
/** A game-relative image path, as a texture param takes it ('textures/water.png'). */
function isImagePath(v) {
	return typeof v === "string" && IMAGE_FILE.test(v) && !v.startsWith("/") && !v.includes("://") && !v.split("/").includes("..");
}
function shown$2(v) {
	if (v === void 0) return "nothing";
	try {
		return typeof v === "function" ? "a function" : JSON.stringify(v) ?? String(v);
	} catch {
		return String(v);
	}
}
/** One param's spec, or why it is not one. Unknown keys go in `warnings` and out of the spec. */
function readSpec(raw, warnings) {
	if (typeof raw === "number") raw = {
		type: "number",
		default: raw
	};
	else if (typeof raw === "boolean") raw = {
		type: "boolean",
		default: raw
	};
	else if (typeof raw === "string") raw = {
		type: HEX.test(raw) ? "color" : "string",
		default: raw
	};
	else if (Array.isArray(raw) && raw.length >= 2 && raw.length <= 4 && raw.every(finite)) raw = {
		type: `vec${raw.length}`,
		default: raw
	};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "must be a spec object ({ type: 'number', default: 1 }) or a default value";
	const r = raw;
	const type = r.type;
	if (typeof type !== "string" || !(type in PARAM_KEYS)) return `type must be one of ${SHADER_PARAM_TYPES.join(", ")}, got ${shown$2(r.type)}`;
	for (const k of Object.keys(r)) if (![
		"type",
		"default",
		"label",
		...PARAM_KEYS[type]
	].includes(k)) warnings.push(`unknown key "${k}" ignored (a ${type} takes ${[
		"default",
		"label",
		...PARAM_KEYS[type]
	].join(", ")})`);
	if (r.label !== void 0 && typeof r.label !== "string") return "label must be a string";
	const base = r.label === void 0 ? {} : { label: r.label.slice(0, 80) };
	const range = () => {
		for (const k of [
			"min",
			"max",
			"step"
		]) if (r[k] !== void 0 && !finite(r[k])) return `${k} must be a number`;
		if (r.step !== void 0 && r.step <= 0) return "step must be above 0";
		if (finite(r.min) && finite(r.max) && r.min > r.max) return "min is above max";
		return null;
	};
	const outside = (v) => finite(r.min) && v < r.min ? `below min ${r.min}` : finite(r.max) && v > r.max ? `above max ${r.max}` : null;
	switch (type) {
		case "number":
		case "int": {
			if (!finite(r.default)) return "default must be a number";
			if (type === "int" && !Number.isInteger(r.default)) return "default must be a whole number";
			const bad = range();
			if (bad) return bad;
			const o = outside(r.default);
			if (o) warnings.push(`default ${r.default} is ${o}`);
			return {
				...base,
				type,
				default: r.default,
				min: r.min,
				max: r.max,
				step: r.step
			};
		}
		case "vec2":
		case "vec3":
		case "vec4": {
			const n = VEC[type];
			if (!Array.isArray(r.default) || r.default.length !== n || !r.default.every(finite)) return `default must be a list of ${n} numbers`;
			const bad = range();
			if (bad) return bad;
			for (const v of r.default) {
				const o = outside(v);
				if (o) {
					warnings.push(`default ${shown$2(r.default)} has ${v}, ${o}`);
					break;
				}
			}
			return {
				...base,
				type,
				default: [...r.default],
				min: r.min,
				max: r.max,
				step: r.step
			};
		}
		case "boolean": return typeof r.default === "boolean" ? {
			...base,
			type,
			default: r.default
		} : "default must be true or false";
		case "color": return typeof r.default === "string" && HEX.test(r.default) ? {
			...base,
			type,
			default: r.default.toLowerCase()
		} : "default must be a \"#rrggbb\" colour";
		case "select": {
			const options = r.options;
			if (!Array.isArray(options) || !options.length || !options.every((o) => typeof o === "string")) return "options must be a list of strings";
			if (typeof r.default !== "string" || !options.includes(r.default)) return "default must be one of its options";
			return {
				...base,
				type,
				default: r.default,
				options: [...options]
			};
		}
		case "string": return typeof r.default === "string" ? {
			...base,
			type,
			default: r.default.slice(0, 2e3)
		} : "default must be a string";
		case "texture":
			if (r.default === null || r.default === void 0) return {
				...base,
				type,
				default: null
			};
			return isImagePath(r.default) ? {
				...base,
				type,
				default: r.default
			} : "default must be an image file in the game folder ('textures/water.png') or null";
	}
}
/**
* Reads a shader's `params` export. A param that is not a valid spec is an error (the build would get no value for
* it); unknown keys in a spec and defaults outside min and max are warnings.
*/
function readShaderParams(raw) {
	const specs = {};
	const problems = [];
	if (raw === void 0 || raw === null) return {
		specs,
		problems
	};
	if (typeof raw !== "object" || Array.isArray(raw)) return {
		specs,
		problems: [{
			level: "error",
			message: "params must be an object literal of { name: spec }"
		}]
	};
	for (const [name, value] of Object.entries(raw)) {
		const warnings = [];
		const s = readSpec(value, warnings);
		if (typeof s === "string") problems.push({
			level: "error",
			message: `param "${name}": ${s}`
		});
		else specs[name] = s;
		for (const w of warnings) problems.push({
			level: "warning",
			message: `param "${name}": ${w}`
		});
	}
	return {
		specs,
		problems
	};
}
/** One value as its spec allows it: clamped, rounded for int, or the default when it does not fit. */
function coerceParam(s, v) {
	switch (s.type) {
		case "number":
		case "int": {
			let n = finite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : s.default;
			if (s.type === "int") n = Math.round(n);
			if (s.min !== void 0) n = Math.max(s.min, n);
			if (s.max !== void 0) n = Math.min(s.max, n);
			return n;
		}
		case "vec2":
		case "vec3":
		case "vec4": return (Array.isArray(v) && v.length === VEC[s.type] && v.every(finite) ? v : s.default).map((x) => Math.min(s.max ?? 1e400, Math.max(s.min ?? -1e400, x)));
		case "boolean": return typeof v === "boolean" ? v : s.default;
		case "color": return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : s.default;
		case "select": return typeof v === "string" && s.options.includes(v) ? v : s.default;
		case "string": return typeof v === "string" ? v.slice(0, 2e3) : s.default;
		case "texture": return v === null || isImagePath(v) ? v : s.default;
	}
}
/** A param's type and range as the tools print it: `number 0 to 5, step 0.1`, `select: a, b`. */
function paramSpecText(s) {
	if (s.type === "number" || s.type === "int" || s.type === "vec2" || s.type === "vec3" || s.type === "vec4") {
		const range = s.min !== void 0 || s.max !== void 0 ? ` ${s.min ?? "…"} to ${s.max ?? "…"}` : "";
		return `${s.type}${range}${s.step !== void 0 ? `, step ${s.step}` : ""}`;
	}
	return s.type === "select" ? `select: ${s.options.join(", ")}` : s.type;
}
/**
* The values a build gets: every declared param from the values given (later sources win: params.json, then the
* node's params) or its default. `unknown` lists the names given that the shader does not declare.
*/
function resolveShaderParams(specs, ...sources) {
	const given = Object.assign({}, ...sources);
	const values = {};
	for (const [name, s] of Object.entries(specs)) values[name] = coerceParam(s, given[name]);
	return {
		values,
		unknown: Object.keys(given).filter((k) => !(k in specs))
	};
}
/**
* The errors of a GLSL compile log (`ERROR: 0:42: 'foo' : undeclared identifier`), each with the line of the
* compiled source it names and, found by that line's text and the lines around it, the line of the shader file it
* came from.
*/
function glslErrors(stage, log, glsl, fileText) {
	const src = glsl.split("\n").map((l) => l.trim());
	const file = fileText?.split("\n").map((l) => l.trim()) ?? [];
	const out = [];
	for (const raw of log.split("\n")) {
		const l = raw.trim();
		if (!l) continue;
		const m = l.match(/^(?:ERROR|WARNING):\s*\d+:(\d+):\s*(.*)$/);
		if (!m) {
			if (/^ERROR/.test(l)) out.push({
				stage,
				message: l.replace(/^ERROR:\s*/, "")
			});
			continue;
		}
		if (/^WARNING/.test(l)) continue;
		const glslLine = Number(m[1]);
		const code = src[glslLine - 1];
		out.push({
			stage,
			message: m[2].trim(),
			glslLine,
			code,
			line: code ? fileLine(src, glslLine - 1, file) : void 0
		});
	}
	return out;
}
/**
* The line of the file (1-based) that a line of the compiled GLSL came from: of the file's lines with that text on
* them (alone, or with the template's quote or other JS around it), the one with the most lines above and below it
* that match the GLSL's in order. A line as short as `}` is in many places; its neighbours say which.
*/
function fileLine(src, at, file) {
	const code = src[at];
	const same = (f, g) => f === g || f.includes(g);
	let candidates = file.flatMap((f, i) => f === code ? [i] : []);
	if (!candidates.length) candidates = file.flatMap((f, i) => f.includes(code) ? [i] : []);
	if (candidates.length <= 1) return candidates.length ? candidates[0] + 1 : void 0;
	const around = (lines, i, dir) => {
		const out = [];
		for (let j = i + dir; j >= 0 && j < lines.length && out.length < 12; j += dir) if (lines[j]) out.push(lines[j]);
		return out;
	};
	const score = (i) => {
		let n = 0;
		for (const dir of [-1, 1]) {
			const g = around(src, at, dir);
			const f = around(file, i, dir);
			for (let k = 0; k < g.length && k < f.length && same(f[k], g[k]); k++) n++;
		}
		return n;
	};
	let best = candidates[0];
	let top = score(best);
	for (const i of candidates.slice(1)) {
		const n = score(i);
		if (n > top) [best, top] = [i, n];
	}
	return best + 1;
}
// src/engine/shaders.ts
var declared$1 = /* @__PURE__ */ new Set();
function shown$1(v) {
	if (v === null) return "null";
	if (typeof v === "string") return JSON.stringify(v);
	if (typeof v === "object") return v.constructor?.name ?? "an object";
	return `${typeof v} ${String(v)}`;
}
function isPlain(v) {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const proto = Object.getPrototypeOf(v);
	return proto === Object.prototype || proto === null;
}
/** A shader prop's file, normalised; null for none. `what` names the prop in the error. */
function shaderPath(v, what) {
	if (v === void 0 || v === null || v === "") return null;
	if (typeof v !== "string" || !SHADER_FILE.test(v) || v.startsWith("/") || v.includes("://") || v.split("/").includes("..")) throw new Error(`${what} must be a shader file in the game folder, like 'shaders/water.shader.js', got ${shown$1(v)}`);
	return normalise$1(v);
}
/** A params prop: an object of param values (or nothing). */
function shaderParams(v, what) {
	if (v === void 0 || v === null) return {};
	if (!isPlain(v)) throw new Error(`${what} must be an object of param values, like { speed: 2 }, got ${shown$1(v)}`);
	return v;
}
/** Records that a scene uses this shader, so it is loaded before the game starts. */
function declareShader(path) {
	if (path) declared$1.add(path);
}
/**
* Checks a `materials` prop (`{ cloth: { shader, params }, '*': { shader } }`) and returns it with normalised paths.
* Keys are material names or part (mesh) names of the asset; '*' is every material.
*/
function materialShaders(v, what) {
	if (v === void 0 || v === null) return {};
	if (!isPlain(v)) throw new Error(`${what}.materials must be { <material or part name> | '*': { shader: 'shaders/x.shader.js', params } }, got ${shown$1(v)}`);
	const out = {};
	for (const [k, e] of Object.entries(v)) {
		const at = `${what}.materials[${JSON.stringify(k)}]`;
		if (!k) throw new Error(`${what}.materials: a key must name a material or part, or be '*'`);
		if (!isPlain(e)) throw new Error(`${at} must be { shader: 'shaders/x.shader.js', params }, got ${shown$1(e)}`);
		for (const key of Object.keys(e)) if (key !== "shader" && key !== "params") throw new Error(`${at} has no "${key}" (it takes shader, params)`);
		const shader = shaderPath(e.shader, `${at}.shader`);
		if (!shader) throw new Error(`${at} needs shader: 'shaders/x.shader.js'`);
		out[k] = {
			shader,
			params: shaderParams(e.params, `${at}.params`)
		};
	}
	return out;
}
/** Declares every shader of a `materials` prop. */
function declareMaterialShaders(m) {
	for (const e of Object.values(m)) declareShader(e.shader);
}
/** The entry of `materials` for a part: by its name, then its material's name, then '*'. */
function shaderFor(m, part, material) {
	return part && m[part] || material && m[material] || m["*"] || null;
}
/** Warns about `materials` keys that name none of the parts and materials an asset has. */
function warnUnmatched(m, names, src, user) {
	const unknown = Object.keys(m).filter((k) => k !== "*" && !names.has(k));
	if (!unknown.length) return;
	const known = [...names].filter((n) => n).join(", ");
	user.tree?._warn(`${src}: materials ${unknown.map((k) => `"${k}"`).join(", ")} name no part or material of the asset (its parts and materials: ${known})`, user);
}
var brokenMaterial = null;
/**
* The material a broken shader draws with: a lit magenta and black checker in the part's own space (it needs no UVs),
* on a standard material so skinned and instanced parts still move.
*/
function placeholderMaterial() {
	if (!brokenMaterial) {
		const m = withNativeRandom(() => new THREE.MeshStandardMaterial({
			color: "#ffffff",
			roughness: .6
		}));
		m.name = "broken-shader";
		m.onBeforeCompile = (s) => {
			s.vertexShader = `varying vec3 vBrokenAt;\n${s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n	vBrokenAt = transformed;")}`;
			s.fragmentShader = `varying vec3 vBrokenAt;\n${s.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n	{ vec3 q = floor( vBrokenAt * 4.0 + 1e-3 ); diffuseColor.rgb = mod( q.x + q.y + q.z, 2.0 ) < 0.5 ? vec3( 1.0, 0.0, 1.0 ) : vec3( 0.02 ); }")}`;
		};
		m.customProgramCacheKey = () => "draum:broken-shader";
		brokenMaterial = m;
	}
	return brokenMaterial;
}
var COPY_VERTEX = `varying vec2 vUv;
void main() {
	vUv = uv;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;
/** A broken screen shader: the frame with a magenta and black checker over it, so the game stays playable. */
function placeholderPass() {
	return new ShaderPass(new THREE.ShaderMaterial({
		name: "broken-shader",
		uniforms: { tDiffuse: { value: null } },
		vertexShader: COPY_VERTEX,
		fragmentShader: `uniform sampler2D tDiffuse;
varying vec2 vUv;
void main() {
	vec4 c = texture2D( tDiffuse, vUv );
	vec2 q = floor( gl_FragCoord.xy / 24.0 );
	vec3 k = mod( q.x + q.y, 2.0 ) < 0.5 ? vec3( 1.0, 0.0, 1.0 ) : vec3( 0.0 );
	gl_FragColor = vec4( mix( c.rgb, k, 0.4 ), 1.0 );
}`
	}));
}
/** A float target the scene draws into as onto the canvas (tone mapped, in the output colour space), as EffectStack's. */
function floatTarget(r, w, h) {
	const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType });
	t.texture.colorSpace = r.outputColorSpace;
	t.isXRRenderTarget = true;
	return t;
}
/** Draws into a target on a transparent black clear, then gives the canvas back as it was. */
function drawInto(r, target, draw) {
	const color = r.getClearColor(new THREE.Color());
	const alpha = r.getClearAlpha();
	const before = r.getRenderTarget();
	r.setClearColor(0, 0);
	r.setRenderTarget(target);
	try {
		r.clear();
		draw();
	} finally {
		r.setRenderTarget(before);
		r.setClearColor(color, alpha);
	}
}
/** Runs a screen pass over a frame into a target, as the effect stack does for all but the last pass. */
function runPass(r, pass, frame, into) {
	drawInto(r, into, () => {
		pass.renderToScreen = false;
		pass.render(r, into, frame, 0, false);
	});
}
function compileProbe(r) {
	const scene = new THREE.Scene();
	scene.matrixWorldAutoUpdate = false;
	const camera = new THREE.PerspectiveCamera(40, 1, .1, 10);
	camera.position.set(0, 0, 4);
	camera.updateMatrixWorld();
	const sun = new THREE.DirectionalLight();
	sun.castShadow = true;
	return {
		scene,
		camera,
		defaultLights: [new THREE.HemisphereLight(), sun],
		target: floatTarget(r, 8, 8),
		frame: floatTarget(r, 8, 8)
	};
}
/** The lights a frame of the tree draws with: those shown in its scene, or the engine's default ones when it has none. */
function frameLights(tree, probe) {
	if (tree.lights === 0 && !tree.findCamera().rawLight) return probe.defaultLights;
	const out = [];
	tree.scene.traverseVisible((o) => {
		if (o.isLight) out.push(o);
	});
	return out;
}
/** The first mesh at or under `root` that draws with `material`. */
function drawnWith(root, material) {
	let found = null;
	root.traverse((o) => {
		const mesh = o;
		if (!found && mesh.isMesh && [mesh.material].flat().includes(material)) found = mesh;
	});
	return found;
}
/** `scenes/main.scene.js:14:5 Floor uses shaders/scanlines.shader.js, a 'screen' shader; a MeshInstance3D needs a 'material' shader` */
function wrongKind(at, node, path, kind, type, needs) {
	return `${at ? `${at} ` : ""}${node} uses ${path}, a '${kind}' shader; ${/^[AEIOU]/.test(type) ? "an" : "a"} ${type} needs a '${needs}' shader`;
}
/** The material types three draws from its ShaderLib, by the lib's name, to tell the uniforms a shader added. */
var SHADER_IDS = {
	MeshBasicMaterial: "basic",
	MeshLambertMaterial: "lambert",
	MeshPhongMaterial: "phong",
	MeshToonMaterial: "toon",
	MeshStandardMaterial: "physical",
	MeshPhysicalMaterial: "physical",
	MeshMatcapMaterial: "matcap",
	MeshNormalMaterial: "normal",
	MeshDepthMaterial: "depth",
	MeshDistanceMaterial: "distance",
	PointsMaterial: "points",
	LineBasicMaterial: "basic",
	LineDashedMaterial: "dashed",
	SpriteMaterial: "sprite",
	ShadowMaterial: "shadow"
};
/**
* The uniforms a material has of its own: a ShaderMaterial's, or those an extended material's onBeforeCompile added
* (known once it is drawn).
*/
function ownUniforms(r, m) {
	const sm = m;
	if (sm.isShaderMaterial) return shaderUniforms(sm);
	const used = r.properties.get(m).uniforms ?? {};
	const lib = THREE.ShaderLib[SHADER_IDS[m.type]]?.uniforms ?? {};
	return Object.fromEntries(Object.entries(used).filter(([k]) => !(k in lib) && k !== "clippingPlanes"));
}
/** A ShaderMaterial's uniforms but for the fog and light uniforms three fills in when fog or lights are on. */
function shaderUniforms(sm) {
	const three = {
		...sm.fog ? THREE.UniformsLib.fog : {},
		...sm.lights ? THREE.UniformsLib.lights : {}
	};
	return Object.fromEntries(Object.entries(sm.uniforms).filter(([k]) => !(k in three)));
}
/** The line of a shader file that gives a uniform its value (`uSpeed: …` or `uSpeed = …`), comments left out. */
function uniformLine(text, name) {
	const lines = (text?.split("\n") ?? []).map((l) => /^\s*(\/\*|\*)/.test(l) ? "" : l.replace(/\/\/.*$/, ""));
	const re = new RegExp(`\\b${name.replace(/\W/g, "")}\\b\\s*([:=])\\s*([^,}\\n]*)`);
	for (let i = 0; i < lines.length; i++) {
		const m = re.exec(lines[i]);
		if (m) return {
			line: i + 1,
			value: m[2].trim().replace(/\s*;$/, "") || void 0,
			assigns: m[1] === "="
		};
	}
	return {};
}
/**
* Uniforms three cannot upload: a bare value (`uSpeed: p.speed`, which uploads as NaN) and an undefined value (a
* misspelt param, `{ value: p.sped }`). Each uniform must be `{ value: … }` with a value; null is one (a texture not
* there yet: three binds an empty one). The first such uniform, with the line of the file that gives it, or null.
*/
function uniformProblem(uniforms, s) {
	const bad = Object.entries(uniforms).filter(([, u]) => !u || typeof u !== "object" || !("value" in u) || u.value === void 0);
	if (!bad.length) return null;
	const [name, u] = bad[0];
	const { line, value, assigns } = uniformLine(s.text, name);
	const more = bad.length > 1 ? ` (and ${bad.length - 1} more: ${bad.slice(1).map(([k]) => k).join(", ")})` : "";
	if (u === void 0 || u && typeof u === "object" && "value" in u) {
		const params = Object.keys(s.specs).join(", ") || "none";
		return {
			message: `uniform "${name}" ${u === void 0 ? "is" : "has value"} undefined (params: ${params}; misspelt?)${more}`,
			line
		};
	}
	const what = u === null ? "null" : typeof u === "object" ? `a bare ${u.constructor?.name ?? "object"}` : `a bare ${typeof u}`;
	const write = value?.endsWith(".value") ? value.slice(0, -6) : `{ value: ${value ?? "…"} }`;
	return {
		message: `uniform "${name}" is ${what}; write ${name}${assigns ? " =" : ":"} ${write}${more}`,
		line
	};
}
/** One shader file as loaded: its header, params schema, functions and the problems found. */
var LoadedShader = class {
	path;
	load;
	header = null;
	specs = {};
	/** <name>.params.json beside it. */
	fileParams = {};
	/** Problems of the file itself (import, header, params, exports): any error makes every use the placeholder. */
	problems = [];
	/** Problems found building or compiling it (a throw, a wrong return value, GLSL errors), once each. */
	runtime = [];
	build = null;
	update = null;
	/** The file's text, to find the line a GLSL error came from. */
	text = null;
	/** `load` is the library's count of loads: a file loaded again gets programs of its own (see keyProgram). */
	constructor(path, load) {
		this.path = path;
		this.load = load;
	}
	get status() {
		return shaderStatus([...this.problems, ...this.runtime]);
	}
	get kind() {
		return this.header?.kind ?? null;
	}
	/** The first error of the file, or null when it can be built. */
	get error() {
		return this.problems.find((p) => p.level === "error") ?? null;
	}
};
function stable$1(v) {
	if (!v || typeof v !== "object") return JSON.stringify(v) ?? "null";
	if (Array.isArray(v)) return `[${v.map(stable$1).join(",")}]`;
	return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable$1(v[k])}`).join(",")}}`;
}
/** FNV-1a: a seed from a key. */
function hash(s) {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return h >>> 0;
}
/**
* Runs fn with Math.random drawing from a generator of its own: a shader's random numbers are the same every run, and
* do not use up the game's (a run that draws plays the same game as one that does not).
*/
function seeded(seed, fn) {
	const rng = new Random(seed);
	const saved = Math.random;
	Math.random = () => rng.randf();
	try {
		return fn();
	} finally {
		Math.random = saved;
	}
}
function describe(v) {
	if (v === null || v === void 0) return String(v);
	if (typeof v === "object") return typeof v.then === "function" ? "a Promise (return the material itself; ctx.texture fills textures in later)" : v.constructor?.name ?? "an object";
	return typeof v;
}
/** The line of the shader file an error's `at` names, when it is in that file. */
function lineIn(path, at) {
	const m = at?.match(/^(.*):(\d+):(\d+)$/);
	return m && m[1] === path ? {
		line: Number(m[2]),
		column: Number(m[3])
	} : {};
}
/** The shaders of a game: loaded with it, built per use, swapped in place when a file changes. */
var ShaderLibrary = class {
	source;
	/** Game time in seconds, shared by every shader; set before every frame from the tree's time. */
	time = { value: 0 };
	/** The drawing buffer's size in pixels; set before every frame. */
	resolution = { value: new THREE.Vector2(1, 1) };
	loaded = /* @__PURE__ */ new Map();
	built = /* @__PURE__ */ new Map();
	/** GLSL that did not compile, by path + params, kept over restarts (three keeps the failed program). */
	glslFailed = /* @__PURE__ */ new Map();
	/** Built shaders whose GLSL failed during the last render. */
	failed = [];
	/** Builds since the run started: each build's random numbers come from its own seed, so three's uuids differ. */
	builds = 0;
	/** Files loaded since the page started, each load numbered. */
	loads = 0;
	renderer = null;
	base = null;
	constructor(source) {
		this.source = source;
	}
	/**
	* Uses this renderer's size and catches its GLSL errors (three calls onShaderError instead of logging them), and
	* the errors three throws drawing a shader's material (a uniform with no value, lights: true without the light
	* uniforms, an onBeforeCompile that throws): that draw is left out and the shader is broken from then on.
	*/
	attach(renderer) {
		this.renderer = renderer;
		renderer.debug.onShaderError = (gl, program, vs, fs) => this.shaderError(gl, program, vs, fs);
		const draw = renderer.renderBufferDirect;
		renderer.renderBufferDirect = (...args) => {
			try {
				draw.apply(renderer, args);
			} catch (e) {
				if (!this.drawError(args[3], e)) throw e;
			}
		};
	}
	async load(path, mod) {
		const s = new LoadedShader(path, this.loads++);
		const stem = path.replace(SHADER_FILE, "");
		const saved = await this.source.text(`${stem}.params.json`).catch(() => null);
		if (saved) try {
			const parsed = JSON.parse(saved);
			if (isPlain(parsed)) s.fileParams = parsed;
			else s.problems.push({
				level: "warning",
				message: `${stem}.params.json must be an object of param values; it is not used`
			});
		} catch (e) {
			s.problems.push({
				level: "warning",
				message: `${stem}.params.json is not JSON (${e.message}); it is not used`
			});
		}
		if (!this.source.files.includes(path)) {
			s.problems.push({
				level: "error",
				message: "there is no such file in the game folder"
			});
			return s;
		}
		s.text = await this.source.text(path).catch(() => null);
		let m;
		try {
			m = await mod();
		} catch (e) {
			const { message, at } = locate(e);
			s.problems.push({
				level: "error",
				message: `the shader did not import: ${message}`,
				...lineIn(path, at)
			});
			return s;
		}
		const head = readShaderHeader(m.shader);
		s.header = head.header;
		s.problems.push(...head.problems);
		const params = readShaderParams(m.params);
		s.specs = params.specs;
		s.problems.push(...params.problems);
		if (typeof m.default === "function") s.build = m.default;
		else {
			const kind = s.header?.kind === "screen" ? "a pass, { uniforms, vertexShader, fragmentShader }" : "a THREE.Material";
			s.problems.push({
				level: "error",
				message: `a shader needs \`export default function (p, { time, base, texture, resolution }) { … }\` returning ${kind}`
			});
		}
		if (m.update !== void 0) {
			if (typeof m.update === "function") s.update = m.update;
			else s.problems.push({
				level: "error",
				message: "update must be a function (material, p, { time, dt })"
			});
		}
		return s;
	}
	/** Loads every shader the game's scenes declared that is not loaded yet, in a fixed order. */
	async loadDeclared() {
		for (const path of [...declared$1].filter((p) => !this.loaded.has(p)).sort()) this.loaded.set(path, await this.load(path, () => this.source.import(path)));
	}
	/** Loads a shader that no scene named (draum check and see look at every shader file); a loaded one as it is. */
	async ensure(path) {
		const p = normalise$1(path);
		if (!this.loaded.has(p)) this.loaded.set(p, await this.load(p, () => this.source.import(p)));
		return this.loaded.get(p);
	}
	/**
	* Builds a loaded shader with these params on a base material, as a node's use does (and shared with the nodes that
	* use it so), with no node to warn: for draum check and see. Null when the file itself has an error.
	*/
	build(path, params, base) {
		const s = this.get(path);
		return s.kind && !s.error ? this.use(path, s.kind, params, base, null) : null;
	}
	/** Imports a shader again (its file or params.json changed): its uses build afresh. */
	async reload(path) {
		const p = normalise$1(path);
		if (!this.loaded.has(p)) return;
		this.loaded.set(p, await this.load(p, () => this.source.reimport(p)));
		for (const [k, b] of this.built) if (b.path === p) this.built.delete(k);
		for (const k of this.glslFailed.keys()) if (k.startsWith(`${p}|`)) this.glslFailed.delete(k);
	}
	/** A loaded shader; throws when no scene named it before the game started. */
	get(path) {
		const s = this.loaded.get(path);
		if (!s) throw new Error(`the shader ${path} was not loaded before the game started: name it in a node's props at the top level of a scene or script file (node(MeshInstance3D, { shader: '${path}' }), an Asset's or MultiMesh3D's materials, or a ScreenEffect), so it loads with the game`);
		return s;
	}
	/** Starts a run: shaders build afresh (a script's change to a shared material stays in its run), time from 0. */
	reset() {
		this.built.clear();
		this.failed = [];
		this.toProbe = [];
		this.builds = 0;
		this.time.value = 0;
	}
	/** The material a mesh draws with: the shader built for this base material and params, or the placeholder. */
	material(path, params, base, user) {
		const b = this.use(path, "material", params, base, user);
		return b?.material && !b.broken ? b.material : placeholderMaterial();
	}
	/** The pass a ScreenEffect draws with (its `broken` is set when it shows the placeholder instead). */
	pass(path, params, user) {
		return {
			built: this.use(path, "screen", params, null, user),
			placeholder: this.placeholder ??= withNativeRandom(placeholderPass)
		};
	}
	placeholder = null;
	/** `user` is the node that uses it, warned on; null for check and see, which report the shader's problems. */
	use(path, kind, params, base, user) {
		const s = this.get(path);
		const warn = (message, line) => {
			user?.tree?._warn(`shader ${path} is broken: ${message}${line ? ` (${path}:${line})` : ""}; it draws as the placeholder (draum check ${path} shows why)`, user);
		};
		const error = s.error;
		if (error) {
			warn(error.message, error.line);
			return null;
		}
		if (s.kind !== kind) {
			const how = kind === "screen" ? "it makes a material: give it to a mesh (shader, or an Asset's materials)" : "it is a pass over the frame: use it with node(ScreenEffect, { shader })";
			if (user) user.tree?._warn(`${wrongKind(user._at, user.name || user.type, path, s.kind, user.type, kind)} (${how}); it draws as the placeholder`, user);
			return null;
		}
		const { values, unknown } = resolveShaderParams(s.specs, s.fileParams, params);
		if (unknown.length) {
			const names = Object.keys(s.specs).join(", ") || "none";
			user?.tree?._warn(`shader ${path} has no param${unknown.length > 1 ? "s" : ""} ${unknown.map((u) => `"${u}"`).join(", ")} (its params: ${names}); ${unknown.length > 1 ? "they are" : "it is"} not used`, user);
		}
		const ofBase = base ? `${base.id}` : "-";
		const key = `${path}|${stable$1(values)}|${ofBase}`;
		let b = this.built.get(key);
		if (!b) {
			b = this.make(s, kind, values, base, user?.tree?.tick ?? 0);
			this.built.set(key, b);
		}
		if (b.broken) warn(b.broken, s.runtime.find((p) => p.message === b.broken)?.line);
		else if (user?.tree && this.renderer && !this.probed.has(b)) this.queueProbe(s, b, user, user.tree);
		return b;
	}
	make(s, kind, values, base, tick) {
		const path = s.path;
		const failKey = `${path}|${stable$1(values)}`;
		const ctx = {
			time: this.time,
			base: null,
			resolution: this.resolution,
			dt: 0,
			texture: (p) => p === null ? null : textureAt(p, `texture('${p}')`)
		};
		const b = {
			path,
			kind,
			values,
			p: {},
			ctx,
			material: null,
			pass: null,
			broken: null,
			failKey,
			seed: hash(`${failKey}|${this.builds++}`),
			tick
		};
		/** `at`: where the error was thrown (a line of the file when it is in it), or a line of the file. */
		const fail = (message, at) => {
			b.broken = message;
			if (!s.runtime.some((p) => p.message === message)) s.runtime.push({
				level: "error",
				message,
				...typeof at === "number" ? { line: at } : lineIn(path, at)
			});
		};
		seeded(b.seed, () => {
			const p = { ...values };
			for (const [name, spec] of Object.entries(s.specs)) {
				if (spec.type !== "texture" || values[name] === null) continue;
				try {
					p[name] = textureAt(values[name], `param "${name}"`);
				} catch (e) {
					return fail(e.message);
				}
			}
			b.p = p;
			let out;
			try {
				if (kind === "material") ctx.base = (base ?? (this.base ??= new THREE.MeshStandardMaterial({
					color: "#b8bcc4",
					roughness: .7
				}))).clone();
				out = s.build(p, ctx);
			} catch (e) {
				const { message, at } = locate(e);
				return fail(`the default export threw: ${message}`, at);
			}
			if (kind === "material") {
				if (!out?.isMaterial) return fail(`a material shader's default export must return a THREE.Material, got ${describe(out)}`);
				b.material = out;
				keyProgram(b.material, s, values);
				const sm = out;
				const bad = sm.isShaderMaterial ? uniformProblem(shaderUniforms(sm), s) : null;
				if (bad) return fail(bad.message, bad.line);
			} else {
				const o = out;
				if (!o || typeof o !== "object" || typeof o.fragmentShader !== "string" || o.vertexShader !== void 0 && typeof o.vertexShader !== "string" || o.uniforms !== void 0 && !isPlain(o.uniforms)) return fail(`a screen shader's default export must return { uniforms, vertexShader?, fragmentShader } (what three's ShaderPass takes), got ${describe(out)}`);
				const uniforms = o.uniforms ?? {};
				const bad = uniformProblem(uniforms, s);
				if (bad) return fail(bad.message, bad.line);
				uniforms.tDiffuse ??= { value: null };
				const material = new THREE.ShaderMaterial({
					name: s.header.name,
					uniforms,
					defines: { ...o.defines ?? {} },
					vertexShader: o.vertexShader ?? COPY_VERTEX,
					fragmentShader: o.fragmentShader
				});
				b.pass = new ShaderPass(material);
			}
		});
		const failed = this.glslFailed.get(failKey);
		if (failed && !b.broken) fail(failed);
		return b;
	}
	/**
	* A node uses a build no draw has tried yet: it is drawn off screen once the code that made the use has run (the
	* node's mesh has the material by then), before the next tick and frame. See probeBuild.
	*/
	queueProbe(s, b, user, tree) {
		if (!this.toProbe.length) queueMicrotask(() => this.probeQueued());
		this.toProbe.push({
			s,
			b,
			user,
			tree
		});
	}
	toProbe = [];
	/** Builds an off-screen draw tried: a frame draws them with the same program. */
	probed = /* @__PURE__ */ new WeakSet();
	probeQueued() {
		const list = this.toProbe;
		this.toProbe = [];
		for (const { s, b, user, tree } of list) {
			if (b.broken || this.probed.has(b) || this.loaded.get(b.path) !== s || user.tree !== tree) continue;
			asRender(tree, () => this.probeBuild(s, b, user, tree, this.renderer));
			if (b.broken) this.takeFailures(tree);
		}
	}
	/**
	* Draws a node's build of a shader once, off screen, so a run that draws no frame (a plain `draum run`) finds what
	* only drawing shows, as a frame would: GLSL that does not compile, a throw of three's while it draws (lights: true
	* or fog: true without three's uniforms), a bare or undefined uniform an extended material added, and an update()
	* that throws. A material is drawn on the node's own mesh (skinned or instanced as it is) under the game's lights and
	* fog, so it gets the program the frame draws it with. A broken build draws the placeholder from then on, with the
	* warning. It runs as a draw of the tree (asRender) with update()'s dt 0 (a frame with no tick): the game's state and
	* random numbers are as they would be without it, and Math.random and the clock in onBeforeCompile are the frame's
	* (the tick's render stream, game time), so every run compiles the same program.
	*/
	probeBuild(s, b, user, tree, r) {
		const mesh = b.material && drawnWith(user, b.material);
		if (b.material && !mesh) return;
		this.probed.add(b);
		const target = b.material ?? b.pass.material;
		if (s.update) this.update(s, b, s.update, target, tree.time, 0);
		if (b.broken) return;
		const probe = this.probe ??= compileProbe(r);
		if (!mesh) return runPass(r, b.pass, probe.frame, probe.target);
		const scene = probe.scene;
		scene.fog = tree.scene.fog;
		scene.environment = tree.scene.userData.environment === "studio" ? studioEnvironment(r) : null;
		scene.children = [...frameLights(tree, probe), mesh];
		const { frustumCulled, visible } = mesh;
		const shadows = r.shadowMap;
		const { autoUpdate, needsUpdate } = shadows;
		mesh.frustumCulled = false;
		mesh.visible = true;
		shadows.autoUpdate = shadows.needsUpdate = false;
		try {
			user._preRender?.();
			drawInto(r, probe.target, () => r.render(scene, probe.camera));
		} catch {} finally {
			mesh.frustumCulled = frustumCulled;
			mesh.visible = visible;
			shadows.autoUpdate = autoUpdate;
			shadows.needsUpdate = needsUpdate;
			scene.children = [];
			scene.fog = null;
			scene.environment = null;
		}
		const bad = b.broken ? null : uniformProblem(ownUniforms(r, b.material), s);
		if (bad) {
			b.broken = bad.message;
			this.failed.push(b);
			if (!s.runtime.some((p) => p.message === bad.message)) s.runtime.push({
				level: "error",
				message: bad.message,
				line: bad.line
			});
		}
	}
	probe = null;
	/**
	* Before a frame: time, resolution, then every built shader's update(), once for each tick since it last ran (with
	* that tick's time and length), or once with dt 0 when no tick ran. One that throws is broken from then on.
	*/
	prepare(tree) {
		this.advance(tree.tick, tree.dt, tree.time);
	}
	/**
	* As prepare, at a time of the caller's, in ticks of the game's tick rate (draum check and see draw a shader at
	* the times they are asked for, with no game).
	*/
	prepareAt(time, tickRate) {
		this.advance(Math.round(time * tickRate), 1 / tickRate, time);
	}
	advance(tick, step, time) {
		this.renderer?.getDrawingBufferSize(this.resolution.value);
		for (const b of this.built.values()) {
			const s = this.loaded.get(b.path);
			const update = s?.update;
			const target = b.material ?? b.pass?.material;
			const from = b.tick;
			b.tick = Math.max(from, tick);
			if (!s || !update || b.broken || !target) continue;
			if (tick <= from) this.update(s, b, update, target, time, 0);
			else for (let k = from + 1; k <= tick && !b.broken; k++) this.update(s, b, update, target, k === tick ? time : k * step, step);
		}
		this.time.value = time;
	}
	update(s, b, update, target, time, dt) {
		this.time.value = time;
		b.ctx.dt = dt;
		try {
			seeded((b.seed ^ Math.round(time * 1e3)) >>> 0, () => update(target, b.p, b.ctx));
		} catch (e) {
			const { message, at } = locate(e);
			b.broken = `update() threw: ${message}`;
			if (!s.runtime.some((p) => p.message === b.broken)) s.runtime.push({
				level: "error",
				message: b.broken,
				...lineIn(b.path, at)
			});
			this.failed.push(b);
		}
	}
	/**
	* renderBufferDirect threw drawing this material: when a shader built it, the shader is broken from now on (the
	* placeholder replaces it after the frame). False when no shader built it (the error is not a shader's).
	*/
	drawError(material, e) {
		const hits = [...this.built.values()].filter((b) => (b.material ?? b.pass?.material) === material);
		if (!hits.length) return false;
		const s = this.loaded.get(hits[0].path);
		const { message, line } = drawFailure(material, e, s, this.renderer);
		for (const b of hits) {
			if (b.broken) continue;
			b.broken = message;
			this.failed.push(b);
		}
		if (!s.runtime.some((p) => p.message === message)) s.runtime.push({
			level: "error",
			message,
			line
		});
		return true;
	}
	/** three's onShaderError: the GLSL of a material or pass did not compile. Marks what it was built for broken. */
	shaderError(gl, program, vs, fs) {
		const r = this.renderer;
		const hit = [...this.built.values()].find((b) => {
			const m = b.material ?? b.pass?.material;
			return !!m && r.properties.get(m).currentProgram?.program === program;
		});
		if (!hit) {
			console.error(`THREE.WebGLProgram: Shader Error\n${gl.getProgramInfoLog(program) ?? ""}\n${gl.getShaderInfoLog(vs) ?? ""}\n${gl.getShaderInfoLog(fs) ?? ""}`);
			return;
		}
		const s = this.loaded.get(hit.path);
		const { message, line } = glslFailure(gl, program, vs, fs, s.text);
		this.glslFailed.set(hit.failKey, message);
		for (const b of this.built.values()) {
			if (b.failKey !== hit.failKey || b.broken) continue;
			b.broken = message;
			this.failed.push(b);
		}
		if (!s.runtime.some((p) => p.message === message)) s.runtime.push({
			level: "error",
			message,
			line
		});
	}
	/**
	* After a frame: materials whose GLSL failed in it are replaced by the placeholder in the scene, with a warning.
	* True when there were any (the frame is drawn again).
	*/
	takeFailures(tree) {
		if (!this.failed.length) return false;
		const failed = this.failed;
		this.failed = [];
		const bad = new Set(failed.map((b) => b.material).filter((m) => !!m));
		const swap = (m) => bad.has(m) ? placeholderMaterial() : m;
		if (bad.size) tree.scene.traverse((o) => {
			const mesh = o;
			if (!mesh.isMesh) return;
			mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material);
		});
		for (const b of failed) {
			const line = this.loaded.get(b.path)?.runtime.find((p) => p.message === b.broken)?.line;
			tree._warn(`shader ${b.path} is broken: ${b.broken}${line ? ` (${b.path}:${line})` : ""}; it draws as the placeholder (draum check ${b.path} shows why)`);
		}
		return true;
	}
	/** A node's use of a loaded shader with these params (null when it is not loaded): what the inspector shows. */
	describe(path, params) {
		const s = this.loaded.get(path);
		if (!s) return null;
		return {
			path,
			status: s.status,
			kind: s.kind,
			name: s.header?.name,
			problems: [...s.problems, ...s.runtime],
			specs: s.specs,
			values: resolveShaderParams(s.specs, s.fileParams, params).values,
			fromFile: Object.keys(s.fileParams).filter((k) => k in s.specs)
		};
	}
	/** Every loaded shader and its status. */
	statuses() {
		return [...this.loaded.values()].map((s) => ({
			path: s.path,
			status: s.status,
			kind: s.kind,
			name: s.header?.name,
			problems: [...s.problems, ...s.runtime]
		}));
	}
};
/**
* Why a program did not compile or link, from its logs: the first GLSL error, the text of its line, and the line of
* the shader file (`text`) that has that text.
*/
function glslFailure(gl, program, vs, fs, text) {
	const errors = [...glslErrors("vertex", gl.getShaderInfoLog(vs) ?? "", gl.getShaderSource(vs) ?? "", text), ...glslErrors("fragment", gl.getShaderInfoLog(fs) ?? "", gl.getShaderSource(fs) ?? "", text)];
	const first = errors[0];
	return {
		message: first ? `the ${first.stage} GLSL does not compile: ${first.message}${first.code ? ` in \`${first.code}\`` : ""}${errors.length > 1 ? ` (and ${errors.length - 1} more)` : ""}` : `the GLSL does not link: ${(gl.getProgramInfoLog(program) ?? "").trim() || "no log"}`,
		line: first?.line
	};
}
/**
* Gives a material that extends its base (an onBeforeCompile) a program key of its own. three keys such a program by
* onBeforeCompile's source, which says nothing of values the function puts in the GLSL (params, constants of the
* module), and InstancedMesh2 wraps onBeforeCompile while it draws, so every extended material drawn by one would
* share one program. The key is the shader file, which load of it (a file loaded again after a change gets new
* programs, not the ones three kept, even one that did not compile) and its params with the function's source, or
* the shader's own customProgramCacheKey when it has one.
*/
function keyProgram(m, s, values) {
	const proto = THREE.Material.prototype;
	if (m.onBeforeCompile === proto.onBeforeCompile) return;
	const file = `draum:${s.path}#${s.load}`;
	const own = m.customProgramCacheKey;
	if (own !== proto.customProgramCacheKey) {
		m.customProgramCacheKey = function() {
			return `${file}|${own.call(this)}`;
		};
		return;
	}
	const key = `${file}|${stable$1(values)}|${m.onBeforeCompile.toString()}`;
	m.customProgramCacheKey = () => key;
}
/**
* Why three threw drawing a shader's material: the thrown error, with the likely cause when the material shows one
* (lights: true without three's light uniforms, a bare uniform or one whose value is undefined, fog: true without the
* fog uniforms) and the line of the file it is on; else the line of the file the error came from.
*/
function drawFailure(m, e, s, r) {
	const { message: thrown, at } = locate(e);
	const sm = m;
	const uniforms = sm.isShaderMaterial ? sm.uniforms ?? {} : r.properties.get(m).uniforms ?? {};
	const lines = (s.text?.split("\n") ?? []).map((l) => /^\s*(\/\*|\*)/.test(l) ? "" : l.replace(/\/\/.*$/, ""));
	const lineOf = (re) => {
		const i = lines.findIndex((l) => re.test(l));
		return i >= 0 ? i + 1 : void 0;
	};
	const lacks = (lib) => Object.keys(lib).some((k) => !uniforms[k]);
	const unset = uniformProblem(uniforms, s);
	let why = null;
	let line;
	if (sm.isShaderMaterial && sm.lights && lacks(THREE.UniformsLib.lights)) {
		why = "lights: true needs three's light uniforms: make the uniforms with THREE.UniformsUtils.merge([THREE.UniformsLib.lights, { … }])";
		line = lineOf(/\blights\s*:\s*true\b/);
	} else if (unset) {
		why = unset.message;
		line = unset.line;
	} else if (sm.isShaderMaterial && sm.fog && lacks(THREE.UniformsLib.fog)) {
		why = "fog: true needs three's fog uniforms: make the uniforms with THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { … }])";
		line = lineOf(/\bfog\s*:\s*true\b/);
	}
	const own = lineIn(s.path, at).line;
	return {
		message: why ? `${why}; drawing it threw ${thrown}` : `drawing it threw ${thrown}`,
		line: line ?? own
	};
}
// src/engine/assets.ts
var declared = /* @__PURE__ */ new Map();
function stable(v) {
	if (!v || typeof v !== "object") return JSON.stringify(v);
	if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
	return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
}
function assetKey(src, params = {}) {
	return `${normalise(src)}|${stable(params)}`;
}
function normalise(src) {
	return src.replace(/^\.?\//, "");
}
/** Records that a scene uses this asset with these params, so it is loaded before the game starts. */
function declareAsset(src, params = {}) {
	if (typeof src !== "string" || !src) return;
	const p = params && typeof params === "object" ? params : {};
	declared.set(assetKey(src, p), {
		src: normalise(src),
		params: p
	});
}
/** One asset built with one set of params. */
var LoadedAsset = class {
	src;
	params;
	result;
	clipDefs;
	/** Keyframed clips of the original build, for cloning. */
	baked = [];
	constructor(src, params, result, clipDefs) {
		this.src = src;
		this.params = params;
		this.result = result;
		this.clipDefs = clipDefs;
		if (result.asset?.clips.length) this.baked = result.asset.bake();
	}
	get status() {
		return this.result.status;
	}
	get problems() {
		return this.result.problems;
	}
	get clipNames() {
		return this.result.asset?.clips.map((c) => c.name) ?? [];
	}
	get values() {
		return this.result.asset?.values ?? {};
	}
	/** A copy of the built model, with the clips retargeted to it. */
	instance() {
		const src = this.result.root;
		const root = clone(src);
		if (!this.baked.length) return {
			root,
			clips: []
		};
		const a = [];
		const b = [];
		src.traverse((o) => a.push(o));
		root.traverse((o) => b.push(o));
		const map = /* @__PURE__ */ new Map();
		a.forEach((o, i) => map.set(o.uuid, b[i].uuid));
		return {
			root,
			clips: this.baked.map((c) => new THREE.AnimationClip(c.name, c.duration, c.tracks.map((t) => {
				const dot = t.name.indexOf(".");
				const id = map.get(t.name.slice(0, dot)) ?? t.name.slice(0, dot);
				return new t.constructor(`${id}${t.name.slice(dot)}`, t.times, t.values);
			})))
		};
	}
};
var AssetLibrary = class {
	source;
	/** The assets loaded before the game started (the ones scenes name), by assetKey. */
	entries = /* @__PURE__ */ new Map();
	/**
	* The assets loaded while a game ran (a script changed an Asset's src or params), by assetKey. A later change to one
	* loads faster; get() does not read them, so what a run can make at once does not depend on earlier runs.
	*/
	later = /* @__PURE__ */ new Map();
	/** Called when an asset was rebuilt (the dev page swaps it into the running game). */
	onReload = null;
	constructor(source) {
		this.source = source;
	}
	async build(src, params, mod) {
		const stem = src.replace(/\.asset\.m?js$/, "");
		const saved = await this.source.text(`${stem}.params.json`).catch(() => null);
		let fileParams = {};
		if (saved) try {
			const parsed = JSON.parse(saved);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) fileParams = parsed;
		} catch {}
		let defs = {};
		return new LoadedAsset(src, params, await loadSafe(async () => {
			const m = await mod();
			if (m.clips && typeof m.clips === "object") defs = m.clips;
			return m;
		}, {
			...fileParams,
			...params
		}), defs);
	}
	/** Loads every asset the game's scenes declared that is not loaded yet, in a fixed order. */
	async loadDeclared() {
		const keys = [...declared.keys()].filter((k) => !this.entries.has(k)).sort();
		for (const key of keys) {
			const d = declared.get(key);
			this.entries.set(key, await this.build(d.src, d.params, () => this.source.import(d.src)));
		}
	}
	get(src, params = {}) {
		const key = assetKey(src, params);
		const a = this.entries.get(key);
		if (!a) throw new Error(`the asset ${src} with params ${stable(params)} was not loaded before the game started: describe it with node(Asset, { src, params }) at the top level of a scene or script file, so it loads with the game`);
		return a;
	}
	/** True when the game loaded the asset with these params before it started: get() gives it. */
	has(src, params = {}) {
		return this.entries.has(assetKey(src, params));
	}
	/**
	* The asset with these params, loaded now if it is not loaded yet (a script changed an Asset's src or params). Call
	* it through a tracked load: it may resolve at once.
	*/
	async load(src, params = {}) {
		const key = assetKey(src, params);
		let a = this.entries.get(key) ?? this.later.get(key);
		if (!a) {
			const s = normalise(src);
			a = await this.build(s, params, () => this.source.import(s));
			this.later.set(key, a);
		}
		return a;
	}
	/** The asset as get() gives it, or as load() loaded it while a game ran: what a node shows, for the dev page's reload. */
	loaded(src, params = {}) {
		return this.later.get(assetKey(src, params)) ?? this.get(src, params);
	}
	/** Builds an asset again from its changed files, for every set of params it is used with. */
	async reload(src) {
		const s = normalise(src);
		let mod = null;
		for (const map of [this.entries, this.later]) for (const [key, a] of map) {
			if (a.src !== s) continue;
			mod ??= this.source.reimport(s);
			const m = mod;
			map.set(key, await this.build(a.src, a.params, () => m));
		}
		this.onReload?.(s);
	}
	/** Every loaded asset and its status. */
	statuses() {
		return [...this.entries.values(), ...this.later.values()].map((a) => {
			let triangles = 0;
			a.result.root.traverse((o) => {
				const g = o.geometry;
				if (o.isMesh && g) triangles += (g.index ? g.index.count : g.attributes.position?.count ?? 0) / 3;
			});
			return {
				src: a.src,
				params: a.params,
				status: a.status,
				problems: a.problems,
				type: a.result.asset?.header.type,
				name: a.result.asset?.header.name,
				clips: a.clipNames,
				triangles: Math.round(triangles)
			};
		});
	}
};
/**
* A skap asset in the scene: `node(Asset, { name: 'model', src: 'assets/knight.asset.js', params: { … } })`.
* `play('walk')` runs a clip through an AnimationMixer, `pose('open', t)` sets one at a time, `animationFinished`
* fires when a clip that does not loop ends. A broken asset shows as skap's red placeholder.
* `materials: { cloth: { shader: 'shaders/glow.shader.js', params } }` draws parts with shader assets: keys are part
* (mesh) names or material names of the asset, '*' every material.
*
* `src`, `params` (a new object or a change in place) and `shadows` can be changed while the game runs. The model is
* built again in the same tick when the game loaded that asset with those params at the start (a scene names it),
* else at the tick boundary after it loads: a tracked load, also when the page has it from an earlier run, so every
* run and its replay build it at the same tick.
*/
var Asset = class extends Node3D {
	/** The asset file, from the game folder. */
	src = "";
	params = {};
	/** Shader assets for the asset's materials, by part name, material name or '*'. */
	materials = {};
	/** The model casts and receives shadows. */
	shadows = true;
	/** The built model (a copy of the asset's root). */
	model = null;
	status = "broken";
	problems = [];
	/** The clip playing, or null. */
	current = null;
	/** Playback speed of clips. */
	speed = 1;
	_mixer = null;
	_actions = /* @__PURE__ */ new Map();
	_clipList = [];
	_loaded = null;
	_rest = null;
	/** The parts' own materials, while shaders replace them. */
	_originals = /* @__PURE__ */ new Map();
	/** The src and params of the model (as assetKey gives them), or of the one on its way. */
	_key = "";
	/** src, params and params' own keys and values as _tick last compared them; `deep` when a value is an object. */
	_seen = {
		src: "",
		params: null,
		values: [],
		deep: false
	};
	/** The shadows the model's meshes have. */
	_shadowsGiven = true;
	constructor() {
		super();
		this.type = "Asset";
	}
	static declare(props) {
		declareAsset(props.src, props.params);
		declareMaterialShaders(materialShaders(props.materials, this.name));
	}
	/** @internal */
	_enterTree() {
		if (this.model) return;
		if (!this.src) throw new Error(`${this._at ? this._at + ": " : ""}an Asset needs src, the asset file from the game folder ('assets/chest.asset.js')`);
		this.build(this.tree.host.assets.get(this.src, this.params));
	}
	build(a) {
		this._loaded = a;
		this._key = assetKey(a.src, a.params);
		this._seen.params = null;
		this._shadowsGiven = this.shadows;
		const { root, clips } = a.instance();
		if (this.shadows) root.traverse((o) => {
			if (o.isMesh) {
				o.castShadow = true;
				o.receiveShadow = true;
			}
		});
		this.model = root;
		this._originals.clear();
		if (a.status !== "broken") this.shade();
		this.status = a.status;
		this.problems = a.problems;
		this._clipList = clips;
		this._mixer = clips.length ? new THREE.AnimationMixer(root) : null;
		this._actions.clear();
		this._rest = null;
		if (this._mixer) this._mixer.addEventListener("finished", (e) => {
			const name = e.action.getClip().name;
			if (this.current === name) this.current = null;
			this.emit("animationFinished", name);
		});
		markPart(root);
		this.add(root);
		if (a.status === "broken" && this.tree) this.tree._warn(`asset ${this.src} is broken: ${a.problems.find((p) => p.level === "error")?.message ?? "see draum check"} (draum skap check ${this.src} shows why)`, this);
	}
	/** Draws the parts `materials` names with their shaders, built on each part's own material. */
	shade() {
		const m = materialShaders(this.materials, `${this._at ? this._at + ": " : ""}${this.constructor.name}`);
		if (!Object.keys(m).length && !this._originals.size) return;
		const lib = this.tree.host.shaders;
		const names = /* @__PURE__ */ new Set();
		this.model.traverse((o) => {
			const mesh = o;
			if (!mesh.isMesh) return;
			let own = this._originals.get(mesh);
			if (!own) this._originals.set(mesh, own = mesh.material);
			names.add(mesh.name);
			const one = (base) => {
				names.add(base.name);
				const use = shaderFor(m, mesh.name, base.name);
				return use ? lib.material(use.shader, use.params ?? {}, base, this) : base;
			};
			mesh.material = Array.isArray(own) ? own.map(one) : one(own);
		});
		warnUnmatched(m, names, this.src, this);
	}
	/** @internal for the dev page: a shader file changed */
	_usesShader(path) {
		return Object.values(materialShaders(this.materials, this.constructor.name)).some((u) => u.shader === path);
	}
	/** @internal builds the shaders again */
	_applyShaders() {
		if (this.model && this.status !== "broken") this.shade();
	}
	/**
	* @internal builds the model again, keeping the clip that was playing: from `a` (src or params changed), or from
	* the asset it shows (its files changed: the dev page reloaded it)
	*/
	_swap(a = this.tree.host.assets.loaded(this._loaded.src, this._loaded.params)) {
		const playing = this.current;
		if (this.model) this.remove(this.model);
		this._mixer?.stopAllAction();
		this.model = null;
		this.current = null;
		this.build(a);
		if (playing && this.clips.includes(playing)) this.play(playing);
	}
	/** The asset's clip names. */
	get clips() {
		return this._loaded?.clipNames ?? [];
	}
	/** The asset's header (type, name, tags…), when it built. */
	get header() {
		return this._loaded?.result.asset?.header ?? null;
	}
	/** The param values it was built with. */
	get values() {
		return this._loaded?.values ?? {};
	}
	/**
	* Plays a clip. Playing the clip that is already playing does nothing (pass restart to start it over). Clips the
	* asset marks `loop` repeat; others stop on their last pose and emit animationFinished.
	*/
	play(name, opts = {}) {
		if (!this._mixer) {
			if (this.status === "broken") return;
			throw new Error(`asset ${this.src} has no clips to play (it has: none)`);
		}
		if (this.current === name && !opts.restart) return;
		const clip = this._clipList.find((c) => c.name === name);
		if (!clip) throw new Error(`asset ${this.src} has no clip "${name}" (clips: ${this.clips.join(", ") || "none"})`);
		let action = this._actions.get(name);
		if (!action) {
			action = this._mixer.clipAction(clip);
			const loops = this._loaded?.clipDefs[name]?.loop === true;
			action.setLoop(loops ? THREE.LoopRepeat : THREE.LoopOnce, 1e400);
			action.clampWhenFinished = !loops;
			this._actions.set(name, action);
		}
		const fade = opts.fade ?? .15;
		const prev = this.current ? this._actions.get(this.current) : null;
		action.reset();
		action.timeScale = opts.speed ?? 1;
		action.play();
		if (prev && prev !== action && fade > 0) prev.crossFadeTo(action, fade, false);
		else if (prev && prev !== action) prev.stop();
		this.current = name;
	}
	/** Stops every clip; the model stays in its current pose. */
	stop() {
		this._mixer?.stopAllAction();
		this.current = null;
	}
	/** Sets the model to a clip at a time (seconds), from its rest pose, without the mixer. `pose(null)`: rest pose. */
	pose(name, t = 0) {
		if (!this.model || !this._loaded) return;
		this.stop();
		if (!this._rest) {
			this._rest = [];
			this.model.traverse((o) => this._rest.push({
				o,
				p: o.position.clone(),
				q: o.quaternion.clone(),
				s: o.scale.clone(),
				v: o.visible
			}));
		}
		for (const r of this._rest) {
			r.o.position.copy(r.p);
			r.o.quaternion.copy(r.q);
			r.o.scale.copy(r.s);
			r.o.visible = r.v;
		}
		if (name === null) return;
		const def = this._loaded.clipDefs[name];
		if (!def) throw new Error(`asset ${this.src} has no clip "${name}" (clips: ${this.clips.join(", ") || "none"})`);
		def.animate(this.model, Math.min(Math.max(t, 0), def.duration), this._loaded.values);
	}
	/** @internal */
	_tick(dt) {
		if (this.model) {
			if (!this._same()) {
				this._look();
				const key = assetKey(this.src, this.params);
				if (key !== this._key) this._change(key);
			}
			if (this.shadows !== this._shadowsGiven) {
				this._shadowsGiven = this.shadows;
				this.model?.traverse((o) => {
					if (o.isMesh) o.castShadow = o.receiveShadow = this.shadows;
				});
			}
		}
		if (this._mixer && this.current) this._mixer.update(dt * this.speed);
	}
	/**
	* True while src and params are what _tick last compared: the same src, the same params object with the same own
	* keys and values. A params value that is an object can change inside, so then the key is compared every tick.
	*/
	_same() {
		const seen = this._seen;
		const p = this.params;
		if (this.src !== seen.src || p !== seen.params || seen.deep) return false;
		const values = seen.values;
		let i = 0;
		for (const k in p) {
			if (values[i] !== k || values[i + 1] !== p[k]) return false;
			i += 2;
		}
		return i === values.length;
	}
	/** Notes src and params as they are now, for _same. */
	_look() {
		const values = [];
		let deep = false;
		for (const k in this.params) {
			const v = this.params[k];
			values.push(k, v);
			if (v !== null && typeof v === "object") deep = true;
		}
		this._seen = {
			src: this.src,
			params: this.params,
			values,
			deep
		};
	}
	/**
	* A script changed src or params: the model is built again, in this tick when the game loaded that asset before it
	* started, else when the tracked load delivers it.
	*/
	_change(key) {
		this._key = key;
		const lib = this.tree.host.assets;
		if (lib.has(this.src, this.params)) return this._swap(lib.get(this.src, this.params));
		const src = this.src;
		const params = structuredClone(this.params);
		io.track(`load of "${src}"`, this, () => lib.load(src, params)).then((a) => {
			if (this._key !== key) return;
			if (this.tree) this._swap(a);
			else {
				this._key = assetKey(this._loaded.src, this._loaded.params);
				this._seen.params = null;
			}
		}, (e) => this.tree?._error(e, this, `loading ${src}`));
	}
};
builtin(Asset);
// src/engine/multimesh.ts
var _w = new THREE.Vector3();
/** The per-instance arrays, made when the node enters the tree (count long, or count × 3), with what they hold. */
var ARRAYS = {
	positions: [Float32Array, "position (x, y, z per instance)"],
	rotations: [Float32Array, "rotation (Euler x, y, z in radians per instance)"],
	scales: [Float32Array, "scale (x, y, z per instance)"],
	colors: [Float32Array, "tint (r, g, b per instance)"],
	active: [Uint8Array, "shown flag (1 shown, 0 hidden)"],
	clip: [Int16Array, "clip index"],
	time: [Float32Array, "clip time"],
	speed: [Float32Array, "clip speed"]
};
/**
* Many copies of one skap asset, drawn with one draw call per material of the asset (Godot's MultiMeshInstance3D),
* for crowds, swarms, foliage and projectiles. Its data lives in typed arrays a script loops over and writes:
*
*   positions, rotations (Euler XYZ, radians), scales: 3 floats per instance (scales 1, 1, 1 at first)
*   colors: 3 floats per instance (a tint multiplied into the asset's colours; 1, 1, 1 at first)
*   active: 1 byte per instance (0 hides it; all 1 at first)
*   for skinned assets: clip (index into `clips`, −1 for the rest pose), time (seconds into the clip) and speed
*   (how fast time runs, 1 at first: 2 is double speed, 0 holds the frame, −1 plays it backwards)
*
* Every array is read again each frame (transforms, active, colors, clip and time) or tick (time advances by
* speed × dt), so writing an element is all it takes. The arrays are made when the node enters the tree, `count`
* long; `count` cannot change afterwards. Instances are culled one by one against the camera. They have no physics
* and no signals: use SpatialGrid for neighbours and plain nodes for the few things that need bodies.
*
* `materials` draws parts with shader assets, as for Asset: `{ steel: { shader: 'shaders/glow.shader.js' } }`.
*/
var MultiMesh3D = class extends Node3D {
	src = "";
	params = {};
	/** Shader assets for the asset's materials, by part name, material name or '*'. */
	materials = {};
	/** How many instances (the arrays' length). Read when the node enters the tree. */
	count = 100;
	shadows = true;
	/** Cull instances outside the camera one by one. */
	cull = true;
	/** How many frames per second skinned clips are sampled at (instances on the same frame share one pose). */
	fps = 30;
	positions = /* @__PURE__ */ new Float32Array(0);
	rotations = /* @__PURE__ */ new Float32Array(0);
	scales = /* @__PURE__ */ new Float32Array(0);
	colors = /* @__PURE__ */ new Float32Array(0);
	active = /* @__PURE__ */ new Uint8Array(0);
	clip = /* @__PURE__ */ new Int16Array(0);
	time = /* @__PURE__ */ new Float32Array(0);
	speed = /* @__PURE__ */ new Float32Array(0);
	status = "broken";
	/** The asset's clip names (the indices `clip` uses). */
	clips = [];
	/** Each clip's length in seconds, by clip index. */
	durations = [];
	/** Whether each clip loops (time wraps) or holds its last frame, by clip index. */
	loops = [];
	_meshes = [];
	/** Each instanced mesh's own material and the shaders for it, to build them again. */
	_shading = [];
	_loaded = null;
	_puppet = null;
	_rest = [];
	/** The colours the GPU has, to upload only the ones that changed. */
	_uploaded = /* @__PURE__ */ new Float32Array(0);
	_skinned = false;
	constructor() {
		super();
		this.type = "MultiMesh3D";
	}
	static declare(props) {
		declareAsset(props.src, props.params);
		declareMaterialShaders(materialShaders(props.materials, this.name));
	}
	/** Instances drawn last frame (after culling), summed over the asset's meshes. */
	get drawn() {
		let n = 0;
		for (const m of this._meshes) n = Math.max(n, m.count);
		return n;
	}
	/** @internal */
	_enterTree() {
		if (this._meshes.length) return;
		const where = `${this._at ? this._at + ": " : ""}${this.constructor.name}`;
		const n = this.count;
		if (!Number.isInteger(n) || n < 0) throw new Error(`${where}.count must be a whole number of instances, got ${n}`);
		for (const [k, [Type, what]] of Object.entries(ARRAYS)) {
			const v = this[k];
			if (!(v instanceof Type) || v.length !== 0) throw new Error(`${where}.${k} is MultiMesh3D's per-instance ${what}, a ${Type.name} it makes from count: give your field another name`);
		}
		this.positions = new Float32Array(n * 3);
		this.rotations = new Float32Array(n * 3);
		this.scales = new Float32Array(n * 3).fill(1);
		this.colors = new Float32Array(n * 3).fill(1);
		this.active = new Uint8Array(n).fill(1);
		this.clip = new Int16Array(n).fill(-1);
		this.time = new Float32Array(n);
		this.speed = new Float32Array(n).fill(1);
		this.build();
	}
	/** @internal the asset changed (the dev page): new meshes, the same instances */
	_swap() {
		for (const im of this._meshes) {
			im.removeFromParent();
			im.dispose();
		}
		this._meshes = [];
		this._shading = [];
		this._rest = [];
		const clipNames = this.clips;
		this.build();
		if (clipNames.join() !== this.clips.join()) {
			for (let i = 0; i < this.count; i++) if (this.clip[i] >= 0) this.clip[i] = this.clips.indexOf(clipNames[this.clip[i]]);
		}
	}
	build() {
		const n = this.count;
		this._skinned = false;
		const a = this.tree.host.assets.get(this.src, this.params);
		this._loaded = a;
		this.status = a.status;
		this.clips = a.clipNames;
		this.durations = this.clips.map((c) => a.clipDefs[c]?.duration ?? 1);
		this.loops = this.clips.map((c) => a.clipDefs[c]?.loop === true);
		const { root } = a.instance();
		this._puppet = root;
		root.updateMatrixWorld(true);
		root.traverse((o) => this._rest.push({
			o,
			p: o.position.clone(),
			q: o.quaternion.clone(),
			s: o.scale.clone()
		}));
		const renderer = this.tree.host.renderer;
		const shaders = a.status === "broken" ? {} : materialShaders(this.materials, `${this._at ? this._at + ": " : ""}${this.constructor.name}`);
		const groups = /* @__PURE__ */ new Map();
		const names = /* @__PURE__ */ new Set();
		root.traverse((o) => {
			const mesh = o;
			if (!mesh.isMesh || o.isSprite) return;
			const skinnedMesh = o.isSkinnedMesh ? o : null;
			const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
			geo.applyMatrix4(skinnedMesh ? skinnedMesh.bindMatrix : mesh.matrixWorld);
			const material = mesh.material;
			names.add(mesh.name);
			for (const m of [material].flat()) names.add(m.name);
			const uses = Array.isArray(material) ? material.map((m) => shaderFor(shaders, mesh.name, m.name)) : shaderFor(shaders, mesh.name, material.name);
			const key = Array.isArray(material) ? `mesh:${mesh.uuid}` : [
				materialKey(material),
				skinnedMesh ? skeletonKey(skinnedMesh.skeleton) : "rigid",
				attributesKey(geo),
				JSON.stringify(uses)
			].join("|");
			const g = groups.get(key);
			if (g) {
				g.geos.push(geo);
				g.names.push(mesh.name);
			} else groups.set(key, {
				material,
				skeleton: skinnedMesh?.skeleton ?? null,
				geos: [geo],
				names: [mesh.name],
				uses
			});
		});
		warnUnmatched(shaders, names, this.src, this);
		for (const g of groups.values()) {
			const geo = g.geos.length === 1 ? g.geos[0] : mergeGeometries(g.geos, false);
			if (!geo) throw new Error(`MultiMesh3D ${this.src}: cannot merge ${g.names.join(", ")}`);
			const im = new InstancedMesh2(geo, this.shaded(g.material, g.uses), {
				capacity: n,
				renderer: renderer ?? void 0
			});
			this._shading.push({
				im,
				base: g.material,
				uses: g.uses
			});
			im.name = `${g.names.length === 1 ? g.names[0] || "mesh" : `${g.names.length} parts`}-instances`;
			im.castShadow = this.shadows;
			im.receiveShadow = this.shadows;
			im.perObjectFrustumCulled = this.cull;
			if (g.skeleton) {
				im.initSkeleton(g.skeleton, false);
				im.bindMode = THREE.DetachedBindMode;
				this._skinned = true;
			}
			im.addInstances(n, () => void 0);
			this._meshes.push(im);
			markPart(im);
			this.add(im);
		}
		this._uploaded = new Float32Array(n * 3).fill(NaN);
		if (this._skinned && !this._ticking) {
			this.tree._ticks(this, true);
			this._ticking = true;
		}
	}
	_ticking = false;
	/** The material to draw a part with: its shader built on its own material, or that material. */
	shaded(base, uses) {
		const lib = this.tree.host.shaders;
		const one = (m, u) => u ? lib.material(u.shader, u.params ?? {}, m, this) : m;
		return Array.isArray(base) ? base.map((m, i) => one(m, uses[i])) : one(base, uses);
	}
	/** @internal for the dev page: a shader file changed */
	_usesShader(path) {
		return Object.values(materialShaders(this.materials, this.constructor.name)).some((u) => u.shader === path);
	}
	/** @internal builds the shaders again */
	_applyShaders() {
		for (const s of this._shading) s.im.material = this.shaded(s.base, s.uses);
	}
	/** @internal skinned clips advance with game time, each instance at its own speed */
	_tick(dt) {
		if (!this._skinned) return;
		const { clip, time, speed, durations, loops } = this;
		for (let i = 0; i < this.count; i++) {
			const c = clip[i];
			if (c < 0) continue;
			let t = time[i] + dt * speed[i];
			const d = durations[c];
			if (t > d) t = loops[c] ? t % d : d;
			else if (t < 0) t = loops[c] ? t % d + d : 0;
			time[i] = t;
		}
	}
	/** Puts instance i in a clip (by name), from time 0 or the time given. Its speed stays as it is. */
	play(i, name, t = 0) {
		const c = this.clips.indexOf(name);
		if (c < 0) throw new Error(`asset ${this.src} has no clip "${name}" (clips: ${this.clips.join(", ") || "none"})`);
		this.clip[i] = c;
		this.time[i] = t;
	}
	/**
	* Sets an instance's position, rotation (Euler XYZ, radians), scale (a number or x, y, z) and tint; each optional.
	* Position, rotation and scale are [x, y, z], { x, y, z } (a Vector3, an Euler, a node's position) or a typed array
	* of three; the tint is [r, g, b].
	*/
	set(i, o) {
		if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("MultiMesh3D.set(i, { position, rotation, scale, color })");
		if (!(i >= 0 && i < this.count)) throw new Error(`MultiMesh3D.set: instance ${i} is out of range (count ${this.count})`);
		const k = i * 3;
		const put = (a, x, y, z, what, got) => {
			if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) throw new Error(`MultiMesh3D.set: ${what} needs three finite numbers, got ${got()}`);
			a[k] = x;
			a[k + 1] = y;
			a[k + 2] = z;
		};
		const vector = (a, v, what) => {
			const w = ArrayBuffer.isView(v) && v.length === 3 ? _w.fromArray(v) : vec3(v, `MultiMesh3D.set: ${what}`, _w);
			put(a, w.x, w.y, w.z, what, () => `${w.x}, ${w.y}, ${w.z}`);
		};
		if (o.position) vector(this.positions, o.position, "position");
		if (o.rotation) vector(this.rotations, o.rotation, "rotation");
		if (typeof o.scale === "number") put(this.scales, o.scale, o.scale, o.scale, "scale", () => String(o.scale));
		else if (o.scale !== void 0) vector(this.scales, o.scale, "scale");
		const c = o.color;
		if (c) put(this.colors, c[0], c[1], c[2], "color", () => JSON.stringify(Array.from(c)));
	}
	_m = new THREE.Matrix4();
	_q = new THREE.Quaternion();
	_e = new THREE.Euler();
	_v = new THREE.Vector3();
	_s = new THREE.Vector3();
	_c = new THREE.Color();
	/** @internal uploads every instance's transform before the frame renders */
	_preRender() {
		const { positions: P, rotations: R, scales: S, active, _meshes: meshes } = this;
		const n = this.count;
		for (let i = 0; i < n; i++) {
			const on = active[i] !== 0;
			for (const im of meshes) im.setVisibilityAt(i, on);
			if (!on) continue;
			const k = i * 3;
			this._e.set(R[k], R[k + 1], R[k + 2]);
			this._q.setFromEuler(this._e);
			this._m.compose(this._v.set(P[k], P[k + 1], P[k + 2]), this._q, this._s.set(S[k], S[k + 1], S[k + 2]));
			for (const im of meshes) im.setMatrixAt(i, this._m);
		}
		const C = this.colors;
		const U = this._uploaded;
		for (let i = 0; i < n; i++) {
			const k = i * 3;
			const r = C[k], g = C[k + 1], b = C[k + 2];
			if (r === U[k] && g === U[k + 1] && b === U[k + 2]) continue;
			U[k] = r;
			U[k + 1] = g;
			U[k + 2] = b;
			this._c.setRGB(r, g, b);
			for (const im of meshes) im.setColorAt(i, this._c);
		}
		if (this._skinned) this.uploadBones();
	}
	/** Poses the puppet once per (clip, frame) in use and gives those bones to every instance on that frame. */
	uploadBones() {
		const groups = /* @__PURE__ */ new Map();
		const frameKey = (c, t) => c < 0 ? -1 : c * 1e5 + Math.round(t * this.fps);
		for (let i = 0; i < this.count; i++) {
			if (!this.active[i]) continue;
			const key = frameKey(this.clip[i], this.time[i]);
			const list = groups.get(key);
			if (list) list.push(i);
			else groups.set(key, [i]);
		}
		const puppet = this._puppet;
		const defs = this._loaded.clipDefs;
		const values = this._loaded.values;
		for (const [key, ids] of groups) {
			for (const r of this._rest) {
				r.o.position.copy(r.p);
				r.o.quaternion.copy(r.q);
				r.o.scale.copy(r.s);
			}
			if (key >= 0) {
				const c = Math.floor(key / 1e5);
				defs[this.clips[c]]?.animate(puppet, key % 1e5 / this.fps, values);
			}
			puppet.updateMatrixWorld(true);
			for (const im of this._meshes) {
				if (!im.skeleton) continue;
				const stride = im.skeleton.bones.length * 16;
				const data = im.boneTexture._data;
				im.setBonesAt(ids[0], false);
				const from = ids[0] * stride;
				for (let j = 1; j < ids.length; j++) {
					data.copyWithin(ids[j] * stride, from, from + stride);
					im.boneTexture.enqueueUpdate(ids[j]);
				}
			}
		}
	}
	/** The instance under a ray (the dev page's picking), or −1. */
	pick(ray) {
		const hits = [];
		for (const im of this._meshes) im.raycast(ray, hits);
		hits.sort((a, b) => a.distance - b.distance);
		return hits.length ? hits[0].instanceId ?? -1 : -1;
	}
	/** One instance's data, for the inspector and traces. */
	instance(i) {
		const k = i * 3;
		const r = (a) => [
			a[k],
			a[k + 1],
			a[k + 2]
		].map((x) => Math.round(x * 1e3) / 1e3);
		return {
			index: i,
			active: this.active[i] === 1,
			position: r(this.positions),
			rotation: r(this.rotations),
			scale: r(this.scales),
			color: r(this.colors),
			...this._skinned ? {
				clip: this.clip[i] >= 0 ? this.clips[this.clip[i]] : null,
				time: Math.round(this.time[i] * 1e3) / 1e3,
				speed: Math.round(this.speed[i] * 1e3) / 1e3
			} : {}
		};
	}
	/** How many instances are active. */
	activeCount() {
		let n = 0;
		for (let i = 0; i < this.count; i++) n += this.active[i];
		return n;
	}
};
builtin(MultiMesh3D);
/**
* A uniform grid over X and Z for neighbour queries among many things (the instances of a MultiMesh3D). Each tick:
* `clear()`, `insert(i, x, z)` every thing, then `query(x, z, r, fn)`. The first query after inserting sorts the
* items by cell (a counting sort over typed arrays; nothing is allocated once the arrays have grown). The cells are
* a table over the items' bounds when that is small (up to about four cells per item) and hashed into about two
* buckets per item when it is not, so a straggler far away does not slow the queries in a crowd.
*
*   grid.query(x, z, 2, (j, d2) => { … })  // every j within 2 m of (x, z), d2 its squared distance; return false to stop
*
* A query includes the item at (x, z) itself when it was inserted (d2 = 0). Results come in the same order every
* run for the same inserts, so games stay repeatable. Pick cellSize near the radius you query with.
*/
var SpatialGrid = class {
	cellSize;
	/** Inserted items, in insertion order. */
	ids = /* @__PURE__ */ new Int32Array(64);
	xs = /* @__PURE__ */ new Float64Array(64);
	zs = /* @__PURE__ */ new Float64Array(64);
	n = 0;
	/** Per item: its cell and that cell's bucket (scratch for the sort). */
	cxs = /* @__PURE__ */ new Float64Array(64);
	czs = /* @__PURE__ */ new Float64Array(64);
	buckets = /* @__PURE__ */ new Int32Array(64);
	/** The same items sorted by bucket, insertion order within one, with their cells. */
	sIds = /* @__PURE__ */ new Int32Array(64);
	sXs = /* @__PURE__ */ new Float64Array(64);
	sZs = /* @__PURE__ */ new Float64Array(64);
	sCx = /* @__PURE__ */ new Float64Array(64);
	sCz = /* @__PURE__ */ new Float64Array(64);
	/** Bucket b holds sorted items starts[b] … starts[b + 1] − 1. */
	starts = /* @__PURE__ */ new Int32Array(65);
	cursor = /* @__PURE__ */ new Int32Array(64);
	sorted = true;
	/** The cells the items are in span minCx … maxCx and minCz … maxCz. */
	minCx = 0;
	maxCx = 0;
	minCz = 0;
	maxCz = 0;
	/** A table over those cells, row by row (z, then x), so the cells of one row are one run; width 0: hashed cells. */
	width = 0;
	height = 0;
	/** Buckets − 1 when hashed (a power of two). */
	mask = 0;
	inv;
	constructor(cellSize = 2) {
		this.cellSize = cellSize;
		if (!(cellSize > 0 && Number.isFinite(cellSize))) throw new Error(`SpatialGrid(cellSize): cellSize must be a number of metres above 0, got ${cellSize}`);
		this.inv = 1 / cellSize;
	}
	/** How many items were inserted since clear() (positions that are not finite numbers are left out: no query finds them). */
	get size() {
		return this.n;
	}
	clear() {
		this.n = 0;
		this.sorted = false;
	}
	insert(index, x, z) {
		if (!Number.isFinite(x) || !Number.isFinite(z)) return;
		if (this.n === this.ids.length) this.grow();
		const k = this.n++;
		this.ids[k] = index;
		this.xs[k] = x;
		this.zs[k] = z;
		this.sorted = false;
	}
	/**
	* Calls fn(index, distanceSquared) for every inserted item within r of (x, z) (distance ≤ r), in no particular
	* order but the same one every run. fn returning false stops the query. Returns how many items fn was called with.
	*/
	query(x, z, r, fn) {
		if (!this.sorted) this.sort();
		if (this.n === 0 || !(r >= 0)) return 0;
		const width = this.width;
		if (!width) return this.queryHashed(x, z, r, fn);
		const { inv, starts, sIds, sXs, sZs } = this;
		let x0 = Math.floor((x - r) * inv) - this.minCx;
		let x1 = Math.floor((x + r) * inv) - this.minCx;
		let z0 = Math.floor((z - r) * inv) - this.minCz;
		let z1 = Math.floor((z + r) * inv) - this.minCz;
		if (x0 < 0) x0 = 0;
		if (x1 > width - 1) x1 = width - 1;
		if (z0 < 0) z0 = 0;
		if (z1 > this.height - 1) z1 = this.height - 1;
		if (!(x0 <= x1 && z0 <= z1)) return 0;
		const r2 = r * r;
		let found = 0;
		for (let cz = z0; cz <= z1; cz++) {
			const row = cz * width;
			for (let k = starts[row + x0], end = starts[row + x1 + 1]; k < end; k++) {
				const dx = sXs[k] - x;
				const dz = sZs[k] - z;
				const d2 = dx * dx + dz * dz;
				if (d2 <= r2) {
					found++;
					if (fn(sIds[k], d2) === false) return found;
				}
			}
		}
		return found;
	}
	/** query() when the cells are hashed. */
	queryHashed(x, z, r, fn) {
		const { n, inv, minCx, maxCx, minCz, maxCz, mask, starts, sIds, sXs, sZs, sCx, sCz } = this;
		let x0 = Math.floor((x - r) * inv);
		let x1 = Math.floor((x + r) * inv);
		let z0 = Math.floor((z - r) * inv);
		let z1 = Math.floor((z + r) * inv);
		if (x0 < minCx) x0 = minCx;
		if (x1 > maxCx) x1 = maxCx;
		if (z0 < minCz) z0 = minCz;
		if (z1 > maxCz) z1 = maxCz;
		if (!(x0 <= x1 && z0 <= z1)) return 0;
		const r2 = r * r;
		let found = 0;
		if ((x1 - x0 + 1) * (z1 - z0 + 1) > n) {
			for (let k = 0; k < n; k++) {
				const dx = sXs[k] - x;
				const dz = sZs[k] - z;
				const d2 = dx * dx + dz * dz;
				if (d2 <= r2) {
					found++;
					if (fn(sIds[k], d2) === false) return found;
				}
			}
			return found;
		}
		for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
			const b = bucketOf(cx, cz, mask);
			for (let k = starts[b], end = starts[b + 1]; k < end; k++) {
				if (sCx[k] !== cx || sCz[k] !== cz) continue;
				const dx = sXs[k] - x;
				const dz = sZs[k] - z;
				const d2 = dx * dx + dz * dz;
				if (d2 <= r2) {
					found++;
					if (fn(sIds[k], d2) === false) return found;
				}
			}
		}
		return found;
	}
	/** Counting sort of the items into buckets by cell (stable: insertion order within a bucket). */
	sort() {
		this.sorted = true;
		const { n, xs, zs, inv, buckets } = this;
		if (n === 0) return;
		let minX = xs[0], maxX = xs[0], minZ = zs[0], maxZ = zs[0];
		for (let k = 1; k < n; k++) {
			const x = xs[k], z = zs[k];
			if (x < minX) minX = x;
			else if (x > maxX) maxX = x;
			if (z < minZ) minZ = z;
			else if (z > maxZ) maxZ = z;
		}
		const minCx = this.minCx = Math.floor(minX * inv);
		const minCz = this.minCz = Math.floor(minZ * inv);
		this.maxCx = Math.floor(maxX * inv);
		this.maxCz = Math.floor(maxZ * inv);
		const width = this.maxCx - minCx + 1;
		const height = this.maxCz - minCz + 1;
		const cells = width * height;
		const table = cells <= Math.max(1024, 4 * n);
		let size = cells;
		if (table) {
			this.width = width;
			this.height = height;
		} else {
			this.width = 0;
			size = 64;
			while (size < 2 * n) size *= 2;
			this.mask = size - 1;
		}
		if (this.starts.length < size + 1) {
			this.starts = new Int32Array(size + 1);
			this.cursor = new Int32Array(size);
		}
		const { starts, cursor, ids, sIds, sXs, sZs } = this;
		starts.fill(0, 0, size + 1);
		if (table) for (let k = 0; k < n; k++) {
			const b = (Math.floor(zs[k] * inv) - minCz) * width + (Math.floor(xs[k] * inv) - minCx);
			buckets[k] = b;
			starts[b + 1]++;
		}
		else {
			const { cxs, czs, mask } = this;
			for (let k = 0; k < n; k++) {
				const cx = Math.floor(xs[k] * inv);
				const cz = Math.floor(zs[k] * inv);
				cxs[k] = cx;
				czs[k] = cz;
				const b = bucketOf(cx, cz, mask);
				buckets[k] = b;
				starts[b + 1]++;
			}
		}
		for (let b = 0; b < size; b++) starts[b + 1] += starts[b];
		cursor.set(starts.subarray(0, size));
		if (table) {
			for (let k = 0; k < n; k++) {
				const j = cursor[buckets[k]]++;
				sIds[j] = ids[k];
				sXs[j] = xs[k];
				sZs[j] = zs[k];
			}
			return;
		}
		const { cxs, czs, sCx, sCz } = this;
		for (let k = 0; k < n; k++) {
			const j = cursor[buckets[k]]++;
			sIds[j] = ids[k];
			sXs[j] = xs[k];
			sZs[j] = zs[k];
			sCx[j] = cxs[k];
			sCz[j] = czs[k];
		}
	}
	grow() {
		const size = this.ids.length * 2;
		const ids = new Int32Array(size);
		const xs = new Float64Array(size);
		const zs = new Float64Array(size);
		ids.set(this.ids);
		xs.set(this.xs);
		zs.set(this.zs);
		this.ids = ids;
		this.xs = xs;
		this.zs = zs;
		this.cxs = new Float64Array(size);
		this.czs = new Float64Array(size);
		this.buckets = new Int32Array(size);
		this.sIds = new Int32Array(size);
		this.sXs = new Float64Array(size);
		this.sZs = new Float64Array(size);
		this.sCx = new Float64Array(size);
		this.sCz = new Float64Array(size);
	}
};
/** The bucket of cell (cx, cz) when the cells are hashed: its coordinates mixed, so neighbouring cells spread out. */
function bucketOf(cx, cz, mask) {
	let h = Math.imul(cx | 0, 0x9e3779b1) ^ Math.imul(cz | 0, 0x85ebca6b);
	h ^= h >>> 15;
	h = Math.imul(h, 739982445);
	h ^= h >>> 12;
	return h & mask;
}
/** Materials that draw the same get the same key: same kind, same settings, same textures. */
function materialKey(m) {
	const parts = [m.type];
	for (const [k, v] of Object.entries(m)) {
		if (k === "uuid" || k === "name" || k === "id" || k === "version" || k === "userData" || k.startsWith("_")) continue;
		if (v instanceof THREE.Texture) parts.push(`${k}=${v.uuid}`);
		else if (v instanceof THREE.Color) parts.push(`${k}=${v.getHexString()}`);
		else if (v instanceof THREE.Vector2 || v instanceof THREE.Vector3 || v instanceof THREE.Euler) parts.push(`${k}=${v.toArray().join(",")}`);
		else if (v === null || typeof v !== "object" && typeof v !== "function") parts.push(`${k}=${v}`);
	}
	return parts.join(";");
}
function skeletonKey(s) {
	return s.bones.map((b) => b.uuid).join(",") + ":" + s.boneInverses.map((m) => m.elements.map((x) => x.toFixed(5)).join(",")).join(";");
}
function attributesKey(g) {
	return Object.entries(g.attributes).map(([k, a]) => `${k}${a.itemSize}`).sort().join(",") + (Object.keys(g.morphAttributes).length ? "+morph" : "");
}
// src/engine/effects.ts
/** The ScreenEffects in each tree, in the order they entered it. */
var inTree = /* @__PURE__ */ new WeakMap();
/** The keys below are own, enumerable accessors (they list and inspect like the fields of other nodes). */
var EFFECT_KEYS = ["shader", "params"];
/**
* A pass over the whole frame, from a screen shader: `node(ScreenEffect, { shader: 'shaders/vignette.shader.js',
* params: { strength: 0.6 }, order: 1 })`. The visible ScreenEffects in the tree run lowest `order` first, each on the
* frame the one before made; with none, the frame draws as usual. Hide one (`visible = false`) to turn it off.
* Assigning `shader` or `params` rebuilds it.
*/
var ScreenEffect = class extends Node3D {
	/** Effects run lowest order first (the same order: the one that entered the tree first). */
	order = 0;
	_shader = null;
	_params = {};
	_built = null;
	_placeholder = null;
	constructor() {
		super();
		this.type = "ScreenEffect";
		for (const k of EFFECT_KEYS) ownAccessor(this, k);
	}
	/** Loads the shader it names with the game. */
	static declare(props) {
		declareShader(shaderPath(props.shader, `${this.name}.shader`));
		shaderParams(props.params, `${this.name}.params`);
	}
	/** The screen shader ('shaders/vignette.shader.js'). */
	get shader() {
		return this._shader;
	}
	set shader(value) {
		this._shader = shaderPath(value, `${this.where()}.shader`);
		if (this.tree) this.build();
	}
	/** The shader's params, over its defaults and its params.json. Assign a new object to change them. */
	get params() {
		return this._params;
	}
	set params(value) {
		this._params = shaderParams(value, `${this.where()}.params`);
		if (this.tree) this.build();
	}
	where() {
		return `${this._at ? this._at + ": " : ""}${this.constructor.name}`;
	}
	build() {
		if (!this._shader) throw new Error(`${this.where()} needs shader: 'shaders/vignette.shader.js' (a shader of kind 'screen')`);
		const { built, placeholder } = this.tree.host.shaders.pass(this._shader, this._params, this);
		this._built = built;
		this._placeholder = placeholder;
	}
	/** @internal the pass it draws with: its shader's, or the placeholder when that is broken */
	_pass() {
		const b = this._built;
		return b?.pass && !b.broken ? b.pass : this._placeholder;
	}
	/** @internal */
	_enterTree() {
		for (const k of EFFECT_KEYS) {
			const d = Object.getOwnPropertyDescriptor(this, k);
			if (d && "value" in d) {
				const rec = this;
				delete rec[k];
				ownAccessor(this, k);
				rec[k] = d.value;
			}
		}
		const tree = this.tree;
		let set = inTree.get(tree);
		if (!set) inTree.set(tree, set = /* @__PURE__ */ new Set());
		set.add(this);
		this.build();
	}
	/** @internal */
	_exitTree() {
		if (this.tree) inTree.get(this.tree)?.delete(this);
	}
	/** @internal for the dev page: a shader file changed */
	_usesShader(path) {
		return this._shader === path;
	}
	/** @internal builds the shader again */
	_applyShaders() {
		if (this.tree) this.build();
	}
};
builtin(ScreenEffect);
function ownAccessor(n, key) {
	const d = Object.getOwnPropertyDescriptor(ScreenEffect.prototype, key);
	Object.defineProperty(n, key, {
		get: d.get,
		set: d.set,
		enumerable: true,
		configurable: true
	});
}
function shown(n) {
	for (let o = n; o; o = o.parent) if (!o.visible) return false;
	return true;
}
/** The passes of the tree's visible ScreenEffects, lowest order first; empty when there are none. */
function screenPasses(tree) {
	const set = inTree.get(tree);
	if (!set?.size) return [];
	return [...set].filter(shown).sort((a, b) => a.order - b.order).map((e) => e._pass());
}
/**
* Draws a frame through screen passes: the scene into a render target, each pass on the one before, the last to the
* canvas (three's EffectComposer). The scene is drawn into the target as it would be on the canvas, tone mapped and
* in the output colour space, each material as it says (an sRGB background is not tone mapped): three does that for
* a target it treats as the display (isXRRenderTarget, as WebXRManager sets it). So a frame with effects looks like
* one without, and each pass works on the colours as they show; there is no OutputPass, which would tone map the
* whole frame a second time.
*/
var EffectStack = class {
	renderer;
	composer;
	scenePass = new RenderPass(new THREE.Scene(), new THREE.Camera());
	size = new THREE.Vector2();
	constructor(renderer) {
		this.renderer = renderer;
		this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, {
			type: THREE.HalfFloatType,
			samples: 4
		}));
		this.composer.setPixelRatio(1);
		for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
			t.texture.colorSpace = renderer.outputColorSpace;
			t.isXRRenderTarget = true;
		}
	}
	/** Draws the scene through the passes, counting every pass's draw calls in renderer.info. */
	render(scene, camera, passes) {
		const r = this.renderer;
		r.getDrawingBufferSize(this.size);
		const t = this.composer.renderTarget1;
		if (t.width !== this.size.x || t.height !== this.size.y) this.composer.setSize(this.size.x, this.size.y);
		this.scenePass.scene = scene;
		this.scenePass.camera = camera;
		this.composer.passes = [this.scenePass, ...passes];
		const autoReset = r.info.autoReset;
		r.info.autoReset = false;
		r.info.reset();
		try {
			this.composer.render(0);
		} finally {
			r.info.autoReset = autoReset;
		}
	}
};
// src/engine/audio.ts
var AudioOut = class {
	sounds;
	source;
	live;
	buffers = /* @__PURE__ */ new Map();
	ctx = null;
	listener = null;
	/** @internal the sounds playing from a node, whose panners follow their nodes (see follow). */
	_sounds = [];
	/** Master volume, 0 to 1. */
	volume = 1;
	constructor(sounds, source, live) {
		this.sounds = sounds;
		this.source = source;
		this.live = live;
		if (live) {
			this.listener = new THREE.AudioListener();
			this.ctx = this.listener.context;
		}
	}
	/** Checks the table; returns problems. */
	static check(sounds) {
		if (sounds === void 0) return [];
		if (!sounds || typeof sounds !== "object" || Array.isArray(sounds)) return ["sounds must be an object of { name: [ZzFX parameters] or 'file.ogg' }"];
		const out = [];
		for (const [k, v] of Object.entries(sounds)) {
			if (typeof v === "string") continue;
			if (!Array.isArray(v) || v.some((x) => x !== void 0 && x !== null && typeof x !== "number")) out.push(`sounds.${k}: ZzFX parameters (a list of numbers) or a file path`);
		}
		return out;
	}
	/** Builds the ZzFX sounds and loads the files (live play only). */
	async prepare() {
		if (!this.ctx) return;
		for (const [name, def] of Object.entries(this.sounds)) try {
			if (typeof def === "string") {
				const r = await natives.fetch(this.source.url(def));
				if (!r.ok) throw new Error(`cannot load ${def} (${r.status})`);
				this.buffers.set(name, await this.ctx.decodeAudioData(await r.arrayBuffer()));
			} else {
				const samples = withNativeRandom(() => ZZFX.buildSamples(...def));
				const buf = this.ctx.createBuffer(1, Math.max(1, samples.length), ZZFX.sampleRate);
				buf.getChannelData(0).set(samples);
				this.buffers.set(name, buf);
			}
		} catch (e) {
			console.warn(`sound "${name}": ${e.message}`);
		}
	}
	/** Starts sound after the person's first click or key (browsers keep audio off until then). */
	unlock() {
		if (this.ctx && this.ctx.state !== "running") this.ctx.resume();
	}
	has(name) {
		return name in this.sounds;
	}
	/**
	* Plays a sound (live play only; the tree warns about names game.js does not have). `at` places it at a world point;
	* `follow` places it at a node, and it moves with the node while it plays.
	*/
	play(name, opts = {}) {
		const ctx = this.ctx;
		const buf = this.buffers.get(name);
		if (!ctx || !buf || !this.listener || ctx.state !== "running") return null;
		const src = ctx.createBufferSource();
		src.buffer = buf;
		src.playbackRate.value = opts.pitch ?? 1;
		src.loop = opts.loop ?? false;
		const gain = ctx.createGain();
		gain.gain.value = (opts.volume ?? 1) * this.volume;
		let out = gain;
		if (opts.at || opts.follow) {
			const pan = ctx.createPanner();
			pan.panningModel = "HRTF";
			pan.distanceModel = "inverse";
			pan.refDistance = 4;
			if (opts.follow) {
				const sound = {
					pan,
					node: opts.follow
				};
				this._sounds.push(sound);
				place(sound);
				natives.listen(src, "ended", () => this._sounds.splice(this._sounds.indexOf(sound), 1));
			} else setPan(pan, opts.at);
			gain.connect(pan);
			out = pan;
		}
		out.connect(this.listener.getInput());
		src.connect(gain);
		src.start();
		return src;
	}
	/**
	* Called each frame with the camera that draws: the listener goes where that camera is and faces where it faces,
	* and a sound playing from a node goes where its node is. So sound pans and fades as the camera and the nodes move.
	*/
	follow(cam) {
		const l = this.listener;
		if (!l) return;
		cam.updateWorldMatrix(true, false);
		cam.matrixWorld.decompose(l.position, l.quaternion, l.scale);
		l.updateMatrixWorld(true);
		for (const s of this._sounds) place(s);
	}
};
var _pos = new THREE.Vector3();
function setPan(pan, p) {
	pan.positionX.value = p.x;
	pan.positionY.value = p.y;
	pan.positionZ.value = p.z;
}
/** Puts a node's sound where the node is now. */
function place(s) {
	s.node.updateWorldMatrix(true, false);
	setPan(s.pan, _pos.setFromMatrixPosition(s.node.matrixWorld));
}
/** A sound that plays from its node's position (Godot's AudioStreamPlayer3D). `stream` names a sound in game.js. */
var AudioStreamPlayer3D = class extends Node3D {
	stream = "";
	volume = 1;
	pitch = 1;
	loop = false;
	autoplay = false;
	/** Positional: louder when the camera is near. */
	positional = true;
	playing = false;
	_node = null;
	constructor() {
		super();
		this.type = "AudioStreamPlayer3D";
	}
	/** @internal */
	_setup() {
		if (this.autoplay) this.play();
	}
	play() {
		const tree = this.tree;
		if (!tree) return;
		this.stop();
		if (!tree._soundKnown(this.stream, this)) return;
		this.playing = true;
		tree.trace.add({
			tick: tree.tick,
			t: tree.time,
			kind: "sound",
			name: this.stream,
			node: this.name || this.type
		});
		this._node = tree.host.audio.play(this.stream, {
			volume: this.volume,
			pitch: this.pitch,
			loop: this.loop,
			follow: this.positional ? this : void 0
		});
		if (this._node) this._node.onended = () => this.playing = false;
		else if (!this.loop) this.playing = false;
	}
	stop() {
		this._node?.stop();
		this._node = null;
		this.playing = false;
	}
	/** @internal */
	_exitTree() {
		this.stop();
	}
};
builtin(AudioStreamPlayer3D);
// src/engine/harness/devices.ts
var states = /* @__PURE__ */ new WeakMap();
function stateOf(tree) {
	let st = states.get(tree);
	if (!st) {
		st = {
			x: .5,
			y: .5,
			dx: 0,
			dy: 0,
			wheelX: 0,
			detail: 1,
			mods: -1,
			keys: /* @__PURE__ */ new Set(),
			buttons: 0,
			quiet: false,
			over: null,
			downAt: null,
			clickAt: null,
			pending: null,
			capture: null,
			locked: null,
			lockTarget: null,
			sent: {
				tick: -1,
				n: 0
			},
			armed: false
		};
		states.set(tree, st);
	}
	return st;
}
/** The buttons-mask bit of a button (0 left, 1 middle, 2 right, 3 back, 4 forward). */
var BIT = [
	1,
	4,
	2,
	8,
	16
];
/** The binding of a button. */
var BINDING = [
	"mouse:left",
	"mouse:middle",
	"mouse:right"
];
var round4 = (v) => Math.round(v * 1e4) / 1e4;
function stage() {
	return getEngine().stage;
}
/** A replay of a recording made with the harness, up to its last tick: its device entries are all there. */
function replaying(tree) {
	const p = getEngine().loadPolicy;
	return p.kind === "recorded" && tree.tick <= (p.until ?? 1e400);
}
var MODIFIERS = [
	"Shift",
	"Control",
	"Alt",
	"Meta"
];
/** The modifier flags the held keys give: 1 Shift, 2 Control, 4 Alt, 8 Meta. */
function heldMods(st) {
	return MODIFIERS.reduce((m, k, i) => st.keys.has(`${k}Left`) || st.keys.has(`${k}Right`) ? m | 1 << i : m, 0);
}
/** The modifier flags of an event. */
function eventMods(e) {
	return (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0);
}
function modifiers(m) {
	return {
		shiftKey: (m & 1) !== 0,
		ctrlKey: (m & 2) !== 0,
		altKey: (m & 4) !== 0,
		metaKey: (m & 8) !== 0
	};
}
function key(tree, st, code, v, presses) {
	if (v > 0) st.keys.add(code);
	else st.keys.delete(code);
	presses?.press(code, v > 0);
	const mods = modifiers(heldMods(st));
	const { key, keyCode } = usKey(code, mods.shiftKey);
	const init = {
		code,
		key,
		keyCode,
		which: keyCode,
		repeat: v === 2,
		...mods,
		bubbles: true,
		cancelable: true,
		composed: true,
		view: window
	};
	const ev = new KeyboardEvent(v > 0 ? "keydown" : "keyup", init);
	(document.activeElement ?? document.body).dispatchEvent(ev);
	if (v === 0 || ev.defaultPrevented || mods.ctrlKey || mods.metaKey || !(key.length === 1 || key === "Enter")) return;
	if (Object.values(tree.input.map).some((list) => list.includes(code))) return;
	const char = key === "Enter" ? 13 : key.charCodeAt(0);
	(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keypress", {
		...init,
		keyCode: char,
		which: char,
		charCode: char
	}));
}
/** Where the pointer is in this page, and the element there. */
function pointerAt(st) {
	const r = stage().getBoundingClientRect();
	const clientX = Math.round(r.left + st.x * r.width);
	const clientY = Math.round(r.top + st.y * r.height);
	return {
		hit: document.elementFromPoint(clientX, clientY) ?? document.body,
		clientX,
		clientY
	};
}
/** The init of events at the pointer. `detail` is the click count of a mouse event (pointer events have 0). */
function mouseInit(st, button, movement = false, detail = 0) {
	const { hit, clientX, clientY } = pointerAt(st);
	const init = {
		clientX,
		clientY,
		screenX: clientX,
		screenY: clientY,
		button,
		buttons: st.buttons,
		movementX: movement ? st.dx : 0,
		movementY: movement ? st.dy : 0,
		...modifiers(st.mods >= 0 ? st.mods : heldMods(st)),
		bubbles: true,
		cancelable: true,
		composed: true,
		view: window
	};
	return {
		hit,
		init: {
			...init,
			detail
		},
		pointer: {
			...init,
			pointerId: 1,
			pointerType: "mouse",
			isPrimary: true
		}
	};
}
/** An element and the nodes it is in, up to the document. */
function chain(el) {
	const out = [];
	for (let n = el; n; n = n.parentNode) out.push(n);
	return out;
}
/**
* The pointer comes onto an element: pointerout and pointerleave for the one it was on, pointerover and pointerenter
* for this one, then the same as mouse events, as a browser sends them before the pointer event there.
*/
function overTo(st, el, { init, pointer }) {
	if (el === st.over) return;
	const from = st.over?.isConnected ? st.over : null;
	st.over = el;
	const leave = from ? chain(from).filter((n) => !n.contains(el)) : [];
	const enter = chain(el).filter((n) => !from || !n.contains(from)).reverse();
	const plain = {
		...init,
		detail: 0
	};
	for (const [kind, make] of [["pointer", (type, o) => new PointerEvent(type, {
		...pointer,
		...o
	})], ["mouse", (type, o) => new MouseEvent(type, {
		...plain,
		...o
	})]]) {
		from?.dispatchEvent(make(`${kind}out`, { relatedTarget: el }));
		for (const n of leave) n.dispatchEvent(make(`${kind}leave`, {
			bubbles: false,
			cancelable: false,
			relatedTarget: el
		}));
		el.dispatchEvent(make(`${kind}over`, { relatedTarget: from }));
		for (const n of enter) n.dispatchEvent(make(`${kind}enter`, {
			bubbles: false,
			cancelable: false,
			relatedTarget: from
		}));
	}
}
/** A capture the game asked for takes effect at the next pointer event: lostpointercapture, then gotpointercapture. */
function takeCapture(st, { pointer }) {
	if (st.pending === st.capture) return;
	const lost = st.capture;
	st.capture = st.pending;
	lost?.dispatchEvent(new PointerEvent("lostpointercapture", {
		...pointer,
		cancelable: false
	}));
	st.capture?.dispatchEvent(new PointerEvent("gotpointercapture", {
		...pointer,
		cancelable: false
	}));
}
/** The nearest element both are in: where a click goes when the press and the release were on different elements. */
function common(a, b) {
	for (let n = a; n; n = n.parentElement) if (n.contains(b)) return n;
	return b;
}
/**
* What a mousedown does to the actions, as DeviceInput decides it live: on a [data-action] element it taps that action,
* elsewhere in the stage it holds the button.
*/
function pressed(presses, target, button) {
	if (!stage().contains(target)) return;
	const action = target.closest("[data-action]")?.dataset.action;
	if (action) presses.tap(action);
	else if (BINDING[button]) presses.press(BINDING[button], true);
}
/**
* A pointer event, then its mouse event (unless a cancelled pointerdown keeps mouse events out). They go to the
* element that has the pointer captured, else to the one under the pointer.
*/
function pointer(st, type, compat, button, presses, movement = false) {
	const at = mouseInit(st, button, movement, compat === "mousemove" ? 0 : st.detail);
	takeCapture(st, at);
	const target = st.capture ?? at.hit;
	overTo(st, target, at);
	const p = new PointerEvent(type, at.pointer);
	target.dispatchEvent(p);
	if (type === "pointerdown" && p.defaultPrevented) st.quiet = true;
	if (!st.quiet) {
		target.dispatchEvent(new MouseEvent(compat, {
			...at.init,
			button: Math.max(0, button)
		}));
		if (presses && compat === "mousedown") pressed(presses, target, button);
		else if (presses && compat === "mouseup" && BINDING[button]) presses.press(BINDING[button], false);
	}
	if (compat === "mousedown") st.downAt = target;
	if (compat === "mouseup") {
		st.clickAt = st.capture ?? common(st.downAt, target);
		if (!st.buttons) {
			st.pending = null;
			takeCapture(st, at);
		}
		if (button !== 0) {
			st.clickAt.dispatchEvent(new PointerEvent("auxclick", {
				...at.pointer,
				detail: st.detail
			}));
			overTo(st, at.hit, at);
		}
	}
	if (!st.buttons) st.quiet = false;
}
/** The virtual pointer lock: the entries of scripted input and replays turn it on and off, in every page. */
function lock(tree, st, on) {
	const el = on ? st.lockTarget ?? tree.canvas : null;
	if (el === st.locked) return;
	st.locked = el;
	document.dispatchEvent(new Event("pointerlockchange", { bubbles: true }));
}
/** Dispatches one entry as DOM events, as the device would have. */
function dispatch(tree, st, [, name, v], presses) {
	if (name.startsWith("key:")) return key(tree, st, name.slice(4), v, presses);
	switch (name) {
		case "pointer:x":
			st.x = v;
			return;
		case "pointer:y":
			st.y = v;
			return;
		case "pointer:dx":
			st.dx = v;
			return;
		case "pointer:dy":
			st.dy = v;
			return;
		case "pointer:detail":
			st.detail = v;
			return;
		case "pointer:mods":
			st.mods = v;
			return;
		case "wheel:x":
			st.wheelX = v;
			return;
		case "pointer:lock": return lock(tree, st, v > 0);
	}
	pointerEvent(st, name, v, presses);
	st.mods = -1;
}
/** The entries that dispatch a pointer, mouse or wheel event. */
function pointerEvent(st, name, v, presses) {
	switch (name) {
		case "pointer:move":
			pointer(st, "pointermove", "mousemove", -1, presses, true);
			st.dx = st.dy = 0;
			return;
		case "pointer:down": {
			const others = st.buttons;
			st.buttons |= BIT[v] ?? 0;
			return pointer(st, others ? "pointermove" : "pointerdown", "mousedown", v, presses);
		}
		case "pointer:up":
			st.buttons &= ~(BIT[v] ?? 0);
			return pointer(st, st.buttons ? "pointermove" : "pointerup", "mouseup", v, presses);
		case "pointer:click": {
			const at = mouseInit(st, v);
			(st.detail === 0 ? at.hit : st.clickAt ?? at.hit).dispatchEvent(new PointerEvent("click", {
				...at.pointer,
				detail: st.detail
			}));
			if (st.detail > 0) overTo(st, at.hit, at);
			return;
		}
		case "pointer:contextmenu": {
			const at = mouseInit(st, v);
			(st.capture ?? at.hit).dispatchEvent(new PointerEvent("contextmenu", at.pointer));
			return;
		}
		case "pointer:dblclick": {
			const at = mouseInit(st, v, false, 2);
			(st.clickAt ?? at.hit).dispatchEvent(new MouseEvent("dblclick", at.init));
			return;
		}
		case "wheel:y": {
			const at = mouseInit(st, 0);
			(st.capture ?? at.hit).dispatchEvent(new WheelEvent("wheel", {
				...at.init,
				deltaX: st.wheelX,
				deltaY: v,
				deltaMode: 0
			}));
			st.wheelX = 0;
			return;
		}
	}
}
/** Records the entries into the tree's recording and dispatches them, in order, as game code, all at once. */
function playNow(tree, st, entries, presses) {
	asGame(null, () => {
		for (const e of entries) {
			tree.input.recording.push(e);
			dispatch(tree, st, e, presses);
		}
	});
}
/**
* As playNow, with the page's other work run after each entry (a yield), as a browser runs it between a person's
* events: the code after an await in a keydown listener runs before the keyup comes. Stops when a start replaced the
* tree.
*/
async function play(tree, st, entries, presses) {
	for (const e of entries) {
		if (getEngine()?.tree !== tree) return;
		playNow(tree, st, [e], presses);
		await natives.yieldTask();
	}
}
/** The ids in the stage, for a selector that matches nothing. */
function stageIds() {
	return [...stage().querySelectorAll("[id]")].map((e) => `#${e.id}`).join(", ") || "none";
}
/**
* A click with button 0 at the centre of the element a selector matches, as entries at a tick; or why there is none:
* "none" (no element matches) or "hidden" (it is not shown, so a person could not click it).
*/
function clickEntries(tick, selector) {
	let el = null;
	try {
		el = document.querySelector(selector);
	} catch {}
	if (!el) return "none";
	const r = el.getBoundingClientRect();
	if (!r.width && !r.height) return "hidden";
	const s = stage().getBoundingClientRect();
	return [
		[
			tick,
			"pointer:x",
			round4((r.left + r.width / 2 - s.left) / s.width)
		],
		[
			tick,
			"pointer:y",
			round4((r.top + r.height / 2 - s.top) / s.height)
		],
		[
			tick,
			"pointer:down",
			0
		],
		[
			tick,
			"pointer:up",
			0
		],
		[
			tick,
			"pointer:click",
			0
		]
	];
}
/** Keys (or the left button) for the actions that went down or up in this tick with no key, button or tap behind them. */
function synthesize(tree, source) {
	const tick = tree.tick;
	const before = tree.input.held();
	const now = source.peek(tick, tree.input.map);
	const out = [];
	for (const [action, list] of Object.entries(tree.input.map)) {
		const down = (now.get(action) ?? 0) >= .5;
		if (down === (before[action] ?? 0) >= .5) continue;
		if (source.heldByDevices(action)) continue;
		const code = list.find(isKeyCode);
		if (code) out.push([
			tick,
			`key:${code}`,
			down ? 1 : 0
		]);
		else if (list.includes("mouse:left")) {
			if (down) out.push([
				tick,
				"pointer:down",
				0
			]);
			else out.push([
				tick,
				"pointer:up",
				0
			], [
				tick,
				"pointer:click",
				0
			]);
		}
	}
	return out;
}
/**
* Dispatches the device entries of the tree's tick from the last one sent up to the n-th (a replay sends the ones
* recorded after a load delivery once io.ts has made it).
*/
function sendUpTo(tree, n) {
	const source = tree.input.source;
	if (!(source instanceof ScriptedInput)) return Promise.resolve();
	const st = stateOf(tree);
	if (st.sent.tick !== tree.tick) st.sent = {
		tick: tree.tick,
		n: 0
	};
	const list = source.devices(tree.tick);
	const entries = [];
	for (; st.sent.n < Math.min(n, list.length); st.sent.n++) {
		const e = list[st.sent.n];
		if (!e[1].startsWith("click:")) {
			entries.push(e);
			continue;
		}
		const selector = e[1].slice(6);
		const click = clickEntries(tree.tick, selector);
		const at = `--press click:${selector} at ${(tree.tick * tree.dt).toFixed(3)} s`;
		if (click === "none") tree._warn(`${at}: no element matches "${selector}" in the page (elements with ids: ${stageIds()})`);
		else if (click === "hidden") tree._warn(`${at}: "${selector}" matches an element that is not shown (0×0)`);
		else entries.push(...click);
	}
	return play(tree, st, entries, replaying(tree) ? null : source);
}
devicesHook.upTo = sendUpTo;
/** Where the tick's first load delivery comes among its device entries in a replay (none: after all of them). */
function firstDelivery(tree) {
	const p = getEngine().loadPolicy;
	const d = p.kind === "recorded" ? p.byTick.get(tree.tick)?.[0] : void 0;
	return d ? d.after : 1e400;
}
/** The tree scripted input drives (a headless run, a playtest, a replay in the studio), or null. */
function scriptedTree() {
	const t = getEngine()?.tree;
	return t && t.input.source instanceof ScriptedInput ? t : null;
}
/**
* A pointer lock of the game's own while scripted input drives the tree (headless pages, and a studio replay in a live
* page), which its entries turn on and off; the browser's own lock otherwise (a person playing).
*/
var virtualLock = false;
function installVirtualLock() {
	if (virtualLock) return;
	virtualLock = true;
	const element = Object.getOwnPropertyDescriptor(Document.prototype, "pointerLockElement");
	const { requestPointerLock: request } = Element.prototype;
	const { exitPointerLock: exit } = Document.prototype;
	Object.defineProperty(Document.prototype, "pointerLockElement", {
		configurable: true,
		get() {
			const t = scriptedTree();
			return t ? states.get(t)?.locked ?? null : element.get.call(this);
		}
	});
	Element.prototype.requestPointerLock = function requestPointerLock(...args) {
		if (!scriptedTree()) return request.apply(this, args);
		requestLock(this, true);
		return Promise.resolve();
	};
	Document.prototype.exitPointerLock = function exitPointerLock() {
		if (!scriptedTree()) return exit.call(this);
		requestLock(null, false);
	};
}
/** A lock or unlock the game asked for: it takes effect at the next tick (a replay follows its recorded entries). */
function requestLock(el, on) {
	const tree = getEngine()?.tree;
	if (!tree || !(tree.input.source instanceof ScriptedInput)) return;
	if (el) stateOf(tree).lockTarget = el;
	if (!replaying(tree)) tree.input.source.add([[
		tree.tick + 1,
		"pointer:lock",
		on ? 1 : 0
	]]);
}
/**
* Pointer capture of the events a script or a replay dispatches: a browser captures only a real pointer's, so while
* scripted input drives the tree the capture of pointer 1 (the mouse) is kept here. Live input keeps the browser's.
*/
function installCapture() {
	const { setPointerCapture: set, releasePointerCapture: release, hasPointerCapture: has } = Element.prototype;
	const scripted = (id) => {
		const tree = getEngine()?.tree;
		return id === 1 && tree && tree.input.source instanceof ScriptedInput ? stateOf(tree) : null;
	};
	Element.prototype.setPointerCapture = function setPointerCapture(id) {
		const st = scripted(id);
		if (!st) return set.call(this, id);
		if (st.buttons) st.pending = this;
	};
	Element.prototype.releasePointerCapture = function releasePointerCapture(id) {
		const st = scripted(id);
		if (!st) return release.call(this, id);
		if (st.pending === this) st.pending = null;
	};
	Element.prototype.hasPointerCapture = function hasPointerCapture(id) {
		const st = scripted(id);
		return st ? st.pending === this : has.call(this, id);
	};
}
/**
* The tree a person's event is recorded in: a running tree whose input is the devices, held (the studio's pause and
* step) or not. The event goes in at the tick about to run, where a replay dispatches it.
*/
function liveTree() {
	const tree = getEngine()?.tree;
	if (!tree || tree.ended || !(tree.input.source instanceof DeviceInput)) return null;
	return tree;
}
/** A replay runs in a live page (the studio's replay to here): a person's events would change the past it rebuilds. */
function replayingLive() {
	return getEngine()?.mode === "live" && scriptedTree() !== null;
}
/** The studio's Edit mode is on: the editor stops a person's keydowns and mousedowns before the game's listeners. */
function editing() {
	return !!window.draum?.editor?.enabled;
}
/** The events recorded in Edit mode: those that still reach the game, and the window's blur (it releases held keys). */
var EDIT_KEPT = /* @__PURE__ */ new Set([
	"keyup",
	"blur",
	"pointerlockchange"
]);
/**
* Records a person's events from the page's start: during a start too, where a key can come while the first scene's
* loads are on their way (io.ts records those deliveries between the events then).
*/
function installRecorder() {
	const push = (tree, name, v) => tree.input.recording.push([
		tree.tick,
		name,
		v
	]);
	/** pointer:x and pointer:y before a pointer event at these client coordinates, when they changed. */
	const place = (tree, st, clientX, clientY) => {
		const r = stage().getBoundingClientRect();
		const x = round4((clientX - r.left) / r.width);
		const y = round4((clientY - r.top) / r.height);
		if (x !== st.x) push(tree, "pointer:x", st.x = x);
		if (y !== st.y) push(tree, "pointer:y", st.y = y);
	};
	/** The place of a pointer event, and its modifier flags when the held keys do not give them. */
	const at = (tree, st, e) => {
		place(tree, st, e.clientX, e.clientY);
		const m = eventMods(e);
		if (m !== heldMods(st)) push(tree, "pointer:mods", m);
	};
	const on = (target, type, fn) => natives.listen(target, type, (e) => {
		if (!e.isTrusted) return;
		if (type !== "blur" && replayingLive()) return e.stopImmediatePropagation();
		if (!EDIT_KEPT.has(type) && editing()) return;
		fn(e);
	}, { capture: true });
	const mouse = (type, name) => on(window, type, (e) => {
		const tree = liveTree();
		if (!tree) return;
		const st = stateOf(tree);
		at(tree, st, e);
		push(tree, name, e.button);
	});
	on(window, "keydown", (e) => {
		const tree = liveTree();
		if (!tree) return;
		stateOf(tree).keys.add(e.code);
		push(tree, `key:${e.code}`, e.repeat ? 2 : 1);
	});
	on(window, "keyup", (e) => {
		const tree = liveTree();
		if (!tree) return;
		stateOf(tree).keys.delete(e.code);
		push(tree, `key:${e.code}`, 0);
	});
	on(window, "blur", (e) => {
		if (e.target !== window) return;
		const tree = liveTree();
		if (!tree) return;
		const st = stateOf(tree);
		playNow(tree, st, [...st.keys].map((code) => [
			tree.tick,
			`key:${code}`,
			0
		]), null);
	});
	on(window, "pointermove", (e) => {
		const tree = liveTree();
		if (!tree || !e.isPrimary) return;
		const st = stateOf(tree);
		at(tree, st, e);
		if (e.button >= 0) {
			const down = (e.buttons & (BIT[e.button] ?? 0)) !== 0;
			push(tree, down ? "pointer:down" : "pointer:up", e.button);
			if (!down && e.button === 0) st.armed = true;
			return;
		}
		if (e.movementX) push(tree, "pointer:dx", e.movementX);
		if (e.movementY) push(tree, "pointer:dy", e.movementY);
		push(tree, "pointer:move", 1);
	});
	for (const [type, name] of [["pointerdown", "pointer:down"], ["pointerup", "pointer:up"]]) on(window, type, (e) => {
		const tree = liveTree();
		if (!tree || !e.isPrimary) return;
		const st = stateOf(tree);
		at(tree, st, e);
		push(tree, name, e.button);
		if (type === "pointerup" && e.button === 0) st.armed = true;
	});
	for (const type of ["mousedown", "mouseup"]) on(window, type, (e) => {
		const tree = liveTree();
		if (!tree) return;
		const st = stateOf(tree);
		if (e.detail === st.detail) return;
		st.detail = e.detail;
		const rec = tree.input.recording;
		rec.splice(rec.length - 1, 0, [
			tree.tick,
			"pointer:detail",
			e.detail
		]);
	});
	on(window, "click", (e) => {
		const tree = liveTree();
		if (!tree) return;
		const st = stateOf(tree);
		if (e.detail > 0) {
			if (!st.armed) return;
			st.armed = false;
		}
		if (e.detail === 0 && e.target instanceof Element) {
			const r = e.target.getBoundingClientRect();
			place(tree, st, r.left + r.width / 2, r.top + r.height / 2);
		} else at(tree, st, e);
		if (e.detail !== st.detail) push(tree, "pointer:detail", st.detail = e.detail);
		push(tree, "pointer:click", e.button);
	});
	mouse("dblclick", "pointer:dblclick");
	mouse("contextmenu", "pointer:contextmenu");
	on(window, "wheel", (e) => {
		const tree = liveTree();
		if (!tree) return;
		at(tree, stateOf(tree), e);
		const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage().getBoundingClientRect().height : 1;
		if (e.deltaX) push(tree, "wheel:x", e.deltaX * k);
		push(tree, "wheel:y", e.deltaY * k);
	});
	on(document, "pointerlockchange", () => {
		const tree = liveTree();
		if (tree) push(tree, "pointer:lock", document.pointerLockElement ? 1 : 0);
	});
	for (const type of [
		"mousemove",
		"mouseover",
		"mouseout",
		"mouseenter",
		"mouseleave",
		"pointerover",
		"pointerout",
		"pointerenter",
		"pointerleave",
		"pointercancel",
		"pointerrawupdate",
		"auxclick",
		"keypress",
		"touchstart",
		"touchmove",
		"touchend",
		"touchcancel"
	]) on(window, type, () => {});
}
installRecorder();
installCapture();
var devices = {
	/**
	* Dispatches this tick's device entries (synthetic DOM events) as game code, and adds them to the recording: a
	* replay those before the tick's first load delivery (io.ts sends the others after the deliveries they followed).
	* Live play dispatches none, since a person's events reached the game when they came.
	*/
	async beforeTick(tree) {
		const source = tree.input.source;
		if (!(source instanceof ScriptedInput)) return;
		installVirtualLock();
		const replay = replaying(tree);
		await sendUpTo(tree, replay ? firstDelivery(tree) : 1e400);
		if (replay) return;
		await play(tree, stateOf(tree), asGame(null, () => synthesize(tree, source)), null);
	},
	/**
	* Releases every key and button the scripted source holds, and ends its pointer lock (the handover to the person in
	* the studio, a new start). The game gets the keyups and a pointerlockchange: a mouse-look game sees itself unlocked,
	* and the person clicks to lock again.
	*/
	release(tree) {
		const st = states.get(tree);
		if (!st || !(tree.input.source instanceof ScriptedInput)) return;
		const entries = [...st.keys].map((code) => [
			tree.tick,
			`key:${code}`,
			0
		]);
		for (const [b, bit] of BIT.entries()) if (st.buttons & bit) entries.push([
			tree.tick,
			"pointer:up",
			b
		]);
		if (st.locked) entries.push([
			tree.tick,
			"pointer:lock",
			0
		]);
		playNow(tree, st, entries, null);
	}
};
// src/engine/hash.ts
/**
* The game state as one hash, the proof that two runs went the same way. It covers the clock (tick, activeTick,
* paused), the four words of the tree's random numbers, every node in tree order (path, class, position, quaternion,
* scale, visible, and its script fields that are numbers, strings, booleans, vectors, quaternions or colours), the
* three.js objects scripts put under nodes and in tree.scene (type and transform), the HUD's text and how many timers
* are waiting. Numbers go in exactly: two runs that differ in the last bit of a position give different hashes.
*
* Recordings and test traces carry a timeline of [tick, hash]: one every 60 ticks (engine.tick takes them) and one at
* the end (a test's is where the test ended: test.ts). A replay compares its own at each checkpoint it reaches, and
* the ends when it stops where the recording did.
*/
var CHECKPOINT_EVERY = 60;
/** A number as text that tells every double apart (-0 too). */
var num = (x) => Object.is(x, -0) ? "-0" : String(x);
/** A value as the snapshot shows it: one number plain, several as (x, y, z). */
var text = (v) => typeof v === "string" ? v : v.length === 1 ? num(v[0]) : `(${v.map(num).join(", ")})`;
/** A script field's value, or null for a kind the hash leaves out (objects, arrays, nodes, functions). */
function fieldValue(v) {
	if (typeof v === "number") return [v];
	if (typeof v === "string") return JSON.stringify(v);
	if (typeof v === "boolean") return String(v);
	if (v instanceof THREE.Vector3) return [
		v.x,
		v.y,
		v.z
	];
	if (v instanceof THREE.Vector2) return [v.x, v.y];
	if (v instanceof THREE.Quaternion) return [
		v.x,
		v.y,
		v.z,
		v.w
	];
	if (v instanceof THREE.Color) return [
		v.r,
		v.g,
		v.b
	];
	return null;
}
/** The transform of an object: position, quaternion and scale. */
function transform(o, sink) {
	sink.put(".position", [
		o.position.x,
		o.position.y,
		o.position.z
	], true);
	sink.put(".quaternion", [
		o.quaternion.x,
		o.quaternion.y,
		o.quaternion.z,
		o.quaternion.w
	], true);
	sink.put(".scale", [
		o.scale.x,
		o.scale.y,
		o.scale.z
	], true);
}
/** Raw objects under `o` (not nodes, not a node's own parts), each as `<key>/<type>#<n>`. */
function raw(o, key, depth, sink) {
	let i = 0;
	for (const c of o.children) {
		if (c instanceof Node3D || isPart(c)) continue;
		i++;
		sink.at(sink.keyed ? `${key}/${c.type}#${i}` : "", c.type, depth);
		transform(c, sink);
	}
}
/** Visits the state in a fixed order, value by value. */
function visit(tree, sink) {
	sink.at("", "", 0);
	sink.put("tick", [tree.tick]);
	sink.put("activeTick", [tree.activeTick]);
	sink.put("paused", String(tree.paused));
	const r = tree.random;
	sink.put("random", `${r.a} ${r.b} ${r.c} ${r.d}`);
	const seen = /* @__PURE__ */ new Map();
	const walk = (n, parent, depth) => {
		const name = n.name || n.type;
		let path = "";
		let key = "";
		if (sink.keyed) {
			path = key = `${parent}${name}`;
			const k = (seen.get(key) ?? 0) + 1;
			seen.set(key, k);
			if (k > 1) key += `#${k}`;
		}
		sink.at(key, name, depth);
		sink.put(" class", n.constructor.name, true);
		transform(n, sink);
		sink.put(".visible", String(n.visible), true);
		const rec = n;
		for (const f of fieldsOf(n)) {
			const v = fieldValue(rec[f]);
			if (v !== null) sink.put(`.${f}`, v);
		}
		raw(n, key, depth + 1, sink);
		for (const c of n.children) if (c instanceof Node3D) walk(c, `${path}/`, depth + 1);
	};
	for (const c of tree.root.children) if (c instanceof Node3D) walk(c, "", 1);
	raw(tree.scene, "tree.scene", 1, sink);
	sink.at("", "", 0);
	sink.put("ui", tree.ui.root.textContent ?? "");
	const c = tree.scheduler.counts();
	sink.put("timers", `timeout ${c.timeout}, interval ${c.interval}, raf ${c.raf}, after ${c.after}`);
}
/**
* FNV-1a 64 over bytes, in two 32-bit lanes (hi, lo): text as its UTF-8 bytes (a lone surrogate as its own three
* bytes), numbers as the 8 bytes of their double.
*/
var Fnv64 = class {
	hi = 0xcbf29ce4;
	lo = 0x84222325;
	/** Bytes to hash, written by text and number and hashed by flush. */
	buf = /* @__PURE__ */ new Uint8Array(1024);
	view = new DataView(this.buf.buffer);
	n = 0;
	room(k) {
		if (this.n + k <= this.buf.length) return;
		this.flush();
		if (k <= this.buf.length) return;
		this.buf = new Uint8Array(k);
		this.view = new DataView(this.buf.buffer);
	}
	flush() {
		let { hi, lo } = this;
		const b = this.buf;
		for (let i = 0; i < this.n; i++) {
			lo ^= b[i];
			const carry = (lo >>> 16) * 435 + ((lo & 65535) * 435 >>> 16) >>> 16;
			hi = Math.imul(hi, 435) + carry + (lo << 8) | 0;
			lo = Math.imul(lo, 435);
		}
		this.hi = hi;
		this.lo = lo;
		this.n = 0;
	}
	/** A text as UTF-8 (a NUL as 0xc0), then a 0 byte: texts in a row cannot run together. */
	text(s) {
		this.room(s.length * 3 + 1);
		const b = this.buf;
		let n = this.n;
		for (let i = 0; i < s.length; i++) {
			const c = s.charCodeAt(i);
			if (c < 128) b[n++] = c || 192;
			else if (c < 2048) {
				b[n++] = 192 | c >> 6;
				b[n++] = 128 | c & 63;
			} else {
				b[n++] = 224 | c >> 12;
				b[n++] = 128 | c >> 6 & 63;
				b[n++] = 128 | c & 63;
			}
		}
		b[n++] = 0;
		this.n = n;
	}
	/** Where the values after it belong: 0xff, the name as text, then the depth in two bytes. */
	at(name, depth) {
		this.room(1);
		this.buf[this.n++] = 255;
		this.text(name);
		this.room(2);
		this.buf[this.n++] = depth & 255;
		this.buf[this.n++] = depth >> 8;
	}
	/** A value: a tag (1 for text, 2 + the count for numbers), then the text, or each number's 8 bytes (every NaN as one NaN). */
	value(v) {
		if (typeof v === "string") {
			this.room(1);
			this.buf[this.n++] = 1;
			this.text(v);
			return;
		}
		this.room(1 + 8 * v.length);
		this.buf[this.n++] = 2 + v.length;
		for (let i = 0; i < v.length; i++) {
			this.view.setFloat64(this.n, v[i] === v[i] ? v[i] : NaN, true);
			this.n += 8;
		}
	}
	hex() {
		this.flush();
		return (this.hi >>> 0).toString(16).padStart(8, "0") + (this.lo >>> 0).toString(16).padStart(8, "0");
	}
};
/**
* The game state's hash (16 hex digits). Each node goes in as its name and depth in tree order (which gives its path),
* then its values; a value of every node (class, transform, visible) without its name.
*/
function stateHash(tree) {
	const h = new Fnv64();
	asEngine(() => visit(tree, {
		keyed: false,
		at: (_key, name, depth) => h.at(name, depth),
		put: (name, v, fixed) => {
			if (!fixed) h.text(name);
			h.value(v);
		}
	}));
	return h.hex();
}
/** The same state as stateHash, as a flat map: what two runs that differ differ in. */
function stateSnapshot(tree) {
	const out = {};
	let at = "";
	asEngine(() => visit(tree, {
		keyed: true,
		at: (key) => at = key,
		put: (name, v) => out[at + name] = text(v)
	}));
	return out;
}
var timelines = /* @__PURE__ */ new WeakMap();
/** After a tick (engine.tick): a checkpoint every 60 ticks. */
function checkpoint(tree) {
	if (tree.tick % CHECKPOINT_EVERY !== 0) return;
	const list = timelines.get(tree) ?? [];
	list.push([tree.tick, stateHash(tree)]);
	timelines.set(tree, list);
}
/** The tree's checkpoints so far. */
function checkpoints(tree) {
	return [...timelines.get(tree) ?? []];
}
/**
* The tree's checkpoints, then the end: the state now. The end comes last, also when a checkpoint has its tick (that
* one was taken right after the step, the end after the loads and device entries of the boundary).
*/
function timeline(tree) {
	return [...checkpoints(tree), [tree.tick, stateHash(tree)]];
}
// src/engine/ui.ts
/**
* The HUD: `ui.html` in the game folder, an HTML overlay on the canvas at the game's view size. Scripts set text with
* `this.tree.ui.set('#coins', 3)`. An element with `data-action="thrust"` holds that action while a mouse button or
* a finger is down on it (a click with no hold presses it for one tick), so on-screen move and thrust buttons work.
*
* A scene change or reload puts the HUD back as ui.html has it (restore), in place: the elements stay the same
* objects, so a reference a script holds to one stays good. What autoloads added or changed stays, and so do elements
* with `data-keep` (with what is inside them). What the new scene's constructors wrote stays too.
*/
var Ui = class {
	root;
	last = /* @__PURE__ */ new Map();
	/** Every element of ui.html as loaded. */
	pristine = /* @__PURE__ */ new Map();
	/** The data of every text node of ui.html as loaded, and the element it was in. */
	pristineText = /* @__PURE__ */ new Map();
	/** The form controls of ui.html, with their values as loaded. */
	controls = /* @__PURE__ */ new Map();
	/** Their values at the last look: a change since is the code's that ran since. */
	seen = /* @__PURE__ */ new Map();
	/**
	* Watches the HUD for what autoloads change. The records are taken around their code (scopeHooks); those it is
	* given are the code's that runs with no scope on the stack (the code after an await).
	*/
	observer = new MutationObserver((records) => this.take(!!currentOwner()?._autoload, records));
	/** What autoloads changed. */
	claims = noClaims();
	/** While a new scene is made: the changes of code that is no autoload's, which its constructors made. */
	holding = null;
	constructor(root) {
		this.root = root;
		this.observer.observe(root, {
			childList: true,
			characterData: true,
			attributes: true,
			attributeOldValue: true,
			subtree: true
		});
		scopeHooks.enter = (_owner, outer) => this.take(!!outer?._autoload);
		scopeHooks.leave = (owner) => this.take(!!owner?._autoload);
	}
	/** Loads ui.html (every start) and keeps it as the HUD that restore puts back. */
	load(html) {
		this.root.innerHTML = html ?? "";
		this.last.clear();
		this.observer.takeRecords();
		this.pristine.clear();
		this.pristineText.clear();
		this.controls.clear();
		this.seen.clear();
		this.claims = noClaims();
		this.holding = null;
		for (const el of [this.root, ...this.root.querySelectorAll("*")]) {
			this.pristine.set(el, {
				attrs: [...el.attributes].map((a) => [a.name, a.value]),
				children: [...el.childNodes],
				home: el === this.root ? null : el.parentElement
			});
			if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
				this.controls.set(el, state(el));
				this.seen.set(el, state(el));
			}
			for (const c of el.childNodes) if (c instanceof CharacterData) this.pristineText.set(c, {
				data: c.data,
				home: el
			});
		}
	}
	/** The HUD changes made since the last look are an autoload's: its constructor made them. */
	keep() {
		this.take(true);
	}
	/**
	* A new scene is made from here to held(): the changes its constructors make are kept apart, so the restore of the
	* scene change (which comes after them) keeps them.
	*/
	hold() {
		this.take(!!currentOwner()?._autoload);
		this.holding = [];
	}
	/** The changes made since hold() that are no autoload's. */
	held() {
		this.take(false);
		const out = this.holding ?? [];
		this.holding = null;
		return out;
	}
	/**
	* Puts the HUD back as ui.html has it (a scene change does this): attributes, children, text and form values. Then
	* what autoloads added or changed goes back on top, and so does what the new scene's constructors wrote (`held`, this
	* time only). Elements with `data-keep` are left as they are.
	*/
	restore(held = []) {
		this.take(!!currentOwner()?._autoload);
		let claims = this.claims;
		if (held.length) {
			claims = copy(claims);
			for (const b of held) this.claim(b, claims);
		}
		for (const [el, p] of this.pristine) {
			if (this.kept(el)) continue;
			const want = p.children.filter((n) => !claims.taken.has(n));
			for (const [n, before] of claims.placed.get(el) ?? []) {
				if (want.includes(n)) continue;
				const i = before ? want.indexOf(before) : -1;
				if (i >= 0) want.splice(i, 0, n);
				else want.push(n);
			}
			let at = 0;
			for (const c of el.childNodes) {
				const i = want.indexOf(c);
				if (i >= 0) at = i + 1;
				else if (c instanceof Element && c.hasAttribute("data-keep") && !this.pristine.has(c)) want.splice(at++, 0, c);
			}
			if (!same(el.childNodes, want)) el.replaceChildren(...want);
		}
		for (const [el, p] of this.pristine) {
			if (this.kept(el)) continue;
			const attrs = new Map(p.attrs);
			const c = claims.attrs.get(el);
			if (c) {
				for (const [k, v] of c.attrs) if (v === null) attrs.delete(k);
				else attrs.set(k, v);
				if (c.classes.size) setOrDelete(attrs, "class", withClasses(attrs.get("class"), c.classes));
				if (c.styles.size) setOrDelete(attrs, "style", withStyles(attrs.get("style"), c.styles));
			}
			for (const a of [...el.attributes]) if (!attrs.has(a.name)) el.removeAttribute(a.name);
			for (const [k, v] of attrs) if (el.getAttribute(k) !== v) el.setAttribute(k, v);
		}
		for (const [el, p] of this.controls) {
			if (this.kept(el)) continue;
			const want = claims.values.get(el) ?? p;
			if (el.value !== want.value) el.value = want.value;
			if (want.checked !== void 0 && el.checked !== want.checked) el.checked = want.checked;
		}
		for (const [node, t] of this.pristineText) {
			if (this.kept(t.home)) continue;
			const data = claims.text.get(node) ?? t.data;
			if (node.data !== data) node.data = data;
		}
		this.last.clear();
		this.look();
	}
	/** An element of ui.html with data-keep, or inside one, is left as it is. */
	kept(el) {
		for (let e = el; e; e = this.pristine.get(e)?.home ?? null) if (e.hasAttribute("data-keep")) return true;
		return false;
	}
	/**
	* Takes the HUD changes made since the last look (or `records`, which the observer was given): an autoload's code
	* made them (`auto`), and they are kept as its claims, or other code did, and they are dropped (while a scene is
	* made, held).
	*/
	take(auto, records) {
		const b = this.look(records);
		if (auto) this.claim(b, this.claims);
		else if (this.holding && (b.records.length || b.values.size)) this.holding.push(b);
	}
	/** The changes since the last look, with the text, attribute values and form values they left. */
	look(records = this.observer.takeRecords()) {
		const b = {
			records,
			text: /* @__PURE__ */ new Map(),
			attrs: /* @__PURE__ */ new Map(),
			values: /* @__PURE__ */ new Map()
		};
		for (const r of records) if (r.type === "characterData") b.text.set(r.target, r.target.data);
		else if (r.type === "attributes") {
			const el = r.target;
			let m = b.attrs.get(el);
			if (!m) b.attrs.set(el, m = /* @__PURE__ */ new Map());
			m.set(r.attributeName, el.getAttribute(r.attributeName));
		}
		for (const [el, was] of this.seen) {
			const now = state(el);
			if (now.value === was.value && now.checked === was.checked) continue;
			b.values.set(el, now);
			this.seen.set(el, now);
		}
		return b;
	}
	/** Adds the changes of a batch to claims. */
	claim(b, c) {
		/** The value each attribute had before its first change in these records. */
		const before = /* @__PURE__ */ new Map();
		for (const r of b.records) if (r.type === "childList") {
			const parent = r.target;
			if (!this.pristine.has(parent)) continue;
			if (!r.previousSibling && !r.nextSibling && (r.removedNodes.length || [...r.addedNodes].every((n) => n instanceof CharacterData))) {
				for (const n of this.pristine.get(parent).children) c.taken.add(n);
				c.placed.delete(parent);
			} else for (const n of r.removedNodes) {
				if (c.placed.get(parent)?.delete(n)) continue;
				if (this.homeOf(n) === parent) c.taken.add(n);
			}
			for (const n of r.addedNodes) {
				if (this.homeOf(n) === parent) {
					c.taken.delete(n);
					continue;
				}
				let m = c.placed.get(parent);
				if (!m) c.placed.set(parent, m = /* @__PURE__ */ new Map());
				m.set(n, r.nextSibling);
			}
		} else if (r.type === "characterData") {
			const t = r.target;
			if (this.pristineText.has(t)) c.text.set(t, b.text.get(t));
		} else if (r.type === "attributes") {
			const el = r.target;
			if (!this.pristine.has(el)) continue;
			let m = before.get(el);
			if (!m) before.set(el, m = /* @__PURE__ */ new Map());
			if (!m.has(r.attributeName)) m.set(r.attributeName, r.oldValue);
		}
		for (const [el, m] of before) {
			let a = c.attrs.get(el);
			if (!a) c.attrs.set(el, a = {
				attrs: /* @__PURE__ */ new Map(),
				classes: /* @__PURE__ */ new Map(),
				styles: /* @__PURE__ */ new Map()
			});
			for (const [name, old] of m) {
				const now = b.attrs.get(el).get(name);
				if (name === "class") {
					const was = classes(old);
					const is = classes(now);
					for (const k of is) if (!was.has(k)) a.classes.set(k, true);
					for (const k of was) if (!is.has(k)) a.classes.set(k, false);
				} else if (name === "style") {
					const was = styles(old);
					const is = styles(now);
					for (const [k, v] of is) if (was.get(k) !== v) a.styles.set(k, v);
					for (const k of was.keys()) if (!is.has(k)) a.styles.set(k, null);
				} else a.attrs.set(name, now);
			}
		}
		for (const [el, v] of b.values) c.values.set(el, v);
	}
	/** The element of ui.html a node of it was in. */
	homeOf(n) {
		if (n instanceof CharacterData) return this.pristineText.get(n)?.home ?? null;
		return n instanceof Element ? this.pristine.get(n)?.home ?? null : null;
	}
	/** The first element that matches a CSS selector. */
	$(selector) {
		const el = this.root.querySelector(selector);
		if (!el) {
			const ids = [...this.root.querySelectorAll("[id]")].map((e) => `#${e.id}`).join(", ") || "none";
			throw new Error(`ui: no element "${selector}" in ui.html (elements with ids: ${ids})`);
		}
		return el;
	}
	/** Sets an element's text (only touching the page when it changes). */
	set(selector, value) {
		const el = this.$(selector);
		const text = typeof value === "number" ? String(Math.round(value * 1e3) / 1e3) : String(value);
		if (this.last.get(el) === text) return;
		this.last.set(el, text);
		el.textContent = text;
	}
	/** Shows or hides an element. */
	show(selector, visible = true) {
		const el = this.$(selector);
		el.style.display = visible ? "" : "none";
		if (visible && getComputedStyle(el).display === "none") el.style.display = "block";
	}
	/**
	* Sets an inline style property, e.g. `ui.style('#bar', 'width', '40%')`. The name is a CSS name ('background-color')
	* or the same in JS camelCase ('backgroundColor'); custom properties ('--glow') are set as they are.
	*/
	style(selector, prop, value) {
		this.$(selector).style.setProperty(cssName(prop), value);
	}
	/**
	* The text of every element with an id that is shown, for run summaries: the text it shows, its shown child
	* elements' too (`<div id="score">Score <b>3</b></div>` gives "Score 3"; a hidden panel inside gives nothing), with
	* runs of white space as one space.
	*/
	texts() {
		const out = {};
		for (const el of this.root.querySelectorAll("[id]")) {
			if (!el.checkVisibility()) continue;
			const t = shownText(el);
			if (t) out[`#${el.id}`] = t.length > 80 ? t.slice(0, 80) + "…" : t;
		}
		return out;
	}
};
/** The text an element shows: the text nodes in it whose element is shown, with runs of white space as one space. */
function shownText(el) {
	const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
	let t = "";
	for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.parentElement?.checkVisibility()) t += n.nodeValue;
	return t.replace(/\s+/g, " ").trim();
}
/** A style property's CSS name: camelCase as kebab-case (backgroundColor → background-color); `--x` and kebab names as they are. */
function cssName(prop) {
	if (prop.startsWith("--")) return prop;
	return prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}
function noClaims() {
	return {
		placed: /* @__PURE__ */ new Map(),
		taken: /* @__PURE__ */ new Set(),
		text: /* @__PURE__ */ new Map(),
		attrs: /* @__PURE__ */ new Map(),
		values: /* @__PURE__ */ new Map()
	};
}
function copy(c) {
	return {
		placed: new Map([...c.placed].map(([el, m]) => [el, new Map(m)])),
		taken: new Set(c.taken),
		text: new Map(c.text),
		attrs: new Map([...c.attrs].map(([el, a]) => [el, {
			attrs: new Map(a.attrs),
			classes: new Map(a.classes),
			styles: new Map(a.styles)
		}])),
		values: new Map(c.values)
	};
}
function state(el) {
	return el instanceof HTMLInputElement ? {
		value: el.value,
		checked: el.checked
	} : { value: el.value };
}
/** The node list holds exactly these nodes, in this order. */
function same(list, want) {
	if (list.length !== want.length) return false;
	for (let i = 0; i < want.length; i++) if (list[i] !== want[i]) return false;
	return true;
}
/** The classes in a class attribute. */
function classes(value) {
	return new Set((value ?? "").split(/\s+/).filter(Boolean));
}
/** Parses style attributes. */
var scratch = null;
function parser(text) {
	scratch ??= document.createElement("div").style;
	scratch.cssText = text ?? "";
	return scratch;
}
/** The declarations in a style attribute, by property: "value", or "value!important". */
function styles(value) {
	const s = parser(value);
	const out = /* @__PURE__ */ new Map();
	for (let i = 0; i < s.length; i++) out.set(s[i], s.getPropertyValue(s[i]) + (s.getPropertyPriority(s[i]) ? "!important" : ""));
	return out;
}
/** A class attribute with these classes added and removed (null: no attribute). */
function withClasses(base, claims) {
	const list = [...classes(base ?? null)].filter((k) => claims.get(k) !== false);
	for (const [k, on] of claims) if (on && !list.includes(k)) list.push(k);
	return list.length || base !== void 0 ? list.join(" ") : null;
}
/** A style attribute with these declarations set and removed (null: no attribute). */
function withStyles(base, claims) {
	const s = parser(base);
	for (const [k, v] of claims) if (v === null) s.removeProperty(k);
	else if (v.endsWith("!important")) s.setProperty(k, v.slice(0, -10), "important");
	else s.setProperty(k, v);
	return s.cssText || base !== void 0 ? s.cssText : null;
}
function setOrDelete(attrs, name, value) {
	if (value === null) attrs.delete(name);
	else attrs.set(name, value);
}
/** Reads and checks the header; fills defaults. */
function readGameHeader(raw) {
	const problems = [];
	const err = (message) => problems.push({
		level: "error",
		message
	});
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		err("game.js needs `export const game = { format: 1, name: 'My game', main: 'scenes/main.scene.js' }`");
		return {
			header: null,
			problems
		};
	}
	const g = raw;
	if (g.format !== 1) err(`game.format must be 1`);
	if (typeof g.name !== "string" || !g.name.trim()) err("game.name must be a name");
	if (typeof g.main !== "string" || !/\.scene\.m?js$/.test(g.main)) err("game.main must be the first scene's file, like 'scenes/main.scene.js'");
	const view = g.view ?? [1280, 720];
	if (!Array.isArray(view) || view.length !== 2 || !view.every((n) => typeof n === "number" && n >= 64 && n <= 4096)) err("game.view must be [width, height] in pixels");
	const tickRate = g.tickRate ?? 60;
	if (typeof tickRate !== "number" || !Number.isInteger(tickRate) || tickRate < 10 || tickRate > 240) err("game.tickRate must be a whole number of ticks per second, 10 to 240");
	const seed = g.seed ?? 1;
	if (typeof seed !== "number" || !Number.isInteger(seed)) err("game.seed must be a whole number");
	const gravity = g.gravity ?? -9.81;
	if (typeof gravity !== "number") err("game.gravity must be a number (m/s² along Y, negative is down)");
	const known = /* @__PURE__ */ new Set([
		"format",
		"name",
		"main",
		"seed",
		"view",
		"tickRate",
		"gravity",
		"description",
		"author",
		"version"
	]);
	for (const k of Object.keys(g)) if (!known.has(k)) problems.push({
		level: "warning",
		message: `game.${k} is not a header field (${[...known].join(", ")})`
	});
	if (problems.some((p) => p.level === "error")) return {
		header: null,
		problems
	};
	return {
		header: {
			format: 1,
			name: g.name,
			main: normalise$1(g.main),
			seed,
			view,
			tickRate,
			gravity
		},
		problems
	};
}
/** One game in a page: its files, renderer, assets and the tree that runs. */
var Engine = class Engine {
	source;
	stage;
	mode;
	header;
	inputMap = {};
	sounds = {};
	autoload = {};
	problems = [];
	scenes = /* @__PURE__ */ new Map();
	/** Scene files that did not import: changeScene to one reports why. */
	sceneErrors = /* @__PURE__ */ new Map();
	assets;
	shaders;
	renderer = null;
	ui;
	audio;
	tree = null;
	/** The scene the current start began with: what a recording of it replays from, whatever scene runs now. */
	startScene = "";
	device = null;
	/** Real-time loop state (live mode). */
	running = false;
	/** The loop does not tick while held (the dev page's pause); the game's own tree.paused is separate. */
	hold = false;
	speed = 1;
	/** When tracked loads reach the game: before the next tick (headless, playtests), as they finish (live), as recorded (replays). */
	loadPolicy = { kind: "all" };
	/** Starts and page calls that step the game: the live loop does not tick while one runs. */
	busy = 0;
	/** A live frame's ticks are running (they await their loads). */
	pumping = false;
	/** The last live frame's ticks and draw. */
	pumped = Promise.resolve();
	/** A camera that replaces the game's for rendering (the dev page's free camera, `see --camera`). */
	overrideCamera = null;
	/** The camera the last frame was drawn from (an override included); null before the first frame. */
	lastDrawCamera = null;
	/** The last scene that ran a whole tick: before its first one, ready()'s loads may still be on their way. */
	tickedScene = null;
	/** Called after each rendered frame (the dev page). */
	onFrame = null;
	canvas = null;
	scale = 1;
	defaultLights = null;
	/** Draws through the ScreenEffects' passes, made when the first one is in the tree. */
	effects = null;
	/** What draws when the game has no camera: at (0, 6, 12), looking at the origin. */
	defaultCamera = new THREE.PerspectiveCamera(60, 16 / 9, .05, 2e3);
	acc = 0;
	last = 0;
	raf = 0;
	constructor(source, stage, mode) {
		this.source = source;
		this.stage = stage;
		this.mode = mode;
		this.assets = new AssetLibrary(source);
		this.shaders = new ShaderLibrary(source);
		this.defaultCamera.position.set(0, 6, 12);
		this.defaultCamera.lookAt(0, 0, 0);
	}
	/** Loads the game: Rapier, game.js, every scene, every asset and shader the scenes use; makes the renderer and the HUD. */
	static async boot(opts) {
		const e = new Engine(opts.source, opts.stage, opts.mode);
		install(e);
		try {
			await e.load(opts);
		} finally {
			ctx.booting = false;
		}
		for (const message of await texturesLoaded()) e.problems.push({
			level: "error",
			message
		});
		const [w, h] = e.header.view;
		opts.stage.style.width = `${w}px`;
		opts.stage.style.height = `${h}px`;
		opts.stage.style.position = "relative";
		opts.stage.style.overflow = "hidden";
		opts.stage.style.transformOrigin = "0 0";
		const canvas = document.createElement("canvas");
		canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
		opts.stage.appendChild(canvas);
		e.canvas = canvas;
		try {
			const r = new THREE.WebGLRenderer({
				canvas,
				antialias: true,
				preserveDrawingBuffer: opts.mode === "headless",
				powerPreference: "high-performance"
			});
			r.shadowMap.enabled = true;
			r.shadowMap.type = THREE.PCFShadowMap;
			r.toneMapping = THREE.ACESFilmicToneMapping;
			r.outputColorSpace = THREE.SRGBColorSpace;
			e.renderer = r;
			e.shaders.attach(r);
			e.resize(1);
		} catch (err) {
			e.problems.push({
				level: "error",
				message: `WebGL is not available: ${err.message}`
			});
		}
		const hud = document.createElement("div");
		hud.className = "draum-ui";
		hud.style.cssText = "position:absolute;inset:0;pointer-events:none;font:16px system-ui,sans-serif;color:#fff";
		opts.stage.appendChild(hud);
		const style = document.createElement("style");
		style.textContent = ".draum-ui [data-action], .draum-ui button, .draum-ui .interactive { pointer-events: auto; cursor: pointer }";
		document.head.appendChild(style);
		e.ui = new Ui(hud);
		e.uiHtml = await opts.source.text("ui.html");
		e.ui.load(e.uiHtml);
		e.audio = new AudioOut(e.sounds, opts.source, opts.mode === "live");
		await e.audio.prepare();
		if (opts.mode === "live") {
			e.device = new DeviceInput(e.inputMap, window, opts.stage);
			const unlock = (ev) => {
				if (ev.isTrusted) e.audio.unlock();
			};
			natives.listen(window, "keydown", unlock);
			natives.listen(window, "mousedown", unlock);
		}
		return e;
	}
	/**
	* The game's modules, every scene, and the assets and shaders the scenes use: what runs while the page boots
	* (module-scope Math.random draws the boot stream here).
	*/
	async load(opts) {
		await initPhysics();
		setTextureSource(opts.source);
		const game = await opts.source.import("game.js");
		const { header, problems } = readGameHeader(game.game);
		this.problems.push(...problems);
		if (!header) throw Object.assign(new Error(problems.filter((p) => p.level === "error").map((p) => p.message).join("; ")), { problems });
		this.header = header;
		for (const m of checkInputMap(game.input)) this.problems.push({
			level: "error",
			message: m
		});
		this.inputMap = game.input ?? {};
		for (const m of AudioOut.check(game.sounds)) this.problems.push({
			level: "error",
			message: m
		});
		this.sounds = game.sounds ?? {};
		if (game.autoload !== void 0) {
			if (!game.autoload || typeof game.autoload !== "object") this.problems.push({
				level: "error",
				message: "autoload must be an object of { name: NodeClass or scene }"
			});
			else this.autoload = game.autoload;
		}
		for (const path of opts.source.scenes) try {
			const mod = await opts.source.import(path);
			if (!isScene(mod.default)) {
				this.problems.push({
					level: "error",
					at: path,
					message: `${path} must \`export default node(…)\` (a scene)`
				});
				continue;
			}
			this.scenes.set(path, mod.default);
		} catch (err) {
			const found = locate(err);
			const { message, at } = found.at ? found : await opts.source.loadSite?.(path, found.message) ?? found;
			this.sceneErrors.set(path, {
				message,
				at
			});
			this.problems.push({
				level: "error",
				at: at ?? path,
				message: `${path} did not load: ${message}`
			});
		}
		if (!this.scenes.has(header.main)) this.problems.push({
			level: "error",
			message: `game.main: no scene ${header.main} (scenes: ${[...this.scenes.keys()].join(", ") || "none"})`
		});
		await this.assets.loadDeclared();
		await this.shaders.loadDeclared();
	}
	/** The stage's scale on screen (1 = the view size); the canvas renders sharp at that scale. */
	resize(scale) {
		this.scale = scale;
		const [w, h] = this.header.view;
		this.stage.style.transform = scale === 1 ? "" : `scale(${scale})`;
		if (!this.renderer) return;
		const dpr = this.mode === "live" ? window.devicePixelRatio || 1 : 1;
		this.renderer.setPixelRatio(dpr * scale);
		this.renderer.setSize(w, h, false);
	}
	/**
	* Starts the game over in a new tree: autoloads, then the scene (the main one by default). Resolves once every load
	* the autoloads and the scene began has been delivered, so they are in before the first tick.
	*/
	async start(opts = {}) {
		this.busy++;
		try {
			const tree = asEngine(() => this.newTree(opts));
			await io.settleAll(tree);
			return tree;
		} finally {
			this.busy--;
		}
	}
	newTree(opts) {
		const old = this.tree;
		if (old) {
			devices.release(old);
			old.dispose();
			io.drop(old);
		}
		resetLiterals();
		this.shaders.reset();
		const source = opts.source ?? (opts.input || !this.device ? new ScriptedInput(opts.input ?? []) : this.device);
		const tree = new SceneTree({
			assets: this.assets,
			shaders: this.shaders,
			ui: this.ui,
			audio: this.audio,
			scenes: this.scenes,
			sceneErrors: this.sceneErrors,
			renderer: this.renderer
		}, {
			seed: opts.seed ?? this.header.seed,
			tickRate: this.header.tickRate,
			gravity: this.header.gravity,
			input: new InputState(this.inputMap, source)
		});
		tree.trace.echo = this.mode === "live";
		this.tree = tree;
		this.startScene = normalise$1(opts.scene ?? this.header.main);
		ctx.started = true;
		tree.activate();
		this.ui.load(this.uiHtml);
		asGame(null, () => {
			for (const [name, what] of Object.entries(this.autoload)) try {
				const n = isScene(what) ? what.instantiate({ name }) : new what();
				n.name = name;
				tree._addAutoload(n);
			} catch (e) {
				tree._error(e, null, `making the autoload "${name}"`);
			}
			try {
				tree.changeScene(opts.scene ?? this.header.main);
			} catch (e) {
				tree._error(e, null, "changing to the first scene");
			}
		});
		this.acc = 0;
		return tree;
	}
	/** ui.html, to reset the HUD on every start. */
	uiHtml = null;
	/**
	* Runs engine work that awaits (a hot reload) while the game does not tick: the live loop holds, the work waits for
	* the ticks of a frame that are running, and to its end the work runs as the engine, after its awaits too. Page calls
	* that start or step the game do not wait for it: the caller keeps them apart.
	*/
	async between(fn) {
		this.busy++;
		try {
			await this.pumped;
			return await asEngineUntilDone(fn);
		} finally {
			this.busy--;
		}
	}
	/**
	* One tick: the camera's aspect, device events, the loads due at this boundary, then the tree's step, and a state
	* hash every 60 ticks (hash.ts). The only caller of tree.step().
	*/
	async tick() {
		const t = this.tree;
		this.fitAspect(this.gameCamera(t));
		await devices.beforeTick(t);
		await io.settle(t, this.loadPolicy);
		if (this.tree !== t) return;
		const scene = t.current;
		await t.step();
		if (t.current === scene) this.tickedScene = scene;
		checkpoint(t);
	}
	/** Runs ticks now (headless stepping, playtests, the dev page's step button); stops when the game quits. */
	async step(ticks = 1) {
		const tree = this.tree;
		for (let i = 0; i < ticks && tree && this.tree === tree && !tree.ended; i++) await this.tick();
	}
	/** Draws the current state: game time, and Math.random from a stream of the draw's own (the game's numbers are not used up). */
	render() {
		const tree = this.tree;
		if (!tree) return;
		asRender(tree, () => this.draw());
		if (this.onFrame) asEngine(this.onFrame);
	}
	/**
	* The camera the game draws from, an override aside: tree.camera, else the first THREE camera the game put in
	* tree.scene (a walk on each call that stops at the first camera, so a camera added at any time is seen; `walk`, a
	* findInScene() made already, saves it). Null when there is none: the default camera draws.
	*/
	gameCamera(tree, walk) {
		return tree.camera ?? (walk ?? this.findInScene(tree, false)).camera;
	}
	/**
	* The first THREE camera the game put in tree.scene (depth first, in children order) and, with `lights`, whether
	* it put a light there too (a raw light). The walk stops when it has found what it looks for. See walkGame for what
	* it leaves out: the objects the engine made for nodes, and a CubeCamera's cameras.
	*/
	findInScene(tree, lights) {
		let camera = null;
		let rawLight = false;
		walkGame(tree, (o) => {
			if (!camera && o.isCamera) camera = o;
			if (lights && o.isLight) rawLight = true;
			return camera !== null && (rawLight || !lights);
		});
		return {
			camera,
			rawLight
		};
	}
	/** The camera a frame draws from now: an override (the free, edit or `see --camera` camera), else the game's, else the default one. */
	viewCamera(tree) {
		return this.overrideCamera ?? this.gameCamera(tree) ?? this.defaultCamera;
	}
	/**
	* Warns once per start when the default camera draws: a scene was made, the game has no camera (`game` is null) and
	* no override draws instead. A scene that failed to build has errors of its own, and its camera may be fine.
	*/
	warnNoCamera(tree, game) {
		if (!game && !this.overrideCamera && tree.current) tree._warn(NO_CAMERA, void 0, { rule: "no-camera" });
	}
	/** True when `cam` is a perspective camera whose aspect is not the view's. */
	offAspect(cam) {
		const [w, h] = this.header.view;
		return !!cam?.isPerspectiveCamera && Math.abs(cam.aspect - w / h) > 1e-6;
	}
	/**
	* Gives the game's camera the view's aspect for good, at each tick boundary: a raw camera made with
	* window.innerWidth / innerHeight, or a Camera3D's lens in a view that is not 16:9. The game's rays and projections
	* then match its frames, and they are the same in run, run --frames, see, the studio and a build.
	*/
	fitAspect(cam) {
		if (!this.offAspect(cam)) return;
		const [w, h] = this.header.view;
		cam.aspect = w / h;
		cam.updateProjectionMatrix();
	}
	/**
	* Runs fn with `cam` at the view's aspect (a frame, or a pick in it). A camera the game can read gets its aspect and
	* projection back after fn, so a frame never changes what the game reads: one made since the last tick boundary
	* takes the view's aspect at the next one, in every mode. Only the default camera keeps it.
	*/
	atViewAspect(cam, fn) {
		if (!this.offAspect(cam)) return fn();
		const own = cam !== this.defaultCamera;
		const aspect = cam.aspect;
		if (own) {
			_projection.copy(cam.projectionMatrix);
			_projectionInverse.copy(cam.projectionMatrixInverse);
		}
		const [w, h] = this.header.view;
		cam.aspect = w / h;
		cam.updateProjectionMatrix();
		if (!own) return fn();
		try {
			return fn();
		} finally {
			cam.aspect = aspect;
			cam.projectionMatrix.copy(_projection);
			cam.projectionMatrixInverse.copy(_projectionInverse);
		}
	}
	draw() {
		const tree = this.tree;
		const r = this.renderer;
		if (!tree || !r) return;
		const scene = tree.scene;
		const walk = tree.lights === 0 ? this.findInScene(tree, true) : void 0;
		const game = this.gameCamera(tree, walk);
		_setGameCamera(tree, game);
		tree.prepareRender();
		if (walk && !walk.rawLight) {
			if (!this.defaultLights) this.defaultLights = makeDefaultLights();
			if (this.defaultLights.parent !== scene) tree._addInternal(this.defaultLights);
		} else this.defaultLights?.removeFromParent();
		if (!scene.background) scene.background = defaultSky();
		r.toneMappingExposure = scene.userData.exposure ?? 1;
		scene.environment = scene.userData.environment === "studio" ? studioEnvironment(r) : null;
		scene.environmentIntensity = scene.userData.environmentIntensity ?? 1;
		if (tree.current === this.tickedScene && io.pending() === 0) this.warnNoCamera(tree, game);
		const cam = this.overrideCamera ?? game ?? this.defaultCamera;
		this.lastDrawCamera = cam;
		asEngine(() => this.audio.follow(cam));
		if (this.defaultLights?.parent) followCamera(this.defaultLights, cam);
		const frame = () => {
			const passes = screenPasses(tree);
			if (passes.length) (this.effects ??= new EffectStack(r)).render(scene, cam, passes);
			else r.render(scene, cam);
		};
		this.atViewAspect(cam, () => {
			frame();
			if (this.shaders.takeFailures(tree)) frame();
		});
	}
	/**
	* Plays in real time: ticks at the tick rate whatever the frame rate, draws every frame. A frame's ticks await their
	* loads (policy live: only the finished ones are delivered), so one frame's ticks run at a time; a frame that comes
	* while they still run only draws.
	*/
	run() {
		if (this.running) return;
		this.running = true;
		this.loadPolicy = { kind: "live" };
		this.last = natives.now();
		const frame = (now) => {
			if (!this.running) return;
			const tree = this.tree;
			const elapsed = Math.min((now - this.last) / 1e3, .25);
			this.last = now;
			if (tree && !this.hold && !tree.ended && this.busy === 0) this.acc += elapsed * this.speed;
			if (this.pumping) this.render();
			else this.pumped = this.pump();
			this.raf = natives.raf(frame);
		};
		this.raf = natives.raf(frame);
	}
	/** The ticks a frame owes (at most 8), then a draw. */
	async pump() {
		this.pumping = true;
		try {
			const tree = this.tree;
			let n = 0;
			while (tree && this.tree === tree && !tree.ended && !this.hold && this.busy === 0 && this.acc >= tree.dt && n < 8) {
				await this.tick();
				this.acc -= tree.dt;
				n++;
			}
			if (n === 8) this.acc = 0;
			this.render();
		} finally {
			this.pumping = false;
		}
	}
	stop() {
		this.running = false;
		natives.cancelRaf(this.raf);
	}
	/** What the renderer drew last frame. */
	renderInfo() {
		const info = this.renderer?.info.render;
		return {
			drawCalls: info?.calls ?? 0,
			triangles: info?.triangles ?? 0
		};
	}
};
var NO_CAMERA = "no camera: drawing from the default camera at (0, 6, 12) looking at (0, 0, 0). Add a Camera3D node, or put a THREE camera in a node with this.add(camera)";
var _projection = new THREE.Matrix4();
var _projectionInverse = new THREE.Matrix4();
/**
* Visits the objects the game put in tree.scene, depth first in children order, until `visit` returns true. The
* objects the engine made for nodes (parts: an asset's model with all in it, a mesh, a light node's light, the
* default lights) are not the game's: the walk goes into none of them, and visits one only when it is a Camera3D's
* lens. A CubeCamera's six cameras draw its cube map, not the game: the walk does not go into it either.
*/
function walkGame(tree, visit) {
	const walk = (o) => {
		if (isPart(o) && o !== tree.root) return o.parent instanceof Camera3D && o.parent.camera === o && visit(o) === true;
		if (visit(o) === true) return true;
		if (o.type === "CubeCamera") return false;
		for (const c of o.children) if (walk(c)) return true;
		return false;
	};
	walk(tree.scene);
}
function makeDefaultLights() {
	const g = new THREE.Group();
	g.name = "default-lights";
	const hemi = new THREE.HemisphereLight("#dfefff", "#5c5145", 1.1);
	const sun = new THREE.DirectionalLight("#fff4e0", 2.4);
	sun.name = "sun";
	sun.castShadow = true;
	sun.shadow.mapSize.set(2048, 2048);
	sun.shadow.bias = -5e-4;
	sun.shadow.normalBias = .02;
	const c = sun.shadow.camera;
	c.left = -20;
	c.right = 20;
	c.top = 20;
	c.bottom = -20;
	c.near = 1;
	c.far = 150;
	g.add(hemi, sun, sun.target);
	markPart(g, hemi, sun, sun.target);
	return g;
}
function followCamera(lights, cam) {
	const sun = lights.getObjectByName("sun");
	cam.updateWorldMatrix(true, false);
	const p = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
	const dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
	const focus = p.addScaledVector(dir, 12);
	sun.target.position.copy(focus);
	sun.position.copy(focus).add(new THREE.Vector3(18, 40, 24));
	sun.target.updateMatrixWorld();
}
var sky = null;
function defaultSky() {
	sky ??= gradient("#7fb2e5", "#dfe9f2");
	return sky;
}
var currentEngine = null;
/** The engine of this page (playtests use it). */
function getEngine() {
	return currentEngine;
}
/** @internal */
function setEngine(e) {
	currentEngine = e;
}
export { StaticBody3D as $, coerceParam as A, WorldEnvironment as B, ownUniforms as C, uniformProblem as D, shaderFor as E, DirectionalLight3D as F, print as G, texturesLoaded as H, MeshInstance3D as I, CharacterBody3D as J, AnimatableBody3D as K, OmniLight3D as L, resolveShaderParams as M, shaderStatus as N, wrongKind as O, Camera3D as P, RigidBody3D as Q, SpotLight3D as R, materialShaders as S, locate as St, runPass as T, SceneTree as U, gradient as V, getTree as W, CollisionShape3D as X, CollisionObject3D as Y, RayCast3D as Z, Asset as _, asEngineUntilDone as _t, walkGame as a, isKeyCode as at, floatTarget as b, io as bt, timeline as c, builtinOf as ct, stageIds as d, isBuiltin as dt, isPart as et, AudioStreamPlayer3D as f, isScene as ft, SpatialGrid as g, asEngine as gt, MultiMesh3D as h, propNames as ht, setEngine as i, isDeviceName as it, paramSpecText as j, PREVIEW_MESHES as k, clickEntries as l, builtinProps as lt, ScreenEffect as m, pathOf as mt, getEngine as n, ScriptedInput as nt, stateHash as o, Node3D as ot, EffectStack as p, node as pt, Area3D as q, readGameHeader as r, KEY_CODE_EXAMPLES as rt, stateSnapshot as s, applyProps as st, Engine as t, Input as tt, devices as u, fieldsOf as ut, declareAsset as v, Random as vt, placeholderMaterial as w, glslFailure as x, natives as xt, drawInto as y, withNativeRandom as yt, Timer as z };
