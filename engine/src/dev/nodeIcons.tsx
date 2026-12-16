import {
  ArrowDownToDot,
  Axis3d,
  Box,
  Boxes,
  BrickWall,
  Circle,
  FileCode,
  Flashlight,
  Globe,
  Lightbulb,
  MoveHorizontal,
  Package,
  PersonStanding,
  Scan,
  Shapes,
  Shield,
  Sun,
  Timer,
  Video,
  Volume2,
  Weight,
  type LucideIcon,
} from "lucide-react";

/**
 * One icon per built-in node type, in colour families like Godot's (the colours are in style.css, `.node-icon.f-*`).
 * A script class shows its built-in base's icon, with the script badge.
 */
type Family = "spatial" | "body" | "area" | "light" | "camera" | "audio" | "timer" | "asset" | "multimesh" | "env";

const TYPES: Record<string, { icon: LucideIcon; family: Family }> = {
  Node3D: { icon: Axis3d, family: "spatial" },
  MeshInstance3D: { icon: Box, family: "spatial" },
  RayCast3D: { icon: ArrowDownToDot, family: "spatial" },
  MultiMesh3D: { icon: Boxes, family: "multimesh" },
  Asset: { icon: Package, family: "asset" },
  CollisionObject3D: { icon: Shield, family: "body" },
  StaticBody3D: { icon: BrickWall, family: "body" },
  AnimatableBody3D: { icon: MoveHorizontal, family: "body" },
  RigidBody3D: { icon: Weight, family: "body" },
  CharacterBody3D: { icon: PersonStanding, family: "body" },
  Area3D: { icon: Scan, family: "area" },
  CollisionShape3D: { icon: Shapes, family: "area" },
  DirectionalLight3D: { icon: Sun, family: "light" },
  OmniLight3D: { icon: Lightbulb, family: "light" },
  SpotLight3D: { icon: Flashlight, family: "light" },
  Camera3D: { icon: Video, family: "camera" },
  AudioStreamPlayer3D: { icon: Volume2, family: "audio" },
  Timer: { icon: Timer, family: "timer" },
  WorldEnvironment: { icon: Globe, family: "env" },
};

/** The icon of a built-in node type (a tree entry's `type` is always one: a script keeps its base type's). */
export function NodeIcon({ type, size = 15 }: { type: string; size?: number }) {
  const t = TYPES[type];
  const I = t?.icon ?? Circle;
  return <I size={size} className={`node-icon f-${t?.family ?? "other"}`} />;
}

/** Marks a node whose class is a game script (the same icon and colour as a script file in Files). */
export function ScriptBadge({ name }: { name: string }) {
  return (
    <span className="script-badge" title={`Script: ${name}`}>
      <FileCode size={12} />
    </span>
  );
}

/**
 * The built-in type a class is, or extends through script classes, from the editor's class list (each class names the
 * class it extends). Null when the chain leaves the list before a built-in.
 */
export function builtinOf(name: string | null, classes: { name: string; base: string | null }[]): string | null {
  // a script may extend a class of the same name from another file: the set ends a walk that comes back to a name
  const seen = new Set<string>();
  for (let n = name; n && !seen.has(n); n = classes.find((c) => c.name === n)?.base ?? null) {
    if (TYPES[n]) return n;
    seen.add(n);
  }
  return null;
}
