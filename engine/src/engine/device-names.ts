/**
 * KeyboardEvent codes and the names of device entries in recordings. No imports: the CLI checks `--press key:<code>`
 * with this module, the page dispatches keys with its US key table.
 */

const KEY_CODE =
  /^(Key[A-Z]|Digit\d|Numpad\w+|Arrow(Up|Down|Left|Right)|F\d{1,2}|Space|Enter|Escape|Tab|Backspace|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Meta(Left|Right)|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash|CapsLock|Delete|Insert|Home|End|PageUp|PageDown)$/;

/** A KeyboardEvent.code the engine knows: what a game.js binding, `--press key:<code>` and `t.key(code)` take. */
export function isKeyCode(code: string): boolean {
  return KEY_CODE.test(code);
}

/** What the message for a code that is not one says after the code. */
export const KEY_CODE_EXAMPLES = "for example KeyA, Digit1, Space, ArrowLeft, Enter, Escape, ShiftLeft";

/** Device entries in recordings and scripted input: they are dispatched as DOM events, they are not actions. */
export function isDeviceName(name: string): boolean {
  return /^(key|pointer|wheel|click):/.test(name);
}

/** Load deliveries in recordings: [tick, "io", count], [tick, "io:<seq>", 1] and [0, "io:start", count]. */
export function isIoName(name: string): boolean {
  return name === "io" || name.startsWith("io:");
}

/** [key, key with Shift, keyCode] by code, US layout. */
const TABLE = new Map<string, [string, string, number]>([
  ["Space", [" ", " ", 32]],
  ["Enter", ["Enter", "Enter", 13]],
  ["Escape", ["Escape", "Escape", 27]],
  ["Tab", ["Tab", "Tab", 9]],
  ["Backspace", ["Backspace", "Backspace", 8]],
  ["ArrowLeft", ["ArrowLeft", "ArrowLeft", 37]],
  ["ArrowUp", ["ArrowUp", "ArrowUp", 38]],
  ["ArrowRight", ["ArrowRight", "ArrowRight", 39]],
  ["ArrowDown", ["ArrowDown", "ArrowDown", 40]],
  ["ShiftLeft", ["Shift", "Shift", 16]],
  ["ShiftRight", ["Shift", "Shift", 16]],
  ["ControlLeft", ["Control", "Control", 17]],
  ["ControlRight", ["Control", "Control", 17]],
  ["AltLeft", ["Alt", "Alt", 18]],
  ["AltRight", ["Alt", "Alt", 18]],
  ["MetaLeft", ["Meta", "Meta", 91]],
  ["MetaRight", ["Meta", "Meta", 93]],
  ["CapsLock", ["CapsLock", "CapsLock", 20]],
  ["Minus", ["-", "_", 189]],
  ["Equal", ["=", "+", 187]],
  ["BracketLeft", ["[", "{", 219]],
  ["BracketRight", ["]", "}", 221]],
  ["Backslash", ["\\", "|", 220]],
  ["Semicolon", [";", ":", 186]],
  ["Quote", ["'", '"', 222]],
  ["Backquote", ["`", "~", 192]],
  ["Comma", [",", "<", 188]],
  ["Period", [".", ">", 190]],
  ["Slash", ["/", "?", 191]],
  ["Delete", ["Delete", "Delete", 46]],
  ["Insert", ["Insert", "Insert", 45]],
  ["Home", ["Home", "Home", 36]],
  ["End", ["End", "End", 35]],
  ["PageUp", ["PageUp", "PageUp", 33]],
  ["PageDown", ["PageDown", "PageDown", 34]],
  ["NumpadAdd", ["+", "+", 107]],
  ["NumpadSubtract", ["-", "-", 109]],
  ["NumpadMultiply", ["*", "*", 106]],
  ["NumpadDivide", ["/", "/", 111]],
  ["NumpadDecimal", [".", ".", 110]],
  ["NumpadEnter", ["Enter", "Enter", 13]],
]);
for (let i = 0; i < 26; i++) {
  const c = String.fromCharCode(65 + i);
  TABLE.set(`Key${c}`, [c.toLowerCase(), c, 65 + i]);
}
for (let i = 0; i < 10; i++) {
  TABLE.set(`Digit${i}`, [String(i), ")!@#$%^&*("[i], 48 + i]);
  TABLE.set(`Numpad${i}`, [String(i), String(i), 96 + i]);
}
for (let i = 1; i <= 24; i++) TABLE.set(`F${i}`, [`F${i}`, `F${i}`, 111 + i]);

/** The key and keyCode a US keyboard gives for a code ("Unidentified" and 0 for a code it has not). */
export function usKey(code: string, shift: boolean): { key: string; keyCode: number } {
  const k = TABLE.get(code);
  return k ? { key: shift ? k[1] : k[0], keyCode: k[2] } : { key: "Unidentified", keyCode: 0 };
}
