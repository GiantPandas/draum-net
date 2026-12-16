import { nodeCode, type ImportSpec, type Outline } from "../../node/scene-source.ts";
import type { GameApi } from "../api.ts";
import { baseName, childNames, className, fileStem, nameOf, relativeSpec, scriptTemplate, uniqueName } from "./model.ts";
import { sceneStore } from "./store.ts";

/** What the Add node dialog can add: a class (built in or a script's) or a scene file. */
export interface Addable {
  kind: "builtin" | "script" | "scene";
  name: string;
  /** "draum", the script's file, or the scene file. */
  from: string;
  /** The class it extends. */
  base: string | null;
  /** The export name when it is not the class name ("default" for a default export). */
  export?: string;
}

/** The file's main quote: the one it uses more. */
export function quoteOf(text: string): "'" | '"' {
  return (text.match(/'/g)?.length ?? 0) >= (text.match(/"/g)?.length ?? 0) ? "'" : '"';
}

/**
 * How the scene file names a class or scene: the name it already imports it under, or a new import. Null when the
 * codec cannot import it (a default export of a script).
 */
export function bindingFor(outline: Outline, a: Addable): { type: string; imports: ImportSpec[] } | null {
  const ims = outline.imports;
  if (a.kind === "builtin") {
    const named = ims.find((im) => im.from === "draum" && im.names.some((n) => n.imported === a.name));
    if (named) return { type: named.names.find((n) => n.imported === a.name)!.local, imports: [] };
    const ns = ims.find((im) => im.from === "draum" && im.namespace);
    if (ns) return { type: `${ns.namespace}.${a.name}`, imports: [] };
    return { type: a.name, imports: [{ name: a.name, from: "draum" }] };
  }
  const mine = ims.filter((im) => im.path === a.from);
  if (a.kind === "scene") {
    const def = mine.find((im) => im.default);
    if (def) return { type: def.default!, imports: [] };
    const local = className(baseName(a.from).replace(/\.scene\.m?js$/, ""));
    const name = local[0].toLowerCase() + local.slice(1);
    return { type: name, imports: [{ name, from: a.from }] };
  }
  const exp = a.export ?? a.name;
  if (exp === "default") {
    const def = mine.find((im) => im.default);
    return def ? { type: def.default!, imports: [] } : null;
  }
  const named = mine.flatMap((im) => im.names).find((n) => n.imported === exp);
  if (named) return { type: named.local, imports: [] };
  return { type: exp, imports: [{ name: exp, from: a.from }] };
}

/** The props a new node starts with: a name no sibling has, and what its type needs to show something. */
export function startProps(a: Addable, siblings: string[], src: string | null): Record<string, unknown> {
  const base = a.kind === "scene" ? className(baseName(a.from).replace(/\.scene\.m?js$/, "")) : a.name;
  const props: Record<string, unknown> = { name: uniqueName(base, siblings) };
  const type = a.kind === "builtin" ? a.name : a.base;
  if (type === "MeshInstance3D") Object.assign(props, { mesh: { shape: "box", size: [1, 1, 1] }, material: { color: "#b8bcc4" } });
  else if (type === "CollisionShape3D") Object.assign(props, { shape: "box", size: [1, 1, 1] });
  else if ((type === "Asset" || type === "MultiMesh3D") && src) props.src = src;
  return props;
}

/** Adds a node (or a scene instance) as the last child of a call; it is selected after the reload. */
export async function addNode(parent: string, a: Addable, src: string | null) {
  const doc = sceneStore.get().doc;
  if (!doc) return;
  const b = bindingFor(doc.outline, a);
  if (!b) return sceneStore.say(`${a.name} is the default export of ${a.from}: import it in the scene first, or export it by name`, "warn");
  const props = startProps(a, childNames(doc.outline, parent), src);
  const code = nodeCode(b.type, props, quoteOf(doc.text));
  await sceneStore.edit([{ op: "add", parent, code, imports: b.imports }], { label: `add ${props.name}`, select: "result" });
}

/**
 * Attach script: writes scripts/<name>.js with a class extending the node's type, then makes the call use it
 * (setType and its import). The class is named after the node.
 */
export async function attachScript(api: GameApi, id: number) {
  const st = sceneStore.get();
  const doc = st.doc;
  const m = sceneStore.mapping(api).get(id);
  const call = m?.call ? doc?.outline.calls[m.call] : undefined;
  if (!doc || !call) return;
  const info = api.inspect(id) as { class?: { name: string; from: string | null }; type?: string } | null;
  const cls = info?.class;
  if (!cls) return;
  const classes = (await api.editor?.classes()) ?? [];
  const own = classes.find((c) => c.name === cls.name && (c.from === cls.from || cls.from === null));
  let importLine: string;
  const files = new Set((await sceneStore.files()).map((f) => f.path));
  const taken = classes.map((c) => c.name);
  let name = className(nameOf(call) || cls.name);
  if (name === cls.name) name = `${name}Script`;
  name = uniqueName(name, taken);
  let path = `scripts/${fileStem(name)}.js`;
  for (let i = 2; files.has(path); i++) path = `scripts/${fileStem(name)}${i}.js`;
  const q = quoteOf(doc.text);
  if (!own || own.kind === "builtin") importLine = `import { ${cls.name} } from ${q}draum${q};`;
  else {
    const spec = relativeSpec(path, own.from);
    const exp = own.export ?? own.name;
    importLine = exp === "default" ? `import ${own.name} from ${q}${spec}${q};` : exp === own.name ? `import { ${own.name} } from ${q}${spec}${q};` : `import { ${exp} as ${own.name} } from ${q}${spec}${q};`;
  }
  const text = scriptTemplate(name, { name: cls.name, importLine });
  if (!(await sceneStore.create(path, text))) return;
  const res = await sceneStore.edit([{ op: "setType", id: call.id, type: name, import: { name, from: path } }], { label: `attach ${path}` });
  if (res) sceneStore.say(`attached ${path}: ${name} extends ${cls.name}`);
}
