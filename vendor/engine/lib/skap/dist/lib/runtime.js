import * as THREE from "three";
// src/runtime/params.ts
var HEX = /^#[0-9a-fA-F]{6}$/;
var KEYS = {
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
	string: []
};
var finite = (v) => typeof v === "number" && Number.isFinite(v);
/** One param's spec, or why it is not one. Unknown keys are kept out of the spec and said in `notes`. */
function readSpec(raw, notes) {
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
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "must be a spec object or a default value";
	const r = raw;
	const type = r.type;
	if (!(type in KEYS)) return `type must be one of ${Object.keys(KEYS).join(", ")}`;
	for (const k of Object.keys(r)) if (![
		"type",
		"default",
		"label",
		...KEYS[type]
	].includes(k)) notes.push(`unknown key "${k}" ignored`);
	const label = r.label === void 0 ? void 0 : typeof r.label === "string" ? r.label.slice(0, 80) : null;
	if (label === null) return "label must be a string";
	const base = label === void 0 ? {} : { label };
	switch (type) {
		case "number":
		case "int":
			if (!finite(r.default)) return "default must be a number";
			for (const k of [
				"min",
				"max",
				"step"
			]) if (r[k] !== void 0 && !finite(r[k])) return `${k} must be a number`;
			if (r.step !== void 0 && r.step <= 0) return "step must be above 0";
			if (finite(r.min) && finite(r.max) && r.min > r.max) return "min is above max";
			return {
				...base,
				type,
				default: r.default,
				min: r.min,
				max: r.max,
				step: r.step
			};
		case "boolean": return typeof r.default === "boolean" ? {
			...base,
			type,
			default: r.default
		} : "default must be true or false";
		case "color": return typeof r.default === "string" && HEX.test(r.default) ? {
			...base,
			type,
			default: r.default.toLowerCase()
		} : "default must be a \"#rrggbb\" color";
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
	}
}
/** Reads a model's `params` export; bad entries are left out and said in `errors`. */
function readParamSpecs(raw) {
	const specs = {};
	const errors = [];
	if (raw === void 0 || raw === null) return {
		specs,
		errors
	};
	if (typeof raw !== "object" || Array.isArray(raw)) return {
		specs,
		errors: ["params must be an object"]
	};
	for (const [name, value] of Object.entries(raw)) {
		const notes = [];
		const s = readSpec(value, notes);
		if (typeof s === "string") errors.push(`param "${name}": ${s}`);
		else specs[name] = s;
		for (const n of notes) errors.push(`param "${name}": ${n}`);
	}
	return {
		specs,
		errors
	};
}
/** One value as its spec allows it: clamped, rounded for int, or the default when it does not fit. */
function coerce(s, v) {
	switch (s.type) {
		case "number":
		case "int": {
			let n = finite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : s.default;
			if (s.type === "int") n = Math.round(n);
			if (s.min !== void 0) n = Math.max(s.min, n);
			if (s.max !== void 0) n = Math.min(s.max, n);
			return n;
		}
		case "boolean": return typeof v === "boolean" ? v : s.default;
		case "color": return typeof v === "string" && HEX.test(v) ? v.toLowerCase() : s.default;
		case "select": return typeof v === "string" && s.options.includes(v) ? v : s.default;
		case "string": return typeof v === "string" ? v.slice(0, 2e3) : s.default;
	}
}
/** The values a build gets: every declared param, from the given value or the default. Undeclared values are dropped. */
function resolveParams(specs, values = {}) {
	const out = {};
	for (const [name, s] of Object.entries(specs)) out[name] = coerce(s, values[name]);
	return out;
}
// src/runtime/header.ts
var UNIT_SCALE = {
	m: 1,
	cm: .01,
	mm: .001
};
/** The asset format version this runtime reads. */
var FORMAT = 1;
var ASSET_TYPES = [
	"prop",
	"character",
	"creature",
	"vehicle",
	"weapon",
	"building",
	"foliage",
	"terrain",
	"effect",
	"part"
];
function statusOf(problems) {
	return problems.some((p) => p.level === "error") ? "broken" : problems.some((p) => p.level === "warning") ? "warn" : "ok";
}
var BUDGET_KEYS = [
	"triangles",
	"drawCalls",
	"materials",
	"texture",
	"bones"
];
var HEADER_KEYS = [
	"format",
	"type",
	"name",
	"tags",
	"description",
	"author",
	"license",
	"units",
	"budget",
	"lods"
];
/** Reads an asset header. Errors (no header, unknown format, no type or name) make the asset broken. */
function readHeader(raw) {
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
		error(`not an asset: needs a header, export const asset = { format: 1, type: 'prop', name: '…' }`);
		return {
			header: null,
			problems
		};
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		error("the asset header must be an object literal");
		return {
			header: null,
			problems
		};
	}
	const r = raw;
	if (r.format !== 1) error(r.format === void 0 ? `the header needs format: 1` : `asset format ${String(r.format)} is not one this runtime reads (1)`);
	if (typeof r.type !== "string" || !/^[a-z][a-z0-9-]*$/.test(r.type)) error(`the header needs a type in lowercase, one of ${ASSET_TYPES.join(", ")} or the game's own`);
	else if (!ASSET_TYPES.includes(r.type)) problems.push({
		level: "note",
		message: `type "${r.type}" is the game's own (known types: ${ASSET_TYPES.join(", ")})`
	});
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
	const header = {
		format: r.format,
		type: String(r.type),
		name: String(r.name ?? "").slice(0, 120),
		tags,
		description: text("description"),
		author: text("author"),
		license: text("license"),
		units: readUnits(r.units, warning),
		budget: readBudget(r.budget, warning),
		lods: readLods(r.lods, warning)
	};
	return {
		header: problems.some((p) => p.level === "error") ? null : header,
		problems
	};
}
function readBudget(raw, warning) {
	if (raw === void 0) return {};
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		warning("header: budget must be an object, e.g. { triangles: 3000, materials: 2 }");
		return {};
	}
	const out = {};
	for (const [k, v] of Object.entries(raw)) if (!BUDGET_KEYS.includes(k)) warning(`header: budget has an unknown key "${k}" (known: ${BUDGET_KEYS.join(", ")})`);
	else if (typeof v !== "number" || !(v > 0)) warning(`header: budget.${k} must be a number above 0`);
	else out[k] = v;
	return out;
}
function readLods(raw, warning) {
	if (raw === void 0) return [];
	if (!(Array.isArray(raw) && raw.every((r, i) => typeof r === "number" && r > 0 && r < 1 && (i === 0 || r < raw[i - 1])))) {
		warning("header: lods must be triangle ratios between 0 and 1, largest first, e.g. [0.5, 0.2]");
		return [];
	}
	return raw;
}
function readUnits(raw, warning) {
	if (raw === void 0) return "m";
	if (typeof raw === "string" && raw in UNIT_SCALE) return raw;
	warning(`header: units must be "m", "cm" or "mm"; using metres`);
	return "m";
}
// src/runtime/hash.ts
/**
* The hash the manifest records for an asset: sha256 over its files (the asset and every file it imports), each as
* its path relative to the asset folder and its text, in path order. Hex.
*/
async function hashSources(files) {
	const enc = new TextEncoder();
	const parts = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0).flatMap((f) => [
		enc.encode(f.path),
		new Uint8Array([0]),
		enc.encode(f.text),
		new Uint8Array([0])
	]);
	const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		all.set(p, at);
		at += p.length;
	}
	const digest = await crypto.subtle.digest("SHA-256", all);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// src/runtime/index.ts
