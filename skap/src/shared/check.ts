import { parse } from "acorn";

/** The libraries a model may import by name; anything else must be a relative file of the model's own folder. */
export const LIBRARIES = ["three", "three/addons/", "three/examples/jsm/", "three-bvh-csg", "three-mesh-bvh", "manifold-3d", "skap/kit"];

export function libraryAllowed(source: string): boolean {
  return LIBRARIES.some((a) => (a.endsWith("/") ? source.startsWith(a) && !source.includes("..") : source === a));
}

export interface SourceError {
  message: string;
  line?: number;
  column?: number;
}

/** An `export const` read without running the file: its value when it is a plain literal. */
export interface StaticExport {
  literal: boolean;
  value?: unknown;
  line: number;
  column: number;
}

export interface SourceCheck {
  error?: SourceError;
  /** Relative imports (`./x.js`, `../y.js`), static and dynamic with a literal path. */
  relative: string[];
  hasDefault: boolean;
  /** `export const asset` and `export const params`, when the file has them. */
  statics: { asset?: StaticExport; params?: StaticExport };
}

class NotLiteral extends Error {}

/** The value of a plain literal: objects, arrays, strings, numbers, booleans, null, and negative numbers. */
function literalValue(node: AstNode): unknown {
  switch (node.type) {
    case "Literal": {
      if ((node as { regex?: unknown }).regex || typeof (node as { bigint?: unknown }).bigint === "string") throw new NotLiteral();
      return node.value;
    }
    case "UnaryExpression": {
      const arg = node.argument as AstNode;
      if ((node.operator === "-" || node.operator === "+") && arg.type === "Literal" && typeof arg.value === "number") return node.operator === "-" ? -arg.value : arg.value;
      throw new NotLiteral();
    }
    case "TemplateLiteral": {
      if ((node.expressions as unknown[]).length) throw new NotLiteral();
      return (node.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("");
    }
    case "ArrayExpression":
      return (node.elements as (AstNode | null)[]).map((e) => {
        if (!e || e.type === "SpreadElement") throw new NotLiteral();
        return literalValue(e);
      });
    case "ObjectExpression": {
      const out: Record<string, unknown> = {};
      for (const p of node.properties as AstNode[]) {
        if (p.type !== "Property" || p.computed || p.method || p.kind !== "init") throw new NotLiteral();
        const key = p.key as AstNode;
        const name = key.type === "Identifier" ? (key.name as string) : key.type === "Literal" ? String(key.value) : null;
        if (name === null) throw new NotLiteral();
        out[name] = literalValue(p.value as AstNode);
      }
      return out;
    }
    default:
      throw new NotLiteral();
  }
}

interface Loc {
  start: { line: number; column: number };
}
interface AstNode {
  type: string;
  loc?: Loc;
  [key: string]: unknown;
}

/**
 * One module's source checked without running it: it parses as a module and imports only libraries the page
 * provides or relative files. Syntax errors come with their line, which a browser's failed import does not give.
 */
export function checkSource(code: string): SourceCheck {
  let ast: { body: AstNode[] };
  try {
    ast = parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true }) as never;
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number; column: number } };
    return {
      error: { message: `SyntaxError: ${err.message.replace(/ \(\d+:\d+\)$/, "")}`, line: err.loc?.line, column: err.loc ? err.loc.column + 1 : undefined },
      relative: [],
      hasDefault: false,
      statics: {},
    };
  }
  const relative: string[] = [];
  let hasDefault = false;
  const statics: SourceCheck["statics"] = {};
  let error: SourceError | undefined;
  const see = (source: unknown, loc: Loc | undefined) => {
    if (typeof source !== "string" || error) return;
    if (source.startsWith("./") || source.startsWith("../")) relative.push(source);
    else if (!libraryAllowed(source)) {
      error = {
        message: `cannot import "${source}": a model imports ${LIBRARIES.map((a) => (a.endsWith("/") ? a + "…" : a)).join(", ")} or relative files (./part.js)`,
        line: loc?.start.line,
        column: loc ? loc.start.column + 1 : undefined,
      };
    }
  };
  for (const node of ast.body) {
    if (node.type === "ExportDefaultDeclaration") hasDefault = true;
    if (node.type === "ExportNamedDeclaration") {
      const specs = (node.specifiers as { exported: { name?: string } }[] | undefined) ?? [];
      if (specs.some((s) => s.exported.name === "default")) hasDefault = true;
      const decl = node.declaration as AstNode | null;
      if (decl?.type === "VariableDeclaration") {
        for (const d of decl.declarations as AstNode[]) {
          const name = (d.id as AstNode).name as string;
          if (name !== "asset" && name !== "params") continue;
          const at = { line: d.loc?.start.line ?? 0, column: (d.loc?.start.column ?? 0) + 1 };
          try {
            statics[name] = { literal: decl.kind === "const" && !!d.init, value: d.init ? literalValue(d.init as AstNode) : undefined, ...at };
          } catch (e) {
            if (!(e instanceof NotLiteral)) throw e;
            statics[name] = { literal: false, ...at };
          }
        }
      }
    }
    if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || node.type === "ExportNamedDeclaration") {
      const src = node.source as { value?: unknown } | null | undefined;
      if (src) see(src.value, node.loc);
    }
  }
  // Dynamic imports with a literal path, anywhere in the module.
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    const node = n as AstNode;
    if (node.type === "ImportExpression") {
      const src = node.source as { type: string; value?: unknown };
      if (src.type === "Literal") see(src.value, node.loc);
    }
    for (const [k, v] of Object.entries(node)) if (k !== "loc" && v && typeof v === "object") walk(v);
  };
  walk(ast.body);
  return { error, relative, hasDefault, statics };
}
