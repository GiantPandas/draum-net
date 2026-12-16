/**
 * Monaco for the studio's code editor, bundled by vite with its workers (no CDN, nothing loaded from the network): the
 * editor core and its features, the languages a game has (JS, JSON, HTML, CSS, Markdown, GLSL), and the TypeScript
 * service for JS with draum's, three's and skap's declarations from /api/types. Loaded on first use.
 */
import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/register.all";
import "monaco-editor/languages/definitions/css/register";
import "monaco-editor/languages/definitions/html/register";
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/markdown/register";
import "monaco-editor/languages/features/json/register";
import { javascriptDefaults } from "monaco-editor/languages/features/typescript/register";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import JsonWorker from "monaco-editor/language/json/json.worker.js?worker";
import TsWorker from "monaco-editor/language/typescript/ts.worker.js?worker";

export { monaco };
export type Monaco = typeof monaco;

self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === "typescript" || label === "javascript") return new TsWorker();
    if (label === "json") return new JsonWorker();
    return new EditorWorker();
  },
};

// The game's JS: types on (hovers, completion, go to definition), no type errors (checkJs off), syntax errors shown.
// Bundler resolution (100) so `three/addons/…` and `skap/runtime` resolve through the packages' exports maps.
// ES2022 (9) and Bundler are in the worker's TypeScript (5.9) but not in Monaco's declared enums.
javascriptDefaults.setCompilerOptions({
  target: 9 as never, // ES2022
  module: 99, // ESNext
  moduleResolution: 100 as never,
  allowJs: true,
  checkJs: false,
  allowNonTsExtensions: true,
  noEmit: true,
});
javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
// every game model goes to the TS worker, open or not, so imports between game files resolve
javascriptDefaults.setEagerModelSync(true);

/** The declarations from /api/types, once. */
let typesLoaded: Promise<void> | null = null;
export function loadTypes(): Promise<void> {
  typesLoaded ??= fetch("/api/types")
    .then((r) => (r.ok ? (r.json() as Promise<{ libs: { path: string; text: string }[] }>) : Promise.reject(new Error(`/api/types: ${r.status}`))))
    .then(({ libs }) => javascriptDefaults.setExtraLibs(libs.map((l) => ({ content: l.text, filePath: l.path }))))
    .catch((e) => {
      typesLoaded = null;
      throw e;
    });
  return typesLoaded;
}

// GLSL (.glsl .vert .frag): tokens only. GLSL inside a shader's template literals stays a plain string.
monaco.languages.register({ id: "glsl", extensions: [".glsl", ".vert", ".frag"], aliases: ["GLSL"] });
monaco.languages.setLanguageConfiguration("glsl", {
  comments: { lineComment: "//", blockComment: ["/*", "*/"] },
  brackets: [
    ["{", "}"],
    ["[", "]"],
    ["(", ")"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
  ],
});
monaco.languages.setMonarchTokensProvider("glsl", {
  keywords: "attribute const uniform varying buffer shared layout centroid flat smooth noperspective patch sample break continue do for while switch case default if else in out inout return discard struct precision highp mediump lowp invariant precise true false".split(" "),
  types: "void bool int uint float double vec2 vec3 vec4 dvec2 dvec3 dvec4 bvec2 bvec3 bvec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 sampler2D sampler3D samplerCube sampler2DShadow sampler2DArray isampler2D usampler2D".split(" "),
  builtins: "radians degrees sin cos tan asin acos atan pow exp log exp2 log2 sqrt inversesqrt abs sign floor ceil fract mod min max clamp mix step smoothstep length distance dot cross normalize reflect refract faceforward matrixCompMult transpose inverse lessThan greaterThan equal notEqual any all not texture texture2D textureCube textureLod texelFetch dFdx dFdy fwidth gl_Position gl_FragColor gl_FragCoord gl_PointSize gl_VertexID gl_InstanceID gl_FrontFacing".split(" "),
  tokenizer: {
    root: [
      [/^\s*#\s*\w+/, "keyword.directive"],
      [/[a-zA-Z_]\w*/, { cases: { "@keywords": "keyword", "@types": "type", "@builtins": "predefined", "@default": "identifier" } }],
      [/\d*\.\d+([eE][-+]?\d+)?[fF]?|\d+\.\d*([eE][-+]?\d+)?[fF]?|\d+[eE][-+]?\d+[fF]?/, "number.float"],
      [/0[xX][0-9a-fA-F]+[uU]?|\d+[uU]?/, "number"],
      [/\/\/.*$/, "comment"],
      [/\/\*/, "comment", "@comment"],
      [/[{}()[\]]/, "@brackets"],
      [/[;,.]/, "delimiter"],
      [/[=><!~?:&|+\-*/^%]+/, "operator"],
    ],
    comment: [
      [/[^/*]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[/*]/, "comment"],
    ],
  },
});

monaco.editor.defineTheme("draum", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#14161a",
    "editorGutter.background": "#14161a",
    "minimap.background": "#14161a",
    "editor.lineHighlightBackground": "#1b1e23",
    "editor.lineHighlightBorder": "#00000000",
    "editorLineNumber.foreground": "#4e555f",
    "editorLineNumber.activeForeground": "#b8bec7",
    "editorIndentGuide.background1": "#ffffff10",
    "editorIndentGuide.activeBackground1": "#ffffff26",
    "editorCursor.foreground": "#dca546",
    "scrollbarSlider.background": "#ffffff14",
    "scrollbarSlider.hoverBackground": "#ffffff22",
  },
});

const LANGS: Record<string, string> = { js: "javascript", mjs: "javascript", json: "json", html: "html", css: "css", md: "markdown", glsl: "glsl", vert: "glsl", frag: "glsl" };

/** The Monaco language of a game file. */
export const languageOf = (path: string) => LANGS[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "plaintext";

/** A game file's model URI: file:///game/<path>, so relative imports between game files resolve. */
export const uriOf = (path: string) => monaco.Uri.from({ scheme: "file", path: `/game/${path}` });
