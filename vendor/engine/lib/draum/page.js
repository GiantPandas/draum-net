import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { A as coerceParam, C as ownUniforms, D as uniformProblem, E as shaderFor, H as texturesLoaded, I as MeshInstance3D, M as resolveShaderParams, N as shaderStatus, O as wrongKind, P as Camera3D, S as materialShaders, St as locate, T as runPass, V as gradient, _ as Asset, _t as asEngineUntilDone, a as walkGame, b as floatTarget, bt as io, c as timeline, ct as builtinOf, dt as isBuiltin, et as isPart, ft as isScene, gt as asEngine, h as MultiMesh3D, i as setEngine, it as isDeviceName, j as paramSpecText, k as PREVIEW_MESHES, lt as builtinProps, m as ScreenEffect, mt as pathOf, o as stateHash, ot as Node3D, p as EffectStack, pt as node, s as stateSnapshot, st as applyProps, t as Engine, u as devices, ut as fieldsOf, v as declareAsset, w as placeholderMaterial, x as glslFailure, xt as natives, y as drawInto, yt as withNativeRandom } from "./engine-DQ8dUvIe.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import { t as engine_exports } from "./engine-CnmMKPvu.js";
import { a as takeTests, c as classFiles, d as notableNodes, f as propsNow, g as snapshot, h as setField, i as runOne, l as evalPath, m as serial, p as scriptName, s as brief, u as inspect } from "./test-CS3vYPJV.js";
import { InstancedMesh2 } from "@three.ez/instanced-mesh";
// src/engine/editor.ts
var isNodeClass = (v) => typeof v === "function" && (v === Node3D || v.prototype instanceof Node3D);
/** A game file that holds scripts: scripts/** and any other .js that is not the game, a scene, an asset, a shader or a playtest. */
function isScriptFile(path) {
	if (!/\.m?js$/.test(path) || path === "game.js" || path.startsWith("playtests/")) return false;
	return !/\.(scene|asset|shader|test)\.m?js$/.test(path);
}
/**
* The node under a point of the view (0–1, from the top left), nearest first. A MultiMesh3D gives the instance hit.
* Otherwise the first node up from the hit that is named, or with `anyNode` (edit mode) any node a scene made.
*/
function pickNode(engine, x, y, anyNode) {
	const t = engine.tree;
	if (!t) return null;
	const cam = engine.viewCamera(t);
	const ray = new THREE.Raycaster();
	engine.atViewAspect(cam, () => ray.setFromCamera(new THREE.Vector2(x * 2 - 1, -(y * 2 - 1)), cam));
	for (const h of ray.intersectObject(t.root, true)) for (let o = h.object; o; o = o.parent) {
		if (o instanceof MultiMesh3D) return {
			id: o.id,
			instance: h.instanceId ?? null,
			point: serial(h.point)
		};
		if (o instanceof Node3D && o !== t.root && (anyNode ? o._sites.length > 0 : !!o.name)) return {
			id: o.id,
			instance: null,
			point: serial(h.point)
		};
	}
	return null;
}
var transformOf = (n) => ({
	position: n.position.toArray(),
	rotation: [
		n.rotation.x,
		n.rotation.y,
		n.rotation.z
	],
	scale: n.scale.toArray()
});
/** The grid on the ground (1 m and 10 m lines) and the X (red), Y (green) and Z (blue) axes through the origin. */
function makeGrid() {
	const g = new THREE.Group();
	g.name = "editor-grid";
	const fade = (grid, opacity) => {
		const m = grid.material;
		Object.assign(m, {
			transparent: true,
			opacity,
			depthWrite: false,
			toneMapped: false
		});
		return grid;
	};
	g.add(fade(new THREE.GridHelper(200, 200, "#c8ced8", "#c8ced8"), .22), fade(new THREE.GridHelper(200, 20, "#dde2ea", "#dde2ea"), .5));
	const axis = (a, b, color) => {
		const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...a), new THREE.Vector3(...b)]);
		return new THREE.Line(geo, new THREE.LineBasicMaterial({
			color,
			transparent: true,
			opacity: .8,
			depthWrite: false,
			toneMapped: false
		}));
	};
	g.add(axis([
		-100,
		.002,
		0
	], [
		100,
		.002,
		0
	], "#e5484d"), axis([
		0,
		.002,
		-100
	], [
		0,
		.002,
		100
	], "#3e8bff"), axis([
		0,
		-100,
		0
	], [
		0,
		100,
		0
	], "#46c35a"));
	g.position.y = .005;
	return g;
}
function makeEditor(engine, host) {
	let enabled = false;
	let selected = null;
	let tool = "select";
	let before = null;
	let restore = null;
	const listeners = /* @__PURE__ */ new Set();
	let scanning = null;
	let scanned = [];
	const { cam, orbit, gizmo, overlay, box, boxHelper } = withNativeRandom(() => {
		const cam = new THREE.PerspectiveCamera(60, engine.header.view[0] / engine.header.view[1], .05, 4e3);
		cam.name = "editor-camera";
		const orbit = new OrbitControls(cam, engine.stage);
		orbit.enabled = false;
		const gizmo = new TransformControls(cam, engine.stage);
		gizmo.enabled = false;
		const overlay = new THREE.Scene();
		overlay.name = "editor-overlay";
		const box = new THREE.Box3();
		const boxHelper = new THREE.Box3Helper(box, new THREE.Color("#ffa53d"));
		Object.assign(boxHelper.material, {
			depthTest: false,
			transparent: true,
			opacity: .9,
			toneMapped: false
		});
		boxHelper.renderOrder = 998;
		boxHelper.visible = false;
		overlay.add(makeGrid(), boxHelper, gizmo.getHelper());
		return {
			cam,
			orbit,
			gizmo,
			overlay,
			box,
			boxHelper
		};
	});
	const emit = (e) => {
		for (const fn of [...listeners]) fn(e);
	};
	const find = (id) => {
		const n = engine.tree?.root.getObjectById(id);
		return n instanceof Node3D ? n : null;
	};
	const attach = () => {
		if (enabled && selected && tool !== "select") gizmo.attach(selected);
		else gizmo.detach();
	};
	/** After moving the camera: turn it to the target and update its matrices now, so a pick right after sees the new view. */
	const aimed = () => {
		orbit.update();
		cam.updateMatrixWorld();
	};
	gizmo.addEventListener("dragging-changed", (e) => {
		orbit.enabled = enabled && !e.value;
	});
	gizmo.addEventListener("mouseDown", () => {
		if (selected) before = transformOf(selected);
	});
	gizmo.addEventListener("objectChange", () => {
		if (selected && gizmo.dragging) emit({
			type: "drag",
			id: selected.id,
			...transformOf(selected)
		});
	});
	gizmo.addEventListener("mouseUp", () => {
		if (selected && before) emit({
			type: "commit",
			id: selected.id,
			before,
			after: transformOf(selected)
		});
		before = null;
	});
	let down = null;
	natives.listen(engine.stage, "pointerdown", (ev) => {
		const e = ev;
		down = enabled && e.button === 0 ? {
			x: e.clientX,
			y: e.clientY,
			gizmo: gizmo.dragging
		} : null;
	});
	natives.listen(engine.stage, "pointerup", (ev) => {
		const e = ev;
		const d = down;
		down = null;
		if (!enabled || !d || d.gizmo || e.button !== 0 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
		const r = engine.stage.getBoundingClientRect();
		const hit = pickNode(engine, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, true);
		emit({
			type: "pick",
			...hit ?? {
				id: null,
				instance: null,
				point: null
			}
		});
	});
	const swallow = (e) => e.stopPropagation();
	let unswallow = [];
	const poseFromView = () => {
		const t = engine.tree;
		if (!t) return {
			position: [
				0,
				6,
				12
			],
			target: [
				0,
				0,
				0
			],
			fov: 60
		};
		const base = engine.viewCamera(t);
		base.updateWorldMatrix(true, false);
		const p = new THREE.Vector3().setFromMatrixPosition(base.matrixWorld);
		const target = p.clone().add(new THREE.Vector3(0, 0, -10).transformDirection(base.matrixWorld));
		return {
			position: p.toArray(),
			target: target.toArray(),
			fov: base.fov ?? 60
		};
	};
	const editor = {
		get enabled() {
			return enabled;
		},
		/**
		* Edit mode on: holds the game, renders through an orbit camera (at `pose`, or where the view is now), shows the
		* grid, the selection's box and the gizmo, hides the HUD. Off: the hold, the camera and the HUD as they were.
		*/
		enable(on = true, pose) {
			if (!on) return editor.disable();
			if (!enabled) {
				restore = {
					hold: engine.hold,
					camera: engine.overrideCamera,
					hud: engine.ui.root.style.visibility
				};
				const start = pose ?? poseFromView();
				enabled = true;
				engine.hold = true;
				host.suspendFree(true);
				engine.ui.root.style.visibility = "hidden";
				unswallow = [natives.listen(window, "keydown", swallow, { capture: true }), natives.listen(window, "mousedown", swallow, { capture: true })];
				engine.overrideCamera = cam;
				orbit.enabled = true;
				gizmo.enabled = true;
				editor.setCameraPose(start);
				attach();
			} else if (pose) editor.setCameraPose(pose);
		},
		disable() {
			if (!enabled) return;
			enabled = false;
			orbit.enabled = false;
			gizmo.enabled = false;
			attach();
			for (const off of unswallow) off();
			unswallow = [];
			if (restore) {
				engine.hold = restore.hold;
				engine.overrideCamera = restore.camera;
				engine.ui.root.style.visibility = restore.hud;
			}
			host.suspendFree(false);
			restore = null;
		},
		/** Selects a node by id (null for none). False when the tree has no such node. */
		select(id) {
			selected = id === null ? null : find(id);
			attach();
			return id === null || !!selected;
		},
		selected() {
			return selected?.id ?? null;
		},
		setTool(t) {
			tool = t;
			if (t !== "select") gizmo.setMode(t === "move" ? "translate" : t);
			attach();
		},
		setSpace(space) {
			gizmo.setSpace(space);
		},
		/** Snap steps: move in metres, rotate in radians, scale in units; null (or a missing key) for none. */
		setSnap(snap) {
			gizmo.setTranslationSnap(snap?.move ?? null);
			gizmo.setRotationSnap(snap?.rotate ?? null);
			gizmo.setScaleSnap(snap?.scale ?? null);
		},
		/** Points the camera at a node and backs off until it fits the view. */
		focus(id) {
			const n = find(id);
			if (!n) return false;
			const b = new THREE.Box3().setFromObject(n);
			if (b.isEmpty()) b.setFromCenterAndSize(n.globalPosition, new THREE.Vector3(1, 1, 1));
			const s = b.getBoundingSphere(new THREE.Sphere());
			const dir = cam.position.clone().sub(orbit.target);
			if (dir.lengthSq() < 1e-8) dir.set(0, .5, 1);
			const dist = Math.max(s.radius, .5) / Math.sin(THREE.MathUtils.degToRad(cam.fov) / 2);
			orbit.target.copy(s.center);
			cam.position.copy(s.center).addScaledVector(dir.normalize(), dist);
			aimed();
			return true;
		},
		cameraPose() {
			return {
				position: cam.position.toArray(),
				target: orbit.target.toArray(),
				fov: cam.fov
			};
		},
		setCameraPose(pose) {
			cam.position.set(...pose.position);
			orbit.target.set(...pose.target);
			if (pose.fov) {
				cam.fov = pose.fov;
				cam.updateProjectionMatrix();
			}
			aimed();
		},
		/** Moves, turns or scales a node now (local space, rotation in radians): the gizmo's live preview, from the dev page. */
		setTransform(id, t) {
			const n = find(id);
			if (!n) return false;
			applyProps(n, {
				position: t.position,
				rotation: t.rotation,
				scale: t.scale
			});
			return true;
		},
		/** Listens to the editor's events (drag, commit, pick). Returns a function that stops. */
		on(fn) {
			listeners.add(fn);
			return () => listeners.delete(fn);
		},
		/** The node under a point of the view (0–1 from the top left): any node a scene made, not only named ones. */
		pick(x, y) {
			return pickNode(engine, x, y, true);
		},
		/**
		* The node classes a scene can use: draum's built-ins and every class extending Node3D that the game's script
		* files export (each one is imported once; the dev page loads the list before the game starts).
		*/
		classes() {
			scanning ??= scan();
			return scanning;
		},
		/** The props of a type with their defaults: every node's, its built-in type's, its script's fields. Null for an unknown name. */
		propsOf(name) {
			const cls = classNamed(name);
			return cls ? propsNow(withNativeRandom(() => new cls())) : null;
		},
		/** @internal after the game's frame: draws the helpers over it with the same camera, keeping the frame's render counts. */
		_drawOverlay() {
			const r = engine.renderer;
			if (!enabled || !r) return;
			if (selected && !selected.isInsideTree()) editor.select(null);
			if (selected) {
				box.setFromObject(selected);
				if (box.isEmpty()) box.setFromCenterAndSize(selected.globalPosition, new THREE.Vector3(.25, .25, .25));
			}
			boxHelper.visible = !!selected;
			const counts = { ...r.info.render };
			const autoClear = r.autoClear;
			r.autoClear = false;
			withNativeRandom(() => r.render(overlay, cam));
			r.autoClear = autoClear;
			Object.assign(r.info.render, counts);
		}
	};
	function classNamed(name) {
		for (const v of Object.values(engine_exports)) if (isNodeClass(v) && isBuiltin(v) && v.name === name) return v;
		for (const s of scanned) if (s.info.name === name || s.info.export === name) return s.cls;
		let found = null;
		engine.tree?.root.traverse((o) => {
			if (!found && o instanceof Node3D && o.constructor.name === name) found = o.constructor;
		});
		return found;
	}
	function info(cls, kind, from) {
		let fields = {};
		try {
			const n = withNativeRandom(() => new cls());
			const rec = n;
			const keys = kind === "builtin" ? cls === Node3D ? [] : builtinProps(cls) : fieldsOf(n);
			fields = Object.fromEntries(keys.map((k) => [k, serial(rec[k])]).filter(([, v]) => v !== void 0));
		} catch (e) {
			console.warn(`${cls.name}: a new instance threw, so its fields are not listed: ${e.message}`);
		}
		return {
			name: cls.name,
			kind,
			from,
			base: Object.getPrototypeOf(cls)?.name || null,
			fields
		};
	}
	async function scan() {
		const out = [];
		const seen = /* @__PURE__ */ new Set();
		for (const v of Object.values(engine_exports)) {
			if (!isNodeClass(v) || !isBuiltin(v) || seen.has(v)) continue;
			seen.add(v);
			out.push(info(v, "builtin", "draum"));
		}
		const found = [];
		for (const file of engine.source.files.filter(isScriptFile)) {
			let mod;
			try {
				mod = await engine.source.import(file);
			} catch (e) {
				console.warn(`${file} did not load, so its classes are not listed: ${e.message}`);
				continue;
			}
			for (const [name, v] of Object.entries(mod)) {
				if (!isNodeClass(v) || isBuiltin(v) || seen.has(v)) continue;
				seen.add(v);
				classFiles.set(v, file);
				const c = info(v, "script", file);
				if (name !== v.name) c.export = name;
				found.push({
					info: c,
					cls: v
				});
				out.push(c);
			}
		}
		scanned = found;
		return out;
	}
	return editor;
}
// src/engine/report.ts
/** Raw objects listed under one node (or in tree.scene); the rest are counted. */
var RAW_LIMIT = 10;
/** The three.js objects a script put right under `o`: not nodes, and not a node's own parts (its mesh, lens, lights). */
function rawChildren(o) {
	return o.children.filter((c) => !(c instanceof Node3D) && !isPart(c));
}
/** Tree rows for raw objects, at most RAW_LIMIT, then one row that counts the rest. */
function rawRows(objs, at) {
	const rows = objs.slice(0, RAW_LIMIT).map((o) => {
		const e = {
			name: o.name,
			type: `${o.type} (raw)`,
			raw: true
		};
		if (o.position.lengthSq() > 0) e.position = serial(o.position);
		if (!o.visible) e.hidden = true;
		e.at = at(o);
		return e;
	});
	const more = objs.length - RAW_LIMIT;
	if (more > 0) rows.push({
		name: "",
		type: `… ${more} more raw object${more > 1 ? "s" : ""}`,
		raw: true,
		at: "raw three.js objects"
	});
	return rows;
}
/** Who added each raw object to tree.scene, as the tree records it (from the scene-lifetime records, when present). */
function rawOwner(tree, o) {
	const owner = tree._rawOwners?.get(o);
	return owner ? `added by ${pathOf(owner, tree.root)}` : "raw three.js object";
}
/** What a node goes by in paths and refs: its name, or its type when it has none (as Godot's tree shows it). */
var label = (n) => n.name || n.type;
/** Every node under the root in tree order (depth first, as tree lists them and tree.find() searches). */
function allNodes(tree) {
	const out = [];
	const walk = (n) => {
		for (const c of n.getChildren()) {
			out.push(c);
			walk(c);
		}
	};
	walk(tree.root);
	return out;
}
/** The nodes by what they go by (name, or type for nodes with none), each list in tree order. */
function byLabel(tree) {
	const out = /* @__PURE__ */ new Map();
	for (const n of allNodes(tree)) {
		const list = out.get(label(n));
		if (list) list.push(n);
		else out.set(label(n), [n]);
	}
	return out;
}
/** For each node whose name (or type) several nodes share: its ref, `Coin#3` for the third in tree order. */
function repeatedRefs(tree) {
	const refs = /* @__PURE__ */ new Map();
	for (const [name, list] of byLabel(tree)) if (list.length > 1) list.forEach((n, i) => refs.set(n, `${name}#${i + 1}`));
	return refs;
}
/**
* The tree under the root (autoloads and the scene): the nodes, each with the raw three.js objects a script put under
* it after its child nodes, and last a `tree.scene (outside nodes)` entry for raw objects added to tree.scene itself.
* A node's own parts (an asset's model, a mesh, a camera's lens, lights) are left out.
*/
function nodeTree(tree, perParent = 100) {
	const refs = repeatedRefs(tree);
	const walk = (n) => {
		const e = {
			name: n.name,
			type: n.type
		};
		const ref = refs.get(n);
		if (ref) e.ref = ref;
		const script = scriptName(n);
		if (script) e.script = script;
		if (n.position.lengthSq() > 0) e.position = serial(n.position);
		if (n._at) e.at = n._at;
		if (n instanceof Asset) {
			e.asset = n.src;
			e.status = n.status;
		}
		if (n instanceof MultiMesh3D) {
			e.asset = n.src;
			e.instances = n.count;
			e.active = n.activeCount();
		}
		if (!n.visible) e.hidden = true;
		const kids = n.getChildren();
		const raw = rawRows(rawChildren(n), () => "raw three.js object");
		if (kids.length || raw.length) {
			e.children = [...kids.slice(0, perParent).map(walk), ...raw];
			if (kids.length > perParent) e.more = kids.length - perParent;
		}
		return e;
	};
	const out = tree.root.getChildren().map(walk);
	const outside = rawChildren(tree.scene);
	if (outside.length) out.push({
		name: "tree.scene (outside nodes)",
		type: "Scene",
		raw: true,
		at: "objects added to tree.scene, not to a node",
		children: rawRows(outside, (o) => rawOwner(tree, o))
	});
	return out;
}
/** Adds the raw objects to the dev page's tree (in place), listed as `nodeTree` lists them. */
function withRawRows(tree, root) {
	const rows = (objs) => objs.slice(0, RAW_LIMIT).map((o) => ({
		id: o.id,
		name: o.name,
		type: o.type
	}));
	const nodes = /* @__PURE__ */ new Map();
	tree.root.traverse((o) => {
		if (o instanceof Node3D) nodes.set(o.id, o);
	});
	const walk = (e) => {
		const raw = rawChildren(nodes.get(e.id));
		if (raw.length) e.raw = rows(raw);
		if (raw.length > RAW_LIMIT) e.rawMore = raw.length - RAW_LIMIT;
		for (const c of e.children ?? []) walk(c);
	};
	walk(root);
	const out = root;
	const outside = rawChildren(tree.scene);
	if (outside.length) out.outside = rows(outside);
	if (outside.length > RAW_LIMIT) out.outsideMore = outside.length - RAW_LIMIT;
	return out;
}
/** Whether a node's path ends in these names (or types, for nodes with none); `fromRoot`: the path starts at the root. */
function pathIs(tree, n, parts, fromRoot) {
	let o = n;
	for (let i = parts.length - 1; i >= 0; i--) {
		if (!(o instanceof Node3D) || o === tree.root || label(o) !== parts[i]) return false;
		o = o.parent;
	}
	return !fromRoot || o === tree.root;
}
/**
* A node by ref, as `draum inspect` takes it: a name (`Walker`), or a path of names that ends anywhere in the tree
* (`Walker/CollisionShape3D`, `Level/Coin`; with a leading slash it starts at the root: `/Main/Walker`). A node with no
* name goes by its type. `#n` picks the node tree shows as `Name#n`: the n-th that goes by the name, in tree order
* (`Coin#3`, `Level/Coin#3`). Without it, the first that matches. A name that itself has `#n` in it is found as written.
*/
function findByRef(tree, ref) {
	const labels = byLabel(tree);
	const refOf = (n) => {
		const list = labels.get(label(n));
		return list.length > 1 ? `${label(n)}#${list.indexOf(n) + 1}` : label(n);
	};
	const find = (base, index) => {
		const parts = base.split("/").filter(Boolean);
		const matches = parts.length ? (labels.get(parts[parts.length - 1]) ?? []).filter((n) => pathIs(tree, n, parts, base.startsWith("/"))) : [];
		const node = index === null ? matches[0] ?? null : labels.get(parts[parts.length - 1])?.[index - 1] ?? null;
		const found = node && matches.includes(node) ? node : null;
		return {
			node: found,
			base,
			matches: matches.map(refOf),
			ref: found ? refOf(found) : null
		};
	};
	const m = ref.match(/^(.*?)#(\d+)$/);
	const asWritten = find(ref, null);
	return asWritten.node || !m ? asWritten : find(m[1], Number(m[2]));
}
/** Everything `draum inspect` prints about one node: the inspector's data, its built-in props, its signals with how many handlers, its children and where it was made. */
function describeNode(tree, n) {
	const rec = n;
	const props = {};
	const base = builtinOf(n.constructor);
	if (base !== Node3D) for (const k of builtinProps(base)) props[k] = brief(rec[k]);
	const refs = repeatedRefs(tree);
	const state = inspect(tree, n.id);
	for (const k of Object.keys(state.fields ?? {})) {
		const v = rec[k];
		if (v?.isObject3D && !(v instanceof Node3D)) state.fields[k] = { class: `${v.type}${v.name ? ` "${v.name}"` : ""} at (${serial(v.position).join(", ")})` };
	}
	return {
		...state,
		name: n.name || n.type,
		at: n._at ?? null,
		placedBy: n._sites.slice(0, -1),
		props,
		signals: n._signals ? [...n._signals].filter(([, set]) => set.size > 0).map(([name, set]) => ({
			name,
			handlers: set.size
		})) : [],
		children: n.getChildren().map((c) => ({
			name: refs.get(c) ?? label(c),
			type: c.type,
			...scriptName(c) ? { script: scriptName(c) } : {}
		}))
	};
}
/** The camera the game draws from (`cam`, null for none: the default camera `fallback` draws), for reports. */
function cameraInfo(tree, cam, fallback) {
	if (!cam) return {
		source: "default",
		name: "",
		path: null,
		type: fallback.type,
		position: serial(fallback.position)
	};
	const lens = cam.parent instanceof Camera3D && cam.parent.camera === cam ? cam.parent : null;
	let holder = cam.parent;
	while (holder && !(holder instanceof Node3D)) holder = holder.parent;
	return {
		source: lens ? "Camera3D" : tree.camera === cam ? "tree.camera" : "raw",
		name: lens ? lens.name || lens.type : cam.name,
		path: holder && holder !== tree.root ? pathOf(holder, tree.root) : null,
		type: cam.type,
		position: serial((lens ?? cam).position)
	};
}
/**
* Lights the game put in tree.scene (`new THREE.HemisphereLight()` added by a script): they turn the default lights
* off. The lights a node made are not counted, nor those in an asset's model, as the draw finds them (walkGame).
*/
function rawLightCount(tree) {
	let n = 0;
	walkGame(tree, (o) => {
		if (o.isLight) n++;
	});
	return n;
}
/**
* Makes every scene of the game once, as `instantiate()` does, without adding it to the tree: no ready(), no ticks. A
* prop a scene gets wrong throws here, in any scene, not only the one that runs.
*/
function instanceScenes(engine) {
	return [...engine.scenes].map(([path, scene]) => {
		try {
			const made = scene.instantiate();
			let nodes = 0;
			made.traverse((o) => {
				if (o instanceof Node3D) nodes++;
			});
			return {
				path,
				nodes
			};
		} catch (e) {
			return {
				path,
				error: locate(e)
			};
		}
	});
}
var pixel = /* @__PURE__ */ new Uint8Array(4);
/**
* Draws the current state and times it. Engine.render() calls tree.prepareRender() itself, so its time is taken by
* wrapping it on the tree for this one call. A one-pixel readPixels after the frame blocks until the GPU has drawn it,
* which gives the GPU's share.
*/
function timedFrame(engine) {
	const tree = engine.tree;
	const r = engine.renderer;
	if (!tree || !r) return null;
	let prepare = 0;
	const own = tree.prepareRender;
	tree.prepareRender = function() {
		const a = natives.now();
		own.call(this);
		prepare += natives.now() - a;
	};
	const start = natives.now();
	try {
		engine.render();
	} finally {
		delete tree.prepareRender;
	}
	const cpu = natives.now() - start - prepare;
	const gl = r.getContext();
	const g = natives.now();
	gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
	return {
		prepareMs: prepare,
		renderMs: cpu,
		gpuMs: natives.now() - g,
		...engine.renderInfo()
	};
}
/** Frame timings added up over a run. */
var FrameMeter = class {
	engine;
	n = 0;
	first = null;
	sum = {
		prepare: 0,
		render: 0,
		gpu: 0,
		total: 0,
		drawCalls: 0,
		triangles: 0
	};
	max = {
		total: 0,
		at: 0,
		drawCalls: 0,
		triangles: 0
	};
	size = [0, 0];
	constructor(engine) {
		this.engine = engine;
	}
	/** Draws a frame now, timed, and counts it. */
	frame() {
		const f = timedFrame(this.engine);
		if (!f) return null;
		const total = f.prepareMs + f.renderMs + f.gpuMs;
		const v = this.engine.renderer.getDrawingBufferSize(new THREE.Vector2());
		this.size = [v.x, v.y];
		if (this.first === null) {
			this.first = total;
			return f;
		}
		this.n++;
		this.sum.prepare += f.prepareMs;
		this.sum.render += f.renderMs;
		this.sum.gpu += f.gpuMs;
		this.sum.total += total;
		this.sum.drawCalls += f.drawCalls;
		this.sum.triangles += f.triangles;
		if (total > this.max.total) {
			this.max.total = total;
			this.max.at = this.engine.tree?.time ?? 0;
		}
		this.max.drawCalls = Math.max(this.max.drawCalls, f.drawCalls);
		this.max.triangles = Math.max(this.max.triangles, f.triangles);
		return f;
	}
	summary() {
		if (this.first === null) return null;
		const n = Math.max(1, this.n);
		const r = (x) => Math.round(x * 1e3) / 1e3;
		return {
			frames: this.n,
			firstMs: r(this.first),
			width: this.size[0],
			height: this.size[1],
			avgMs: r(this.sum.total / n),
			maxMs: r(this.max.total),
			maxAt: r(this.max.at),
			prepareMs: r(this.sum.prepare / n),
			renderMs: r(this.sum.render / n),
			gpuMs: r(this.sum.gpu / n),
			drawCalls: Math.round(this.sum.drawCalls / n),
			maxDrawCalls: this.max.drawCalls,
			triangles: Math.round(this.sum.triangles / n),
			maxTriangles: this.max.triangles
		};
	}
};
// src/engine/shader-check.ts
/**
* Every node that draws with a shader: each node of every scene (made once, nothing run), and each node() call of the
* game's scripts that names one as a literal, wherever it is. Once per node() call and params.
*/
async function sitesOf(engine) {
	const out = /* @__PURE__ */ new Map();
	for (const [scenePath, scene] of engine.scenes) {
		let made;
		try {
			made = scene.instantiate();
		} catch {
			continue;
		}
		made.traverse((o) => {
			if (o instanceof Node3D) collect(engine, o, o._at ?? scenePath, out);
		});
	}
	const made = new Set([...out.values()].map((s) => s.at));
	for (const use of await scriptUses(engine)) if (!made.has(use.at)) collect(engine, use.made, use.at, out, use.script);
	return [...out.values()];
}
/** The sites of one node: its shader, or the shaders its `materials` put on the asset's parts. */
function collect(engine, o, at, out, script = o.constructor.name !== o.type ? o.constructor.name : void 0) {
	const named = {
		node: o.name || o.type,
		type: o.type,
		script
	};
	const add = (shader, params, extra) => {
		const key = `${shader}|${at}|${JSON.stringify(params)}`;
		const have = out.get(key);
		if (have) {
			for (const p of extra.parts ?? []) if (!have.parts.some((q) => q.name === p.name)) have.parts.push(p);
			return;
		}
		out.set(key, {
			shader,
			at,
			...named,
			params,
			parts: [],
			instanced: false,
			...extra
		});
	};
	if (o instanceof MeshInstance3D && o.shader) add(o.shader, o.params, {
		mesh: o.mesh,
		base: o.material
	});
	else if (o instanceof ScreenEffect && o.shader) add(o.shader, o.params, {});
	else if (o instanceof Asset || o instanceof MultiMesh3D) {
		let m;
		let loaded;
		try {
			m = materialShaders(o.materials, o.constructor.name);
			loaded = engine.assets.get(o.src, o.params);
		} catch {
			return;
		}
		if (!Object.keys(m).length || loaded.status === "broken") return;
		const shaders = m;
		loaded.result.root.traverse((p) => {
			const mesh = p;
			if (!mesh.isMesh) return;
			for (const mat of [mesh.material].flat()) {
				const use = shaderFor(shaders, mesh.name, mat.name);
				if (!use) continue;
				const shader = use.shader;
				add(shader, use.params ?? {}, {
					src: loaded.src,
					loaded,
					instanced: o instanceof MultiMesh3D,
					parts: [{
						name: mesh.name || mat.name || "(unnamed)",
						skinned: !!mesh.isSkinnedMesh
					}],
					draws: (me, ma) => shaderFor(shaders, me.name, ma.name)?.shader === shader
				});
			}
		});
	}
}
/** The built-in node types that draw with a shader, as draum exports them. */
var SHADER_NODES = {
	MeshInstance3D,
	ScreenEffect,
	Asset,
	MultiMesh3D
};
/** How long check waits for a script no scene imported to load (its top-level await may wait for what never comes). */
var SCRIPT_LOAD_MS = 2e3;
/**
* The node() calls of the game's scripts (and scene files) whose props name a shader as a literal (`shader`, or an
* Asset's or MultiMesh3D's `materials`), anywhere in the file: a bullet a method makes is a use too. Each is made from
* its call's literal props (props written as code are left out) and named by the call's file:line:col, as a scene's
* node is. A class the file keeps to itself is made as the built-in type it extends, named by the class. A file whose
* import throws (the game reports that where it imports the file), or that has not loaded after SCRIPT_LOAD_MS, is left
* out.
*/
async function scriptUses(engine) {
	const { outline } = await import("./scene-source-Zz36oj6V.js");
	const importOnce = async (path) => {
		let timer = 0;
		try {
			return await asEngineUntilDone(() => Promise.race([engine.source.import(path), new Promise((resolve) => timer = natives.setTimeout(() => resolve(null), SCRIPT_LOAD_MS))]));
		} catch {
			return null;
		} finally {
			natives.clearTimeout(timer);
		}
	};
	const loads = /* @__PURE__ */ new Map();
	const load = (path) => {
		if (!loads.has(path)) loads.set(path, importOnce(path));
		return loads.get(path);
	};
	const calls = [];
	for (const file of engine.source.files) {
		if (!/\.m?js$/.test(file) || /\.(shader|asset)\.m?js$/.test(file) || /\.test\.m?js$/.test(file) || file.startsWith("playtests/")) continue;
		const text = await engine.source.text(file);
		if (text === null) continue;
		const o = outline(text, file);
		for (const call of Object.values(o.calls)) {
			const props = Object.fromEntries(call.props.entries.filter((e) => e.value !== void 0).map((e) => [e.key, e.value]));
			if (typeof props.shader !== "string" && props.materials === void 0) continue;
			const from = call.type.import;
			let type;
			let script;
			if (from?.from === "draum") type = SHADER_NODES[from.imported];
			else if (call.type.name && (!from || from.path)) {
				const mod = await load(from?.path ?? file);
				if (!mod) continue;
				type = mod[from?.imported ?? call.type.name];
				if (type === void 0 && !from) {
					type = await builtinBase(text, file, call.type.name, o.imports, load);
					script = call.type.name;
				}
			}
			if (!(typeof type === "function" && type.prototype instanceof Node3D) && !isScene(type)) continue;
			try {
				calls.push({
					at: `${file}:${call.id}`,
					scene: node(type, props),
					script
				});
			} catch {}
		}
	}
	await engine.assets.loadDeclared();
	const out = [];
	for (const { at, scene, script } of calls) try {
		out.push({
			at,
			made: scene.instantiate(),
			script
		});
	} catch {}
	return out;
}
/**
* The built-in node type a class of a game file extends when the file does not export it (`class Shell extends
* MeshInstance3D`), read from the file's text: through the file's own classes to an import of draum's or of a game
* file's class, or to a class the file exports.
*/
async function builtinBase(text, file, name, imports, load) {
	const acorn = await import("./acorn-BLxrWoGQ.js");
	const supers = /* @__PURE__ */ new Map();
	for (const st of acorn.parse(text, {
		ecmaVersion: "latest",
		sourceType: "module"
	}).body) {
		const d = st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration" ? st.declaration : st;
		if (d?.type === "ClassDeclaration" && d.id) supers.set(d.id.name, d.superClass);
	}
	const imported = new Map(imports.flatMap((i) => i.names.map((n) => [n.local, {
		from: i.from,
		path: i.path,
		name: n.imported
	}])));
	const seen = /* @__PURE__ */ new Set();
	for (let n = name; !seen.has(n);) {
		seen.add(n);
		const sup = supers.get(n);
		if (sup?.type !== "Identifier") return void 0;
		n = sup.name;
		const imp = imported.get(n);
		if (imp?.from === "draum") return SHADER_NODES[imp.name];
		const cls = imp ? imp.path && (await load(imp.path))?.[imp.name] : (await load(file))?.[n];
		if (typeof cls === "function") return builtinOf(cls);
		if (imp) return void 0;
	}
}
var publicSite = ({ shader, at, node, type, script, params, src, parts, instanced }) => ({
	shader,
	at,
	node,
	type,
	script,
	params,
	src,
	parts,
	instanced
});
/** `scenes/x.scene.js:12:3 Name (Script: Type)` */
function siteText(s) {
	return `${s.at} ${s.node}${s.script ? ` (${s.script}: ${s.type})` : s.node !== s.type ? ` (${s.type})` : ""}`;
}
var programOf = (r, m) => r.properties.get(m).currentProgram ?? null;
/** Records the program each part is drawn with (per material, for parts with several). */
function capture(o, r, into) {
	const own = o.onAfterRender;
	o.onAfterRender = function(renderer, scene, camera, geometry, material, group) {
		const p = programOf(r, material);
		if (p) {
			if (!into.has(o)) into.set(o, /* @__PURE__ */ new Map());
			into.get(o).set(material, p);
		}
		own.call(this, renderer, scene, camera, geometry, material, group);
	};
}
function pixels(r, t) {
	const px = new Float32Array(t.width * t.height * 4);
	r.readRenderTargetPixels(t, 0, 0, t.width, t.height, px);
	return px;
}
/** What a frame read back shows: the share of pixels drawn (not transparent black), NaN pixels, one colour all over. */
function look(px) {
	let drawn = 0;
	let nan = 0;
	let uniform = true;
	for (let i = 0; i < px.length; i += 4) {
		const [a, b, c, d] = [
			px[i],
			px[i + 1],
			px[i + 2],
			px[i + 3]
		];
		if (Number.isNaN(a) || Number.isNaN(b) || Number.isNaN(c) || Number.isNaN(d)) nan++;
		if (a !== 0 || b !== 0 || c !== 0 || d !== 0) drawn++;
		if (uniform && !(Object.is(a, px[0]) && Object.is(b, px[1]) && Object.is(c, px[2]) && Object.is(d, px[3]))) uniform = false;
	}
	const n = px.length / 4;
	return {
		drawn: drawn / n,
		nan,
		uniform
	};
}
function neutralLights() {
	const g = new THREE.Group();
	g.name = "preview-lights";
	const key = new THREE.DirectionalLight("#ffffff", 2.2);
	key.position.set(3, 5, 4);
	const rim = new THREE.DirectionalLight("#dfe8ff", .8);
	rim.position.set(-4, 3, -4);
	g.add(new THREE.HemisphereLight("#ffffff", "#3a3d42", 1), key, rim);
	return g;
}
var MESHES = {
	sphere: () => new THREE.SphereGeometry(1, 96, 48),
	plane: () => new THREE.PlaneGeometry(4, 4, 128, 128).rotateX(-Math.PI / 2),
	box: () => new THREE.BoxGeometry(1.6, 1.6, 1.6, 16, 16, 16),
	knot: () => new THREE.TorusKnotGeometry(.8, .28, 256, 32)
};
var MESH_NAMES = {
	sphere: "a sphere",
	plane: "a plane",
	box: "a box",
	knot: "a torus knot"
};
/** Points a camera at an object from the front, right and above, so it fills the view. */
function frameOn(cam, o, aspect) {
	o.updateMatrixWorld(true);
	const sphere = new THREE.Box3().setFromObject(o).getBoundingSphere(new THREE.Sphere());
	const r = Math.max(sphere.radius, .001);
	const fov = cam.fov * Math.PI / 180;
	const fit = Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * aspect));
	const dist = r / Math.sin(fit / 2) * 1.05;
	cam.aspect = aspect;
	cam.near = dist / 100;
	cam.far = dist * 10;
	cam.position.copy(sphere.center).addScaledVector(new THREE.Vector3(.55, .5, 1).normalize(), dist);
	cam.lookAt(sphere.center);
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
}
function useCamera(cam, spec, aspect) {
	cam.fov = spec.fov ?? cam.fov;
	cam.aspect = aspect;
	cam.near = .05;
	cam.far = 2e3;
	cam.position.set(...spec.position);
	cam.lookAt(new THREE.Vector3(...spec.target));
	cam.updateProjectionMatrix();
	cam.updateMatrixWorld();
}
var checker = null;
function checkerTexture() {
	if (checker) return checker;
	const c = document.createElement("canvas");
	c.width = c.height = 256;
	const g = c.getContext("2d");
	for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
		g.fillStyle = (x + y) % 2 ? "#5d6066" : "#c9ccd1";
		g.fillRect(x * 32, y * 32, 32, 32);
	}
	checker = new THREE.CanvasTexture(c);
	checker.colorSpace = THREE.SRGBColorSpace;
	checker.magFilter = THREE.NearestFilter;
	return checker;
}
/** The scene screen shaders are previewed over: a checker floor, five coloured shapes, sky, sun and shadows. */
function testScene(centre) {
	const scene = new THREE.Scene();
	scene.background = gradient("#7fb2e5", "#dfe9f2");
	const sun = new THREE.DirectionalLight("#fff4e0", 2.4);
	sun.position.set(4, 8, 5);
	sun.castShadow = true;
	sun.shadow.mapSize.set(1024, 1024);
	Object.assign(sun.shadow.camera, {
		left: -6,
		right: 6,
		top: 6,
		bottom: -6,
		near: 1,
		far: 30
	});
	scene.add(new THREE.HemisphereLight("#dfefff", "#5c5145", 1.1), sun);
	const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({
		map: checkerTexture(),
		roughness: .9
	}));
	floor.receiveShadow = true;
	scene.add(floor);
	const shapes = centre ? [] : [
		[
			new THREE.BoxGeometry(1, 1, 1),
			"#d9483b",
			[
				-1.9,
				.5,
				0
			]
		],
		[
			new THREE.SphereGeometry(.7, 48, 24),
			"#4caf50",
			[
				0,
				.7,
				.4
			]
		],
		[
			new THREE.TorusKnotGeometry(.45, .16, 128, 16),
			"#3b6fd9",
			[
				1.9,
				.8,
				-.2
			]
		],
		[
			new THREE.ConeGeometry(.45, .9, 32),
			"#f2c230",
			[
				-.7,
				.45,
				-1.7
			]
		],
		[
			new THREE.CylinderGeometry(.4, .4, .8, 32),
			"#f2f2f2",
			[
				1,
				.4,
				1.5
			]
		]
	];
	for (const [geo, color, at] of shapes) {
		const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
			color,
			roughness: .45
		}));
		m.position.set(...at);
		m.castShadow = m.receiveShadow = true;
		scene.add(m);
	}
	if (centre) scene.add(centre);
	const camera = new THREE.PerspectiveCamera(45, 16 / 9, .05, 200);
	camera.position.set(0, 3.2, 6.5);
	camera.lookAt(0, .5, 0);
	return {
		scene,
		camera
	};
}
var GL_TYPES = {
	5126: "float",
	35664: "vec2",
	35665: "vec3",
	35666: "vec4",
	5124: "int",
	35667: "ivec2",
	35668: "ivec3",
	35669: "ivec4",
	5125: "uint",
	35670: "bool",
	35674: "mat2",
	35675: "mat3",
	35676: "mat4",
	35678: "sampler2D",
	35679: "sampler3D",
	35680: "samplerCube",
	35682: "sampler2DShadow",
	36289: "sampler2DArray"
};
function uniformsOf(r, m, p, lib) {
	const gl = r.getContext();
	const active = [];
	const n = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS);
	for (let i = 0; i < n; i++) {
		const u = gl.getActiveUniform(p.program, i);
		if (u) active.push({
			name: u.name.replace(/\[0\]$/, ""),
			type: GL_TYPES[u.type] ?? `0x${u.type.toString(16)}`
		});
	}
	return Object.entries(ownUniforms(r, m)).map(([name, u]) => {
		const a = active.find((x) => x.name === name) ?? active.find((x) => x.name.startsWith(`${name}.`) || x.name.startsWith(`${name}[`));
		return {
			name,
			type: a ? a.name === name ? a.type : "struct or array" : "unused",
			note: u === lib.time ? "game time" : u === lib.resolution ? "view size in pixels" : name === "tDiffuse" && m.isShaderMaterial ? "the frame so far" : void 0
		};
	});
}
var count = (s, re) => s.match(re)?.length ?? 0;
/** Whether a compiled vertex shader skins: skinWeight is used, not only declared (three declares it for skinned meshes). */
function skins(vertex) {
	return count(vertex, /\bskinWeight\b/g) > count(vertex, /\battribute\s+vec4\s+skinWeight\s*;/g);
}
/** Whether a compiled vertex shader instances as InstancedMesh2 needs: it fetches each instance's matrix and uses it. */
function instances(vertex) {
	const fetches = /\binstanceMatrix\s*=\s*getInstancedMatrix\s*\(\s*\)/.test(vertex);
	const declared = count(vertex, /\battribute\s+mat4\s+instanceMatrix\s*;/g) + count(vertex, /\bmat4\s+instanceMatrix\s*=/g);
	return fetches && count(vertex, /\binstanceMatrix\b/g) > declared;
}
/** The time the check draws shaders at (and runs update() for): as `see` draws them by default. */
var CHECK_TIME = 1;
function paramRows(s) {
	const { values } = resolveShaderParams(s.specs, s.fileParams);
	return Object.entries(s.specs).map(([name, spec]) => ({
		name,
		spec,
		value: values[name],
		fromFile: Object.hasOwn(s.fileParams, name)
	}));
}
/** params.json beside the shader: names it does not have, and values the shader would not get as written. */
function fileParamProblems(s) {
	const file = `${s.path.replace(/\.shader\.m?js$/, "")}.params.json`;
	const out = [];
	for (const [name, given] of Object.entries(s.fileParams)) {
		const spec = s.specs[name];
		if (!spec) {
			out.push({
				level: "warning",
				message: `${file} has "${name}", which is not a param of the shader (its params: ${Object.keys(s.specs).join(", ") || "none"}); it is not used`
			});
			continue;
		}
		const got = coerceParam(spec, given);
		if (JSON.stringify(got) !== JSON.stringify(given)) out.push({
			level: "warning",
			message: `${file}: ${name} ${JSON.stringify(given)} does not fit the param (${paramSpecText(spec)}); the shader gets ${JSON.stringify(got)}`
		});
	}
	return out;
}
function variantsOf(s, sites) {
	const out = [{
		label: "defaults",
		how: "",
		params: {}
	}];
	const keys = /* @__PURE__ */ new Set([JSON.stringify(resolveShaderParams(s.specs, s.fileParams).values)]);
	for (const [name, spec] of Object.entries(s.specs)) {
		if (spec.type !== "number" && spec.type !== "int") continue;
		for (const end of ["min", "max"]) {
			const v = spec[end];
			if (v === void 0) continue;
			const key = JSON.stringify(resolveShaderParams(s.specs, s.fileParams, { [name]: v }).values);
			if (keys.has(key)) continue;
			keys.add(key);
			out.push({
				label: `${name} ${v} (${end})`,
				how: `with ${name} = ${v} (its ${end})`,
				params: { [name]: v }
			});
		}
	}
	for (const site of sites) out.push({
		label: `as ${siteText(site)}`,
		how: `as ${siteText(site)} uses it${Object.keys(site.params).length ? ` (params ${JSON.stringify(site.params)})` : ""}`,
		params: site.params,
		site
	});
	return out;
}
/** Checks each shader file (paths from the game folder); shaders no scene names are loaded for it. */
async function checkShaders(engine, paths) {
	const lib = engine.shaders;
	const r = engine.renderer;
	const all = await sitesOf(engine);
	const out = [];
	for (const path of paths) {
		const s = await lib.ensure(path);
		const sites = all.filter((x) => x.shader === s.path);
		const rep = {
			path: s.path,
			kind: s.kind,
			name: s.header?.name,
			tags: s.header?.tags ?? [],
			status: "ok",
			problems: [...s.problems],
			params: [],
			uniforms: [],
			programs: [],
			builds: [],
			uses: sites.map(publicSite),
			preview: null
		};
		out.push(rep);
		if (!s.error) await checkOne(engine, s, sites, rep, r);
		rep.status = shaderStatus(rep.problems);
	}
	return out;
}
async function checkOne(engine, s, sites, rep, r) {
	const lib = engine.shaders;
	rep.params = paramRows(s);
	rep.problems.push(...fileParamProblems(s));
	const problem = (p) => {
		if (!rep.problems.some((q) => q.message === p.message)) rep.problems.push(p);
	};
	const lineOf = (message) => [...s.problems, ...s.runtime].find((p) => p.message === message);
	/** A build or compile error: as it is for the defaults, with how it was built for the others (once per message). */
	const broke = (v, message, line, column) => {
		const seen = rep.builds.some((b) => b.error === message);
		rep.builds.push({
			label: v.label,
			error: message
		});
		if (!seen) problem({
			level: "error",
			message: v.how ? `${v.how}: ${message}` : message,
			line,
			column
		});
	};
	const usable = [];
	for (const site of sites) {
		const needs = site.type === "ScreenEffect" ? "screen" : "material";
		if (needs !== s.kind) {
			problem({
				level: "error",
				message: wrongKind(site.at, site.node, s.path, s.kind, site.type, needs)
			});
			continue;
		}
		const unknown = Object.keys(site.params).filter((k) => !(k in s.specs));
		if (unknown.length) problem({
			level: "warning",
			message: `${siteText(site)} gives it ${unknown.map((u) => `"${u}"`).join(", ")}, which ${unknown.length > 1 ? "are not params" : "is not a param"} of the shader (its params: ${Object.keys(s.specs).join(", ") || "none"})`
		});
		usable.push(site);
	}
	const built = variantsOf(s, usable).map((v) => ({
		v,
		probe: probeFor(lib, r, s, v)
	}));
	lib.prepareAt(CHECK_TIME, engine.header.tickRate);
	await texturesLoaded();
	let frame = null;
	let scratch = null;
	try {
		for (const { v, probe } of built) try {
			const bad = probe.pieces.find((p) => p.b.broken);
			if (bad) {
				const at = lineOf(bad.b.broken);
				broke(v, bad.b.broken, at?.line, at?.column);
				continue;
			}
			if (!r) {
				rep.builds.push({
					label: v.label,
					error: null
				});
				continue;
			}
			const progs = /* @__PURE__ */ new Map();
			let shot = null;
			if (s.kind === "screen") {
				const pass = probe.pieces[0].b.pass;
				if (!frame || !scratch) {
					const t = testScene(null);
					t.camera.aspect = 16 / 9;
					t.camera.updateProjectionMatrix();
					frame = floatTarget(r, 160, 90);
					scratch = floatTarget(r, 160, 90);
					drawInto(r, frame, () => r.render(t.scene, t.camera));
				}
				runPass(r, pass, frame, scratch);
				const p = programOf(r, pass.material);
				if (p) progs.set(probe.root, /* @__PURE__ */ new Map([[pass.material, p]]));
				if (v.label === "defaults") shot = pixels(r, scratch);
			} else {
				const scene = new THREE.Scene();
				scene.add(neutralLights(), probe.root);
				probe.root.traverse((o) => {
					o.frustumCulled = false;
					capture(o, r, progs);
				});
				const cam = new THREE.PerspectiveCamera(40, 1, .01, 100);
				frameOn(cam, probe.root, 1);
				const size = v.label === "defaults" ? 128 : 32;
				const t = floatTarget(r, size, size);
				try {
					drawInto(r, t, () => r.render(scene, cam));
					if (v.label === "defaults") shot = pixels(r, t);
				} finally {
					t.dispose();
				}
			}
			const threw = probe.pieces.find((p) => p.b.broken);
			if (threw) {
				const at = lineOf(threw.b.broken);
				broke(v, threw.b.broken, at?.line, at?.column);
				continue;
			}
			const failed = [...progs.values()].flatMap((m) => [...m.values()]).find((p) => p.diagnostics?.runnable === false);
			if (failed) {
				const f = glslFailure(r.getContext(), failed.program, failed.vertexShader, failed.fragmentShader, s.text);
				broke(v, f.message, f.line);
				continue;
			}
			const unset = probe.pieces.map((p) => p.b.material ? uniformProblem(ownUniforms(r, p.b.material), s) : null).find((u) => u !== null);
			if (unset) {
				broke(v, unset.message, unset.line);
				continue;
			}
			rep.builds.push({
				label: v.label,
				error: null
			});
			const gl = r.getContext();
			const size = (p) => ({
				vertex: gl.getShaderSource(p.vertexShader)?.length ?? 0,
				fragment: gl.getShaderSource(p.fragmentShader)?.length ?? 0
			});
			if (v.label === "defaults") {
				const first = probe.pieces[0];
				const material = first.b.material ?? first.b.pass?.material ?? null;
				const p = material ? progs.get(first.drawnOn)?.get(material) : void 0;
				if (material && p) {
					rep.uniforms = uniformsOf(r, material, p, lib);
					rep.programs.push({
						on: s.kind === "screen" ? "the test scene" : "a sphere",
						...size(p)
					});
				}
			}
			if (shot) {
				rep.preview = look(shot);
				if (rep.preview.nan) problem({
					level: "warning",
					message: nanText(rep.preview.nan / (shot.length / 4))
				});
				if (s.kind === "material" && rep.preview.drawn === 0) problem({
					level: "warning",
					message: NOTHING
				});
				if (s.kind === "screen" && rep.preview.uniform) problem({
					level: "warning",
					message: ONE_COLOUR
				});
			}
			if (!v.site) continue;
			const notSkinned = [];
			const notInstanced = [];
			const kinds = /* @__PURE__ */ new Map();
			let type = "";
			for (const piece of probe.pieces) {
				const m = piece.b.material;
				const p = m ? progs.get(piece.drawnOn)?.get(m) : void 0;
				if (!piece.part || !m || !p) continue;
				type = m.type;
				const vertex = gl.getShaderSource(p.vertexShader) ?? "";
				if (piece.part.skinned && !skins(vertex)) notSkinned.push(piece.part.name);
				if (piece.part.instanced && !instances(vertex)) notInstanced.push(piece.part.name);
				if (piece.part.skinned || piece.part.instanced) {
					const kind = [piece.part.skinned && "skinned", piece.part.instanced && "instanced"].filter(Boolean).join(", ");
					const k = kinds.get(kind) ?? {
						parts: 0,
						vertex: 0,
						fragment: 0
					};
					const n = size(p);
					kinds.set(kind, {
						parts: k.parts + 1,
						vertex: Math.max(k.vertex, n.vertex),
						fragment: Math.max(k.fragment, n.fragment)
					});
				}
			}
			for (const [kind, k] of kinds) rep.programs.push({
				on: `${siteText(v.site)}, ${k.parts} ${kind} part${k.parts === 1 ? "" : "s"}`,
				vertex: k.vertex,
				fragment: k.fragment
			});
			const list = (names) => {
				const u = [...new Set(names)];
				return u.length > 6 ? `${u.slice(0, 5).join(", ")} and ${u.length - 5} more` : u.join(", ");
			};
			const site = v.site;
			if (notSkinned.length) problem({
				level: "warning",
				message: `${siteText(site)}: ${site.src}'s parts ${list(notSkinned)} are skinned; this ${type} does not skin, so they will not animate: extend ctx.base, or add three's skinning chunks (<skinning_pars_vertex> above main, <skinbase_vertex> and <skinning_vertex> in it)`
			});
			if (notInstanced.length) problem({
				level: "warning",
				message: `${siteText(site)}: MultiMesh3D draws ${site.src}'s parts ${list(notInstanced)} instanced; this ${type} does not instance, so every instance draws in one place: extend ctx.base, or add three's instancing chunks (<batching_pars_vertex> above main, <batching_vertex> and <project_vertex> in it)`
			});
		} finally {
			probe.dispose();
		}
	} finally {
		frame?.dispose();
		scratch?.dispose();
	}
}
var NOTHING = "the preview draws nothing: every pixel is the background (an opacity of 0, a discard everywhere, or gl_Position off the screen?)";
var ONE_COLOUR = "the preview is one colour all over: the pass hides the frame (does it read tDiffuse at vUv?)";
var nanText = (share) => `the preview has NaN pixels (${(share * 100).toFixed(1)}% of it): look for sqrt, pow or log of a negative number, a division by zero, or normalize of a zero vector`;
/** Builds a variant on what it is drawn on: a sphere, the node's own mesh, the asset's parts, or instanced parts. */
function probeFor(lib, r, s, v) {
	const site = v.site;
	const build = (base) => lib.build(s.path, v.params, base);
	const shaded = (b) => b.material && !b.broken ? b.material : placeholderMaterial();
	const none = () => void 0;
	if (s.kind === "screen") {
		const root = new THREE.Object3D();
		return {
			root,
			pieces: [{
				b: build(null),
				drawnOn: root
			}],
			dispose: none
		};
	}
	if (!site?.loaded) {
		const bs = (site?.base ? [site.base].flat() : [null]).map(build);
		const mats = bs.map(shaded);
		const mesh = new THREE.Mesh(site?.mesh ?? MESHES.sphere(), Array.isArray(site?.base) ? mats : mats[0]);
		return {
			root: mesh,
			pieces: bs.map((b) => ({
				b,
				drawnOn: mesh
			})),
			dispose: none
		};
	}
	const draws = site.draws;
	const pieces = [];
	if (!site.instanced) {
		const { root } = site.loaded.instance();
		root.traverse((o) => {
			const mesh = o;
			if (!mesh.isMesh) return;
			if (![mesh.material].flat().some((m) => draws(mesh, m))) {
				mesh.visible = false;
				return;
			}
			const one = (m) => {
				if (!draws(mesh, m)) return m;
				const b = build(m);
				pieces.push({
					b,
					drawnOn: mesh,
					part: {
						name: mesh.name || m.name,
						skinned: !!mesh.isSkinnedMesh,
						instanced: false
					}
				});
				return shaded(b);
			};
			mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
		});
		return {
			root,
			pieces,
			dispose: none
		};
	}
	const root = new THREE.Group();
	const ims = [];
	site.loaded.result.root.traverse((o) => {
		const mesh = o;
		if (!mesh.isMesh) return;
		for (const m of [mesh.material].flat()) {
			if (!draws(mesh, m)) continue;
			const b = build(m);
			const skinned = mesh.isSkinnedMesh ? mesh : null;
			const im = new InstancedMesh2(mesh.geometry, shaded(b), {
				capacity: 2,
				renderer: r ?? void 0
			});
			if (skinned) {
				im.initSkeleton(skinned.skeleton, false);
				im.bindMode = THREE.DetachedBindMode;
			}
			im.perObjectFrustumCulled = false;
			im.addInstances(2, (e, i) => e.position.set(i * 2, 0, 0));
			root.add(im);
			ims.push(im);
			pieces.push({
				b,
				drawnOn: im,
				part: {
					name: mesh.name || m.name,
					skinned: !!skinned,
					instanced: true
				}
			});
		}
	});
	return {
		root,
		pieces,
		dispose: () => ims.forEach((im) => im.dispose())
	};
}
/** Draws a shader at the times asked, under neutral lights (material) or over the test scene (screen), as PNGs. */
async function previewShader(engine, o) {
	const lib = engine.shaders;
	const r = engine.renderer;
	if (!r) throw new Error("WebGL is not available in the headless browser: set DRAUM_GL=swiftshader");
	const s = await lib.ensure(o.path);
	const params = o.params ?? {};
	const [vw, vh] = engine.header.view;
	const aspect = vw / vh;
	const cam = new THREE.PerspectiveCamera(o.camera?.fov ?? 40, aspect, .05, 200);
	let object = null;
	let on = "";
	let mixer = null;
	const mesh = o.mesh;
	if (mesh && !PREVIEW_MESHES.includes(mesh)) {
		declareAsset(mesh, {});
		await engine.assets.loadDeclared();
		const a = engine.assets.get(mesh, {});
		const { root, clips } = a.instance();
		object = root;
		on = `${a.src}${a.status === "broken" ? ` (broken: ${a.problems.find((p) => p.level === "error")?.message ?? "see draum skap check"})` : ""}`;
		if (clips.length) {
			mixer = new THREE.AnimationMixer(root);
			mixer.clipAction(clips[0]).play();
			on += `, clip ${clips[0].name}`;
		}
	} else if (s.kind !== "screen") {
		const name = mesh ?? "sphere";
		object = new THREE.Mesh(MESHES[name](), new THREE.MeshStandardMaterial({
			color: "#b8bcc4",
			roughness: .7
		}));
		on = MESH_NAMES[name];
	}
	const built = [];
	const meshes = [];
	let pass = null;
	if (s.kind === "screen") pass = lib.pass(s.path, params, null);
	else object.traverse((x) => {
		const m = x;
		if (m.isMesh) meshes.push({
			mesh: m,
			bases: m.material
		});
	});
	const shade = () => {
		for (const { mesh: m, bases } of meshes) {
			const one = (base) => {
				if (s.error || s.kind !== "material") return placeholderMaterial();
				const b = lib.build(s.path, params, base);
				if (b && !built.includes(b)) built.push(b);
				return b?.material && !b.broken ? b.material : placeholderMaterial();
			};
			m.material = Array.isArray(bases) ? bases.map(one) : one(bases);
		}
	};
	shade();
	const scene = s.kind === "screen" ? testScene(object) : null;
	let stage;
	if (scene) {
		stage = scene.scene;
		if (o.camera) useCamera(scene.camera, o.camera, aspect);
		else {
			scene.camera.aspect = aspect;
			scene.camera.updateProjectionMatrix();
		}
		cam.copy(scene.camera);
	} else {
		stage = new THREE.Scene();
		stage.background = gradient("#3b4048", "#17191d");
		stage.add(neutralLights(), object);
		if (o.camera) useCamera(cam, o.camera, aspect);
		else frameOn(cam, object, aspect);
	}
	await texturesLoaded();
	const effects = pass ? new EffectStack(r) : null;
	const passNow = () => pass.built?.pass && !pass.built.broken ? pass.built.pass : pass.placeholder;
	const draw = () => {
		if (effects) effects.render(stage, cam, [passNow()]);
		else r.render(stage, cam);
	};
	engine.resize(o.scale);
	const frames = [];
	let drawCalls = 0;
	let triangles = 0;
	for (const t of [...new Set(o.at)].sort((a, b) => a - b)) {
		lib.prepareAt(t, engine.header.tickRate);
		mixer?.setTime(t);
		const before = built.filter((b) => b.broken).length + (pass?.built?.broken ? 1 : 0);
		draw();
		if (built.filter((b) => b.broken).length + (pass?.built?.broken ? 1 : 0) !== before) {
			shade();
			draw();
		}
		drawCalls = r.info.render.calls;
		triangles = r.info.render.triangles;
		frames.push({
			t,
			png: r.domElement.toDataURL("image/png")
		});
	}
	engine.resize(1);
	const problems = [...s.problems, ...s.runtime];
	if (!s.error) {
		const w = 160;
		const h = Math.max(1, Math.round(160 / aspect));
		const t = floatTarget(r, w, h);
		try {
			lib.prepareAt(frames[0]?.t ?? 0, engine.header.tickRate);
			mixer?.setTime(frames[0]?.t ?? 0);
			let seen;
			if (pass) {
				const f = floatTarget(r, w, h);
				drawInto(r, f, () => r.render(stage, cam));
				runPass(r, passNow(), f, t);
				f.dispose();
				seen = look(pixels(r, t));
			} else {
				const bg = stage.background;
				stage.background = null;
				drawInto(r, t, () => r.render(stage, cam));
				stage.background = bg;
				seen = look(pixels(r, t));
			}
			if (seen.nan) problems.push({
				level: "warning",
				message: nanText(seen.nan / (w * h))
			});
			if (!pass && seen.drawn === 0) problems.push({
				level: "warning",
				message: NOTHING
			});
			if (pass && seen.uniform) problems.push({
				level: "warning",
				message: ONE_COLOUR
			});
		} finally {
			t.dispose();
		}
	}
	const { values } = resolveShaderParams(s.specs, s.fileParams, params);
	return {
		path: s.path,
		kind: s.kind,
		name: s.header?.name,
		status: shaderStatus(problems),
		problems,
		values,
		given: {
			file: Object.keys(s.fileParams).filter((k) => k in s.specs),
			job: Object.keys(params).filter((k) => k in s.specs)
		},
		on: on || "the test scene",
		frames,
		width: Math.round(vw * o.scale),
		height: Math.round(vh * o.scale),
		drawCalls,
		triangles
	};
}
// src/engine/source.ts
function encodePath(p) {
	return p.split("/").map(encodeURIComponent).join("/");
}
/** The server's game folder under /g/<gen>/. */
function serverSource(gen, scenes, files, nextGen) {
	const known = new Set(files);
	return {
		scenes,
		files,
		import: (p) => import(
			/* @vite-ignore */
			`/g/${gen}/${encodePath(p)}`
),
		reimport: async (p) => import(
			/* @vite-ignore */
			`/g/${await nextGen()}/${encodePath(p)}`
),
		url: (p) => `/g/${gen}/${encodePath(p)}`,
		text: async (p) => {
			if (!known.has(p)) return null;
			const r = await natives.fetch(`/g/${gen}/${encodePath(p)}`);
			return r.ok ? r.text() : null;
		},
		loadSite: async (scene, message) => {
			const r = await natives.fetch(`/api/load-site?${new URLSearchParams({
				scene,
				message
			})}`);
			return r.ok ? (await r.json()).site : null;
		}
	};
}
// src/engine/page.ts
/**
* How a run's loads are delivered: as its input recorded them up to the recording's last tick (`ticks`; without it,
* all along), when it recorded them (`io`) or holds deliveries; else each before the next tick. [tick, "io", n]
* delivers the n oldest, [tick, "io:<seq>", 1] the load with that issue number, [0, "io:start", n] the n oldest of the
* start; in the order of the input, with the device entries recorded between them.
*/
function policyOf(input, ticks, io) {
	const byTick = /* @__PURE__ */ new Map();
	/** The device entries of each tick so far. */
	const seen = /* @__PURE__ */ new Map();
	for (const [tick, name, n] of input ?? []) {
		if (isDeviceName(name)) seen.set(tick, (seen.get(tick) ?? 0) + 1);
		if (name !== "io" && !name.startsWith("io:")) continue;
		const start = name === "io:start";
		const seq = name === "io" || start ? null : Number(name.slice(3));
		byTick.set(tick, [...byTick.get(tick) ?? [], {
			after: seen.get(tick) ?? 0,
			seq,
			count: seq === null ? n : 1,
			start
		}]);
	}
	return io || byTick.size ? {
		kind: "recorded",
		byTick,
		until: ticks
	} : { kind: "all" };
}
/** Makes the synchronous part of every method run in engine scope (the code after an await runs where it lands). */
function engineScoped(obj) {
	for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(obj))) {
		const fn = d.value;
		if (typeof fn !== "function") continue;
		Object.defineProperty(obj, k, {
			...d,
			value: function(...args) {
				return asEngine(() => fn.apply(this, args));
			}
		});
	}
	return obj;
}
function makeApi(engine, mode) {
	let free = null;
	let debug = false;
	let lastWall = 0;
	/** Frames drawn with timing since the start (`run --frames`), and the renderer's frame count at the start. */
	let meter = new FrameMeter(engine);
	let framesAtStart = 0;
	/** The playtest file loadTests imported, and its tests. */
	let loaded = {
		path: "",
		tests: []
	};
	const tree = () => {
		if (!engine.tree) throw new Error("the game has not started");
		return engine.tree;
	};
	const api = {
		mode,
		engine,
		/** Edit mode, in the dev page only. */
		editor: mode === "dev" ? engineScoped(makeEditor(engine, { suspendFree(on) {
			if (free) free.controls.enabled = !on;
		} })) : void 0,
		/** The game as loaded: header, scenes, input map, sounds, assets and load problems. */
		info() {
			return {
				header: engine.header,
				scenes: [...engine.scenes.keys()],
				problems: engine.problems,
				/** Scene files whose import threw, with the error and where, when the stack says. */
				sceneErrors: Object.fromEntries(engine.sceneErrors),
				input: engine.inputMap,
				sounds: Object.keys(engine.sounds),
				autoload: Object.keys(engine.autoload),
				assets: engine.assets.statuses().map((a) => ({
					...a,
					problems: a.problems.filter((p) => p.level !== "note")
				})),
				shaders: engine.shaders.statuses(),
				webgl: !!engine.renderer
			};
		},
		/**
		* A recording given as `input`: `ticks` is how many ticks it covers (a run on past them gets every load before the
		* next tick), and `io` that it recorded its load deliveries (Recording.io), so a load it did not deliver stays out.
		*/
		async start(opts = {}) {
			engine.loadPolicy = engine.running ? { kind: "live" } : policyOf(opts.input, opts.ticks, opts.io);
			const t = await engine.start(opts);
			return asEngine(() => {
				meter = new FrameMeter(engine);
				framesAtStart = engine.renderer?.info.render.frame ?? 0;
				return {
					tick: t.tick,
					scene: t.currentPath
				};
			});
		},
		/**
		* Runs the game for this many seconds (stops early when it quits), sampling trace expressions on the way. `frames`
		* draws a timed frame after every tick, as live play would at one tick per frame.
		*/
		async advance(seconds, opts = {}) {
			const t = tree();
			const ticks = Math.round(seconds / t.dt);
			const every = opts.trace?.length ? Math.max(1, Math.round((opts.every ?? .5) / t.dt)) : 0;
			const sample = () => t.trace.samples.push({
				t: Math.round(t.time * 1e3) / 1e3,
				values: Object.fromEntries(opts.trace.map((e) => [e, evalPath(t, e)]))
			});
			const started = natives.now();
			if (every && t.tick === 0) sample();
			for (let i = 0; i < ticks && !t.ended && engine.tree === t; i++) {
				await engine.tick();
				asEngine(() => {
					if (every && t.tick % every === 0) sample();
					if (opts.frames) meter.frame();
				});
			}
			await io.settle(t, engine.loadPolicy);
			lastWall += natives.now() - started;
			return {
				tick: t.tick,
				time: t.time,
				ended: t.ended
			};
		},
		/**
		* Runs n ticks as advance does, with the state hash after each step; from tick `snapFrom` on, the state as a map too
		* (check's repeatable). `end` is the state as a map after the boundary, where advance leaves it.
		*/
		async stepHashes(n, snapFrom = 1e400) {
			const t = tree();
			const steps = [];
			for (let i = 0; i < n && !t.ended && engine.tree === t; i++) {
				await engine.tick();
				steps.push({
					tick: t.tick,
					hash: stateHash(t),
					...t.tick >= snapFrom ? { snap: stateSnapshot(t) } : {}
				});
			}
			await io.settle(t, engine.loadPolicy);
			return {
				steps,
				tick: t.tick,
				end: stateSnapshot(t)
			};
		},
		/** Runs until a time (seconds since the start). */
		advanceTo(time, opts = {}) {
			const t = tree();
			return api.advance(Math.max(0, time - t.time), opts);
		},
		/** Draws the current frame at a scale of the view size, once the textures asked for so far have loaded. */
		async render(scale = 1) {
			await texturesLoaded();
			return asEngine(() => {
				engine.resize(scale);
				engine.render();
				return engine.renderInfo();
			});
		},
		/** Values of trace expressions now. */
		sample(exprs) {
			const t = tree();
			return Object.fromEntries(exprs.map((e) => [e, evalPath(t, e)]));
		},
		/** Everything a run summary prints. */
		summary() {
			const t = tree();
			const game = engine.gameCamera(t);
			engine.warnNoCamera(t, game);
			const camera = cameraInfo(t, game, engine.defaultCamera);
			const tr = t.trace;
			const p = tr.perf;
			let instances = 0;
			let bodies = 0;
			t.root.traverse((o) => {
				if (o instanceof MultiMesh3D) instances += o.count;
			});
			bodies = t.physics.bodyCount;
			const groups = {};
			t.root.traverse((o) => {
				if (o instanceof Node3D) for (const g of o.groups) groups[g] = (groups[g] ?? 0) + 1;
			});
			const sounds = {};
			for (const e of tr.events) if (e.kind === "sound" && e.name) sounds[e.name] = (sounds[e.name] ?? 0) + 1;
			return {
				scene: t.currentPath,
				seed: t.random.seed,
				ticks: t.tick,
				time: t.time,
				ended: t.ended,
				wallMs: Math.round(lastWall),
				signals: [...tr.signalCounts.entries()].map(([k, v]) => ({
					signal: k,
					...v
				})).sort((a, b) => a.first - b.first),
				prints: tr.events.filter((e) => e.kind === "print").map((e) => ({
					t: e.t,
					text: e.text
				})),
				scenes: tr.events.filter((e) => e.kind === "scene").map((e) => ({
					t: e.t,
					text: e.text
				})),
				warnings: tr.events.filter((e) => e.kind === "warn").map((e) => ({
					t: e.t,
					text: e.text,
					rule: e.rule,
					at: e.at
				})),
				errors: [...tr.errors.values()],
				dropped: tr.dropped,
				sounds,
				...notableNodes(t),
				camera,
				lights: api.lightsInfo(),
				cleanup: { ...t.cleanup },
				groups,
				samples: tr.samples,
				perf: {
					ticks: p.ticks,
					avgTickMs: p.ticks ? p.total / p.ticks : 0,
					avgScriptMs: p.ticks ? p.script / p.ticks : 0,
					avgPhysicsMs: p.ticks ? p.physics / p.ticks : 0,
					maxTickMs: p.maxTick,
					maxTickAt: p.maxTickAt * t.dt,
					firstTickMs: p.firstTick,
					nodes: t.nodeCount,
					bodies,
					instances
				},
				/** The last frame drawn, or null when none was drawn since the start (a plain headless run draws none). */
				render: (engine.renderer?.info.render.frame ?? 0) > framesAtStart ? engine.renderInfo() : null,
				frames: meter.summary(),
				ui: engine.ui.texts(),
				held: t.input.held()
			};
		},
		/** The input of this run so far, as a recording that replays it. */
		recording() {
			const t = tree();
			const input = [...t.input.recording];
			return {
				format: 1,
				game: engine.header.name,
				scene: engine.startScene,
				seed: t.random.seed,
				tickRate: engine.header.tickRate,
				ticks: t.tick,
				input,
				harness: 1,
				io: true,
				hashes: timeline(t)
			};
		},
		/** The state's hash now (hash.ts), the same state as a flat map, and the checkpoints so far with the hash now. */
		stateHash: () => stateHash(tree()),
		stateSnapshot: () => stateSnapshot(tree()),
		timeline: () => timeline(tree()),
		/** Renders from a camera of its own (`see --camera`), or the game's again with null. */
		setCamera(spec) {
			if (!spec) {
				engine.overrideCamera = free?.cam ?? null;
				return;
			}
			const cam = withNativeRandom(() => new THREE.PerspectiveCamera(spec.fov ?? 60, engine.header.view[0] / engine.header.view[1], .05, 2e3));
			cam.position.set(...spec.position);
			cam.lookAt(new THREE.Vector3(...spec.target));
			cam.updateMatrixWorld();
			engine.overrideCamera = cam;
		},
		/**
		* The camera the game draws from (a `see --camera` or free camera aside), resolved as a frame would resolve it, also
		* when none was drawn: a Camera3D, tree.camera, the first THREE camera in tree.scene, or the default one.
		*/
		cameraInfo() {
			const t = tree();
			return cameraInfo(t, engine.gameCamera(t), engine.defaultCamera);
		},
		/** Lights no node made, and whether the default lights draw (with no light node and no such light). */
		lightsInfo() {
			const t = tree();
			const raw = rawLightCount(t);
			return {
				raw,
				rig: t.lights === 0 && raw === 0
			};
		},
		nodeTree: () => nodeTree(tree()),
		/** One node in full, by ref (a name, a path, Name#n), and how many nodes the ref matches; node is null for none. */
		describe(ref) {
			const t = tree();
			const { node, ...found } = findByRef(t, ref);
			return {
				...found,
				node: node ? describeNode(t, node) : null
			};
		},
		instanceScenes: () => instanceScenes(engine),
		/** Draws the current state n times, timed, and returns the cost (the first draw is kept apart). */
		frameCost(n = 6) {
			const m = new FrameMeter(engine);
			for (let i = 0; i < n; i++) m.frame();
			return m.summary();
		},
		/** Builds, compiles and draws each shader file (paths from the game folder), with the scenes' uses of it. */
		checkShaders: (paths) => checkShaders(engine, paths),
		/** Draws a shader at given times on a mesh under neutral lights, or a screen shader over a test scene. */
		previewShader: (opts) => previewShader(engine, opts),
		async loadTests(path) {
			takeTests();
			await engine.source.import(path);
			const tests = takeTests();
			loaded = {
				path,
				tests
			};
			return tests.map((t) => ({
				name: t.name,
				skip: !!t.skip
			}));
		},
		/**
		* Runs a test loadTests listed: the index-th when it has this name (two tests of a file may share a name), else the
		* first one with the name. `stopAt` stops it there and holds the game (a replay of its trace).
		*/
		async runTest(name, index, opts = {}) {
			const { path, tests } = loaded;
			const t = tests[index]?.name === name ? tests[index] : tests.find((x) => x.name === name);
			if (!t) throw new Error(`the test "${name}" is not in ${path} any more (tests: ${tests.map((x) => x.name).join(", ")})`);
			lastWall = 0;
			return runOne(t, opts.stopAt ?? null);
		},
		/** The node tree, with the raw three.js objects under each node and in tree.scene (rows the tree shows greyed). */
		snapshot() {
			const t = tree();
			return withRawRows(t, snapshot(t));
		},
		inspect: (id) => inspect(tree(), id),
		setField: (id, key, value) => setField(tree(), id, key, value),
		/** Sets a shader node's params (MeshInstance3D, ScreenEffect) in this run: it draws with them at once. */
		setShaderParams(id, params) {
			const n = tree().root.getObjectById(id);
			if (!(n instanceof MeshInstance3D || n instanceof ScreenEffect) || !n.shader) return false;
			n.params = { ...params };
			return true;
		},
		status() {
			const t = engine.tree;
			return {
				tick: t?.tick ?? 0,
				time: t?.time ?? 0,
				ended: t?.ended ?? null,
				hold: engine.hold,
				speed: engine.speed,
				free: !!free,
				debug,
				errors: t ? [...t.trace.errors.values()].slice(-20) : [],
				events: t ? t.trace.events.slice(-120) : [],
				perf: t ? {
					avgTickMs: t.trace.perf.ticks ? t.trace.perf.total / t.trace.perf.ticks : 0,
					nodes: t.nodeCount,
					bodies: t.physics.bodyCount
				} : null,
				render: engine.renderInfo(),
				held: t?.input.held() ?? {}
			};
		},
		setHold(on) {
			engine.hold = on;
		},
		setSpeed(s) {
			engine.speed = s;
		},
		async stepTicks(n = 1) {
			await engine.step(n);
			return asEngine(() => {
				engine.render();
				return api.status();
			});
		},
		/** Starts over with the devices as input (and plays, in a page booted held). */
		async restart(seed) {
			await engine.start({ seed });
			if (engine.mode === "live" && !engine.running) engine.run();
		},
		/**
		* Replays a recording to its last tick as fast as it goes, then hands over to the devices: the dev page's
		* "replay to here" after a code change.
		*/
		async replay(rec, live = true) {
			engine.loadPolicy = policyOf(rec.input, rec.ticks, rec.io);
			const t = await engine.start({
				scene: rec.scene,
				seed: rec.seed,
				input: rec.input
			});
			const started = natives.now();
			for (let i = 0; i < rec.ticks && !t.ended && engine.tree === t; i++) await engine.tick();
			await io.settle(t, engine.loadPolicy);
			if (live && engine.device) {
				devices.release(t);
				t.input.source = engine.device;
				engine.loadPolicy = { kind: "live" };
				if (!engine.running) engine.run();
			}
			return {
				ticks: t.tick,
				ms: Math.round(natives.now() - started)
			};
		},
		/**
		* Builds an asset again from its changed files and swaps it into every node that shows it. The game does not tick
		* meanwhile, and the asset's module and build use the browser's numbers, not the game's.
		*/
		reloadAsset(src) {
			return engine.between(async () => {
				await engine.assets.reload(src);
				let n = 0;
				tree().root.traverse((o) => {
					if (o._swap && o.src === src) {
						o._swap();
						n++;
					}
				});
				return n;
			});
		},
		/**
		* Imports a shader file again (it or its params.json changed) and rebuilds every node that uses it, in place. As
		* with reloadAsset, the game does not tick meanwhile and the module uses the browser's numbers.
		*/
		reloadShader(path) {
			return engine.between(async () => {
				await engine.shaders.reload(path);
				let n = 0;
				tree().root.traverse((o) => {
					const user = o;
					if (user._usesShader?.(path)) {
						user._applyShaders();
						n++;
					}
				});
				return n;
			});
		},
		/** The node (and instance) under a point of the view, in 0–1 coordinates: a named node, or in edit mode any node a scene made. */
		pick(x, y) {
			tree();
			return pickNode(engine, x, y, !!api.editor?.enabled);
		},
		instance(id, i) {
			const n = tree().root.getObjectById(id);
			return n instanceof MultiMesh3D ? n.instance(i) : null;
		},
		setDebug(on) {
			debug = on;
			const t = tree();
			if (on) t._addInternal(t.physics.debugLines());
			else t.scene.getObjectByName("physics-debug")?.removeFromParent();
		},
		/** A free orbit camera over the game, starting where the last frame was drawn from; or the game's camera again. */
		setFree(on) {
			if (!on) {
				free?.controls.dispose();
				free = null;
				engine.overrideCamera = null;
				return;
			}
			tree();
			const base = engine.lastDrawCamera ?? engine.defaultCamera;
			const cam = withNativeRandom(() => new THREE.PerspectiveCamera(60, engine.header.view[0] / engine.header.view[1], .05, 4e3));
			base.updateWorldMatrix(true, false);
			cam.position.setFromMatrixPosition(base.matrixWorld);
			const target = cam.position.clone().add(new THREE.Vector3(0, 0, -10).transformDirection(base.matrixWorld));
			const controls = new OrbitControls(cam, engine.stage);
			controls.target.copy(target);
			controls.update();
			free = {
				cam,
				controls
			};
			engine.overrideCamera = cam;
		},
		/** A PNG of the current frame (the HUD is not in it), for notes. */
		frameImage() {
			engine.render();
			return engine.renderer?.domElement.toDataURL("image/png") ?? "";
		}
	};
	engine.onFrame = () => {
		if (debug && engine.tree) engine.tree.physics.debugLines();
		api.editor?._drawOverlay();
	};
	return engineScoped(api);
}
/** Fits the stage into the window, keeping the view's aspect. */
function fit(engine) {
	const [w, h] = engine.header.view;
	const s = Math.min(window.innerWidth / w, window.innerHeight / h);
	engine.resize(s);
	engine.stage.style.left = `${Math.max(0, (window.innerWidth - w * s) / 2)}px`;
	engine.stage.style.top = `${Math.max(0, (window.innerHeight - h * s) / 2)}px`;
	engine.stage.style.position = "absolute";
}
function showError(stage, message) {
	const el = document.createElement("pre");
	el.style.cssText = "position:fixed;inset:0;margin:0;padding:24px;background:#1b1c1f;color:#f3b0a6;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;z-index:10";
	el.textContent = message;
	stage.ownerDocument.body.appendChild(el);
}
/** Boots the game in this page. */
async function bootPage(opts) {
	const stage = document.getElementById("stage") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "stage" }));
	let engine;
	try {
		engine = await Engine.boot({
			source: opts.source,
			stage,
			mode: opts.mode === "headless" ? "headless" : "live"
		});
	} catch (e) {
		const { message, at } = locate(e);
		const problems = e.problems;
		if (opts.mode !== "headless") showError(stage, `The game did not load.\n\n${at ? at + ": " : ""}${message}`);
		return {
			ok: false,
			error: {
				message,
				at,
				problems
			}
		};
	}
	setEngine(engine);
	window.draum = makeApi(engine, opts.mode);
	await window.draum.editor?.classes();
	const errors = engine.problems.filter((p) => p.level === "error");
	if (opts.mode === "headless") return {
		ok: true,
		problems: engine.problems
	};
	if (errors.length && opts.mode === "play") {
		showError(stage, `The game did not load.\n\n${errors.map((p) => `${p.at ? p.at + ": " : ""}${p.message}`).join("\n")}`);
		return {
			ok: false,
			error: {
				message: errors[0].message,
				problems: engine.problems
			}
		};
	}
	fit(engine);
	natives.listen(window, "resize", () => fit(engine));
	if (!opts.held) {
		await engine.start({ seed: opts.seed });
		engine.run();
	}
	return { ok: true };
}
export { bootPage, natives, serverSource };
