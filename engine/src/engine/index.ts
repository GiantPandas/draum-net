/**
 * draum: a game engine on three.js in Godot's shape. A game is a tree of nodes; scripts are classes that extend node
 * types; scenes are trees of node descriptions, instanced in other scenes.
 *
 *   import { node, CharacterBody3D, Input } from 'draum';
 */
export { node, Node3D, applyProps, fieldsOf, isScene, type Props, type Scene, type SceneChild, type NodeClass, type Vec3 } from "./node.js";
export { SceneTree, print, getTree } from "./tree.js";
export { Input, type InputMap, type InputEvent } from "./input.js";
export { Random } from "./random.js";
export {
  StaticBody3D,
  RigidBody3D,
  AnimatableBody3D,
  CharacterBody3D,
  Area3D,
  CollisionShape3D,
  CollisionObject3D,
  RayCast3D,
  type RayHit,
  type SlideCollision,
  type ShapeKind,
  type PlatformOnLeave,
} from "./physics.js";
export { Asset } from "./assets.js";
export { MultiMesh3D, SpatialGrid } from "./multimesh.js";
export { MeshInstance3D, Camera3D, DirectionalLight3D, OmniLight3D, SpotLight3D, WorldEnvironment, Timer } from "./nodes.js";
export { ScreenEffect } from "./effects.js";
export type { ShaderContext, ShaderUse, MaterialShaders } from "./shaders.js";
export type { MeshLiteral, MaterialLiteral, MeshShape } from "./literals.js";
export { AudioStreamPlayer3D } from "./audio.js";
export { Engine, readGameHeader, type GameHeader } from "./engine.js";
