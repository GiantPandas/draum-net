import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
// src/kit/index.ts
/** Builds bones from a tree of names and positions (in the asset's space). Bones start unrotated. */
function skeleton(spec) {
	const bones = [];
	const make = (s, parentAt) => {
		if (bones.some((b) => b.name === s.name)) throw new Error(`skeleton: two bones are named "${s.name}"`);
		const b = new THREE.Bone();
		b.name = s.name;
		const at = new THREE.Vector3(...s.at);
		b.position.copy(parentAt ? at.clone().sub(parentAt) : at);
		b.userData.head = s.at;
		if (s.tail) b.userData.tail = s.tail;
		bones.push(b);
		for (const c of s.children ?? []) b.add(make(c, at));
		return b;
	};
	return {
		root: make(spec, null),
		bones,
		skeleton: new THREE.Skeleton(bones),
		get(name) {
			const b = bones.find((x) => x.name === name);
			if (!b) throw new Error(`no bone "${name}"; bones: ${bones.map((x) => x.name).join(", ")}`);
			return b;
		}
	};
}
/** Each bone as the segment(s) its weights are measured from: head to each child's head, or head to its tail. */
function segments(rig, only) {
	const out = [];
	rig.bones.forEach((bone, i) => {
		if (only && !only.includes(bone.name)) return;
		const head = new THREE.Vector3(...bone.userData.head);
		const kids = bone.children.filter((c) => c.isBone);
		if (kids.length) for (const k of kids) out.push({
			bone: i,
			a: head,
			b: new THREE.Vector3(...k.userData.head)
		});
		else if (bone.userData.tail) out.push({
			bone: i,
			a: head,
			b: new THREE.Vector3(...bone.userData.tail)
		});
		else if (bone.parent && bone.parent.isBone) {
			const ph = new THREE.Vector3(...bone.parent.userData.head);
			out.push({
				bone: i,
				a: head,
				b: head.clone().add(head.clone().sub(ph).multiplyScalar(.5))
			});
		} else out.push({
			bone: i,
			a: head,
			b: head.clone()
		});
	});
	if (only) for (const name of only) rig.get(name);
	return out;
}
function bind(geometry, rig, material) {
	const mesh = new THREE.SkinnedMesh(geometry, material ?? new THREE.MeshStandardMaterial({
		color: 0xb8bcc4,
		roughness: .6
	}));
	if (!rig.root.parent) mesh.add(rig.root);
	mesh.updateMatrixWorld(true);
	rig.root.updateMatrixWorld(true);
	mesh.bind(rig.skeleton);
	return mesh;
}
/**
* A skinned mesh with smooth automatic weights: each vertex follows the bones nearest to it, by distance to the bone
* segments. Build the geometry in the same space as the bone positions, in its rest pose.
*/
function skin(geometry, rig, opts = {}) {
	const falloff = opts.falloff ?? 6;
	const k = Math.max(1, Math.min(4, Math.round(opts.influences ?? 4)));
	const segs = segments(rig, opts.only);
	const pos = geometry.getAttribute("position");
	const index = new Uint16Array(pos.count * 4);
	const weight = new Float32Array(pos.count * 4);
	const p = new THREE.Vector3();
	const line = new THREE.Line3();
	const closest = new THREE.Vector3();
	const best = /* @__PURE__ */ new Map();
	for (let v = 0; v < pos.count; v++) {
		p.fromBufferAttribute(pos, v);
		best.clear();
		for (const s of segs) {
			line.set(s.a, s.b);
			line.closestPointToPoint(p, true, closest);
			const w = 1 / Math.max(closest.distanceTo(p), 1e-4) ** falloff;
			best.set(s.bone, Math.max(best.get(s.bone) ?? 0, w));
		}
		const top = [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
		const sum = top.reduce((n, [, w]) => n + w, 0);
		top.forEach(([bone, w], j) => {
			index[v * 4 + j] = bone;
			weight[v * 4 + j] = w / sum;
		});
	}
	geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(index, 4));
	geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weight, 4));
	return bind(geometry, rig, opts.material);
}
/**
* One skinned mesh from parts that each move rigidly with one bone: the blocky, low-poly character. With colours, the
* material uses vertex colours.
*/
function skinParts(parts, rig, material) {
	if (!parts.length) throw new Error("skinParts: no parts");
	const indexed = parts.every((x) => x.geometry.index);
	const shared = [
		"position",
		"normal",
		"uv"
	].filter((a) => parts.every((x) => x.geometry.getAttribute(a)));
	const colored = parts.some((x) => x.color !== void 0);
	const color = new THREE.Color();
	const geoms = parts.map((x) => {
		const src = indexed ? x.geometry : x.geometry.index ? x.geometry.toNonIndexed() : x.geometry;
		const g = new THREE.BufferGeometry();
		for (const a of shared) g.setAttribute(a, src.getAttribute(a));
		if (src.index) g.setIndex(src.index);
		const n = src.getAttribute("position").count;
		const bone = rig.bones.indexOf(rig.get(x.bone));
		const si = new Uint16Array(n * 4);
		const sw = new Float32Array(n * 4);
		for (let v = 0; v < n; v++) {
			si[v * 4] = bone;
			sw[v * 4] = 1;
		}
		g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
		g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
		if (colored) {
			color.set(x.color ?? 0xffffff);
			const c = new Float32Array(n * 3);
			for (let v = 0; v < n; v++) color.toArray(c, v * 3);
			g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
		}
		return g;
	});
	const merged = mergeGeometries(geoms);
	if (!merged) throw new Error("skinParts: the parts' geometries could not be merged");
	return bind(merged, rig, material ?? new THREE.MeshStandardMaterial({
		color: 0xffffff,
		roughness: .7,
		vertexColors: colored
	}));
}
/**
* A texture drawn by a function on a square canvas, `size` pixels a side (keep it a power of two), in the sRGB colour
* space as colour maps need. For data maps (roughness, normal), set `texture.colorSpace = THREE.NoColorSpace`.
*/
function canvasTexture(size, draw) {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = size;
	draw(canvas.getContext("2d"), size);
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.anisotropy = 4;
	return texture;
}
export { canvasTexture, skeleton, skin, skinParts };
