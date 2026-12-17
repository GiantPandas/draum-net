import { $ as StaticBody3D, B as WorldEnvironment, F as DirectionalLight3D, G as print, I as MeshInstance3D, J as CharacterBody3D, K as AnimatableBody3D, L as OmniLight3D, P as Camera3D, Q as RigidBody3D, R as SpotLight3D, U as SceneTree, W as getTree, X as CollisionShape3D, Y as CollisionObject3D, Z as RayCast3D, _ as Asset, f as AudioStreamPlayer3D, ft as isScene, g as SpatialGrid, h as MultiMesh3D, m as ScreenEffect, ot as Node3D, pt as node, q as Area3D, r as readGameHeader, st as applyProps, t as Engine, tt as Input, ut as fieldsOf, vt as Random, z as Timer } from "./engine-DQ8dUvIe.js";
// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __exportAll = (all, flags) => {
	let target = Object.setPrototypeOf({}, null);
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!(flags & 1)) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return flags & 2 ? target : Object.preventExtensions(target);
};
// src/engine/index.ts
var engine_exports = /* @__PURE__ */ __exportAll({
	AnimatableBody3D: () => AnimatableBody3D,
	Area3D: () => Area3D,
	Asset: () => Asset,
	AudioStreamPlayer3D: () => AudioStreamPlayer3D,
	Camera3D: () => Camera3D,
	CharacterBody3D: () => CharacterBody3D,
	CollisionObject3D: () => CollisionObject3D,
	CollisionShape3D: () => CollisionShape3D,
	DirectionalLight3D: () => DirectionalLight3D,
	Engine: () => Engine,
	Input: () => Input,
	MeshInstance3D: () => MeshInstance3D,
	MultiMesh3D: () => MultiMesh3D,
	Node3D: () => Node3D,
	OmniLight3D: () => OmniLight3D,
	Random: () => Random,
	RayCast3D: () => RayCast3D,
	RigidBody3D: () => RigidBody3D,
	SceneTree: () => SceneTree,
	ScreenEffect: () => ScreenEffect,
	SpatialGrid: () => SpatialGrid,
	SpotLight3D: () => SpotLight3D,
	StaticBody3D: () => StaticBody3D,
	Timer: () => Timer,
	WorldEnvironment: () => WorldEnvironment,
	applyProps: () => applyProps,
	fieldsOf: () => fieldsOf,
	getTree: () => getTree,
	isScene: () => isScene,
	node: () => node,
	print: () => print,
	readGameHeader: () => readGameHeader
});
export { engine_exports as t };