function readClips(raw, mod, warning) {
	if (raw === void 0) {
		if (typeof mod.animate === "function") warning("animate() is not used: name each animation, e.g. export const clips = { spin: { duration: 4, animate(root, t, params) { … } } }");
		return [];
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		warning("clips must be an object of { name: { duration, animate(root, t, params) } }");
		return [];
	}
	const out = [];
	for (const [name, c] of Object.entries(raw)) {
		const d = c;
		if (!d || typeof d !== "object" || typeof d.animate !== "function") {
			warning(`clip "${name}": needs animate(root, t, params)`);
			continue;
		}
		if (typeof d.duration !== "number" || !(d.duration > 0)) {
			warning(`clip "${name}": needs a duration in seconds above 0`);
			continue;
		}
		const fps = typeof d.fps === "number" && d.fps > 0 ? Math.min(Math.round(d.fps), 120) : 30;
		out.push({
			name,
			duration: Math.min(d.duration, 600),
			fps,
			loop: d.loop === true,
			animate: d.animate
		});
	}
	return out;
}
function asObject(out, values) {
	if (out && out.isObject3D) return out;
	if (out && out.isBufferGeometry) {
		const color = typeof values.color === "string" ? values.color : "#b8bcc4";
		return new THREE.Mesh(out, new THREE.MeshStandardMaterial({
			color,
			roughness: .55,
			metalness: .1
		}));
	}
	throw new AssetError([{
		level: "error",
		message: `build() must return a THREE.Object3D (Mesh, Group…) or a THREE.BufferGeometry, got ${out === null ? "null" : typeof out}`
	}]);
}
/** Thrown by load() for a broken asset. `cause` is the error build() threw, when it threw one. */
var AssetError = class extends Error {
	problems;
	constructor(problems, options) {
		super(problems.filter((p) => p.level === "error").map((p) => p.message).join("; ") || "broken asset", options);
		this.problems = problems;
		this.name = "AssetError";
	}
};
/**
* The build-level checks, cheap enough for a game at load: no NaN or infinite positions, indices in range, something
* to draw, and skins that hold together (bone indices in range, weights that sum to 1).
*/
function validate(root, type) {
	const problems = [];
	const label = (o) => o.name ? `"${o.name}"` : `a ${o.type} under "${o.parent?.name || "root"}"`;
	let drawable = 0;
	let skinned = 0;
	root.traverse((o) => {
		const g = o.geometry;
		const pos = g?.attributes?.position;
		if (!g || !pos) return;
		for (let i = 0; i < pos.count * pos.itemSize; i++) {
			const v = pos.array[i];
			if (!Number.isFinite(v)) {
				problems.push({
					level: "error",
					message: `${label(o)}: positions contain NaN or Infinity`
				});
				break;
			}
		}
		if (g.index) {
			const idx = g.index.array;
			for (let i = 0; i < idx.length; i++) if (idx[i] >= pos.count) {
				problems.push({
					level: "error",
					message: `${label(o)}: index ${idx[i]} points past the ${pos.count} vertices`
				});
				break;
			}
		}
		if ((g.index ? g.index.count : pos.count) > 0) drawable++;
		else if (o.isMesh) problems.push({
			level: "warning",
			message: `${label(o)}: empty geometry (no triangles)`
		});
		const sm = o;
		if (!sm.isSkinnedMesh) return;
		skinned++;
		const bones = sm.skeleton?.bones ?? [];
		const si = g.attributes.skinIndex;
		const sw = g.attributes.skinWeight;
		if (!bones.length) problems.push({
			level: "error",
			message: `${label(o)}: a skinned mesh with no skeleton bound (call mesh.bind(skeleton))`
		});
		else if (!si || !sw) problems.push({
			level: "error",
			message: `${label(o)}: a skinned mesh without skinIndex and skinWeight attributes`
		});
		else {
			let badIndex = 0;
			let badSum = 0;
			for (let v = 0; v < pos.count; v++) {
				let sum = 0;
				for (let k = 0; k < sw.itemSize; k++) {
					const w = sw.getComponent(v, k);
					sum += w;
					if (w > 0 && si.getComponent(v, k) >= bones.length) badIndex++;
				}
				if (Math.abs(sum - 1) > .001) badSum++;
			}
			if (badIndex) problems.push({
				level: "error",
				message: `${label(o)}: ${badIndex} skin weight(s) name a bone past the skeleton's ${bones.length}`
			});
			if (badSum) problems.push({
				level: "error",
				message: `${label(o)}: skin weights of ${badSum} vertices do not sum to 1`
			});
			const outside = bones.filter((b) => {
				for (let p = b; p; p = p.parent) if (p === root) return false;
				return true;
			});
			if (outside.length) problems.push({
				level: "error",
				message: `${label(o)}: ${outside.length} bone(s) are not in the asset (add the skeleton's root bone under the asset)`
			});
		}
	});
	if (!drawable) problems.push({
		level: "error",
		message: "the asset has nothing to draw (no geometry with triangles, lines or points)"
	});
	if ((type === "character" || type === "creature") && !skinned) problems.push({
		level: "warning",
		message: `a ${type} without a skeleton: nothing for bones to move (skap/kit: skeleton() and skin())`
	});
	return problems;
}
/** Builds an asset module. A broken asset throws an AssetError with its problems (and build()'s own error as cause). */
async function load(mod, values = {}) {
	const { header, problems } = readHeader(mod.asset);
	if (typeof mod.default !== "function") problems.push({
		level: "error",
		message: "an asset needs `export default function build(params) { … }` returning a THREE.Object3D or BufferGeometry"
	});
	if (!header || problems.some((p) => p.level === "error")) throw new AssetError(problems);
	const warning = (message) => problems.push({
		level: "warning",
		message
	});
	const { specs, errors } = readParamSpecs(mod.params);
	for (const e of errors) warning(e);
	const clips = readClips(mod.clips, mod, warning);
	const resolved = resolveParams(specs, values);
	const started = performance.now();
	let built;
	try {
		built = await mod.default({ ...resolved });
	} catch (e) {
		throw new AssetError([...problems, {
			level: "error",
			message: `build() threw: ${e?.message ?? String(e)}`
		}], { cause: e });
	}
	const root = asObject(built, resolved);
	const buildMs = performance.now() - started;
	if (header.units !== "m") root.scale.multiplyScalar(UNIT_SCALE[header.units]);
	root.updateMatrixWorld(true);
	problems.push(...validate(root, header.type));
	if (problems.some((p) => p.level === "error")) throw new AssetError(problems);
	const rest = [];
	root.traverse((o) => rest.push({
		o,
		p: o.position.clone(),
		q: o.quaternion.clone(),
		s: o.scale.clone(),
		v: o.visible
	}));
	const toRest = () => {
		for (const r of rest) {
			r.o.position.copy(r.p);
			r.o.quaternion.copy(r.q);
			r.o.scale.copy(r.s);
			r.o.visible = r.v;
		}
	};
	const asset = {
		header,
		root,
		specs,
		values: resolved,
		clips: clips.map(({ name, duration, fps, loop }) => ({
			name,
			duration,
			fps,
			loop
		})),
		problems,
		status: statusOf(problems),
		buildMs,
		pose(name, t = 0) {
			toRest();
			if (name !== null) {
				const clip = clips.find((c) => c.name === name);
				if (!clip) throw new Error(`no clip "${name}"; clips: ${clips.map((c) => c.name).join(", ") || "(none)"}`);
				clip.animate(root, t, resolved);
			}
			root.updateMatrixWorld(true);
		},
		bake(names) {
			return bakeClips(asset, { names });
		},
		rebuild: (next = {}) => load(mod, next)
	};
	return asset;
}
/**
* Samples clips frame by frame into AnimationClips: every object whose transform changes gets position, rotation or
* scale keyframes. Tracks name objects by uuid, which three.js resolves, so unnamed or same-named parts still animate.
*/
function bakeClips(asset, opts = {}) {
	const objects = [];
	asset.root.traverse((o) => objects.push(o));
	const out = [];
	const m = new THREE.Matrix4();
	for (const clip of asset.clips) {
		if (opts.names && !opts.names.includes(clip.name)) continue;
		const frames = Math.min(Math.round(clip.duration * clip.fps), 3600) + 1;
		const times = new Float32Array(frames);
		const samples = objects.map(() => ({
			p: [],
			q: [],
			s: []
		}));
		const pos = new THREE.Vector3();
		const quat = new THREE.Quaternion();
		const scl = new THREE.Vector3();
		for (let f = 0; f < frames; f++) {
			const t = Math.min(f / clip.fps, clip.duration);
			times[f] = t;
			asset.pose(clip.name, t);
			objects.forEach((o, i) => {
				if (opts.world?.has(o)) m.copy(o.matrixWorld).decompose(pos, quat, scl);
				else {
					pos.copy(o.position);
					quat.copy(o.quaternion);
					scl.copy(o.scale);
				}
				samples[i].p.push(pos.x, pos.y, pos.z);
				samples[i].q.push(quat.x, quat.y, quat.z, quat.w);
				samples[i].s.push(scl.x, scl.y, scl.z);
			});
		}
		const changes = (v, k) => v.some((x, i) => Math.abs(x - v[i % k]) > 1e-6);
		const tracks = [];
		objects.forEach((o, i) => {
			const target = opts.target ? opts.target(o) : o;
			if (!target) return;
			const s = samples[i];
			if (changes(s.p, 3)) tracks.push(new THREE.VectorKeyframeTrack(`${target.uuid}.position`, times, s.p));
			if (changes(s.q, 4)) tracks.push(new THREE.QuaternionKeyframeTrack(`${target.uuid}.quaternion`, times, s.q));
			if (changes(s.s, 3)) tracks.push(new THREE.VectorKeyframeTrack(`${target.uuid}.scale`, times, s.s));
		});
		if (tracks.length) out.push(new THREE.AnimationClip(clip.name, clip.duration, tracks));
	}
	asset.pose(null);
	return out;
}
/**
* Loads an asset and never throws: a broken asset (a file that does not import, a bad header, a build that throws or
* makes bad geometry) comes back as `status: 'broken'` with its problems and a placeholder to show in its place. Pass a
* function that imports the file (`() => import('./chest.asset.js')`) so that import errors are caught too.
*/
async function loadSafe(source, values = {}) {
	try {
		const asset = await load(typeof source === "function" ? await source() : source, values);
		return {
			status: asset.status,
			problems: asset.problems,
			asset,
			root: asset.root
		};
	} catch (e) {
		const problems = e instanceof AssetError ? e.problems : [{
			level: "error",
			message: `the asset did not import: ${e?.message ?? String(e)}`
		}];
		return {
			status: "broken",
			problems,
			asset: null,
			root: placeholder(problems.find((p) => p.level === "error")?.message ?? "broken asset")
		};
	}
}
/** A red wire box, 1 m, standing on y = 0, labelled with the problem when the page has a DOM. */
function placeholder(message) {
	const group = new THREE.Group();
	group.name = "broken-asset";
	group.userData.broken = message;
	const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({
		color: 0xff3344,
		wireframe: true
	}));
	box.position.y = .5;
	group.add(box);
	if (typeof document !== "undefined") {
		const canvas = document.createElement("canvas");
		canvas.width = 512;
		canvas.height = 128;
		const ctx = canvas.getContext("2d");
		ctx.fillStyle = "#3a0d12";
		ctx.fillRect(0, 0, 512, 128);
		ctx.fillStyle = "#ffd6da";
		ctx.font = "24px sans-serif";
		const words = `broken: ${message}`.split(" ");
		let line = "";
		let y = 34;
		for (const w of words) {
			if (ctx.measureText(line + w).width > 480 && line) {
				ctx.fillText(line, 16, y);
				line = "";
				y += 30;
				if (y > 124) break;
			}
			line += w + " ";
		}
		if (y <= 124) ctx.fillText(line, 16, y);
		const texture = new THREE.CanvasTexture(canvas);
		texture.colorSpace = THREE.SRGBColorSpace;
		const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture }));
		label.scale.set(1.6, .4, 1);
		label.position.y = 1.35;
		group.add(label);
	}
	return group;
}
export { ASSET_TYPES, AssetError, FORMAT, bakeClips, coerce, hashSources, load, loadSafe, placeholder, readHeader, readParamSpecs, resolveParams, statusOf, validate };
