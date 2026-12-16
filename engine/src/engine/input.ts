import * as THREE from "three";
import { isDeviceName, isIoName, isKeyCode } from "./device-names.js";
import { callSite, ctx } from "./harness/context.js";
import { natives } from "./harness/natives.js";

/**
 * Input as actions. game.js maps each action to keys, mouse buttons and gamepad inputs; game code reads actions only,
 * so scripted input, playtests and recordings all speak actions and replay exactly.
 *
 * Bindings: a KeyboardEvent.code ('KeyA', 'Space', 'ArrowLeft'), 'mouse:left' | 'mouse:right' | 'mouse:middle', or
 * a gamepad input of the standard mapping: 'pad:a' 'pad:b' 'pad:x' 'pad:y' 'pad:lb' 'pad:rb' 'pad:lt' 'pad:rt'
 * 'pad:select' 'pad:start' 'pad:l3' 'pad:r3' 'pad:up' 'pad:down' 'pad:left' 'pad:right', and stick halves
 * 'pad:lx-' 'pad:lx+' 'pad:ly-' 'pad:ly+' 'pad:rx-' 'pad:rx+' 'pad:ry-' 'pad:ry+'.
 */
export type InputMap = Record<string, string[]>;

/**
 * One change of an action's strength, at a tick: what recordings and scripted input are made of. Device entries have
 * the same shape with a namespaced name (key:KeyR, pointer:x, wheel:y …, see harness/devices.ts), and so do load
 * deliveries (io, io:<seq>).
 */
export type InputEvent = [tick: number, action: string, strength: number];

/** Where the actions come from each tick: the devices (live play) or a script (headless runs, playtests, replays). */
export interface InputSource {
  /** The strength of every action at this tick (missing = 0). */
  read(tick: number, map: InputMap): Map<string, number>;
}

const PAD_BUTTONS: Record<string, number> = {
  a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, select: 8, start: 9, l3: 10, r3: 11, up: 12, down: 13, left: 14, right: 15,
};
const PAD_AXES: Record<string, [number, 1 | -1]> = {
  "lx-": [0, -1], "lx+": [0, 1], "ly-": [1, -1], "ly+": [1, 1], "rx-": [2, -1], "rx+": [2, 1], "ry-": [3, -1], "ry+": [3, 1],
};
const MOUSE: Record<string, number> = { left: 0, middle: 1, right: 2 };

/** Checks an input map; returns its problems (unknown bindings), empty when it is fine. */
export function checkInputMap(map: unknown): string[] {
  if (map === undefined) return [];
  if (!map || typeof map !== "object" || Array.isArray(map)) return ["input must be an object of { action: [bindings] }"];
  const problems: string[] = [];
  for (const [action, list] of Object.entries(map as Record<string, unknown>)) {
    if (!Array.isArray(list)) {
      problems.push(`input.${action} must be a list of bindings, like ['KeyA', 'ArrowLeft', 'pad:left']`);
      continue;
    }
    for (const b of list) {
      if (typeof b !== "string") problems.push(`input.${action}: a binding must be a string`);
      else if (b.startsWith("pad:")) {
        const k = b.slice(4);
        if (!(k in PAD_BUTTONS) && !(k in PAD_AXES)) problems.push(`input.${action}: unknown gamepad input "${b}"`);
      } else if (b.startsWith("mouse:")) {
        if (!(b.slice(6) in MOUSE)) problems.push(`input.${action}: unknown mouse button "${b}" (mouse:left, mouse:right, mouse:middle)`);
      } else if (!isKeyCode(b)) {
        problems.push(`input.${action}: unknown key "${b}" (use KeyboardEvent.code names: KeyA, Space, ArrowLeft, ShiftLeft…)`);
      }
    }
  }
  return problems;
}

/** The mouse's press on a [data-action] element, in DeviceInput's presses by pointer (pointer ids are 0 or more). */
const MOUSE_POINTER = -1;

/**
 * Live input: keyboard, mouse buttons and gamepads, read once per tick. A press on an element with data-action holds
 * that action until the pointer comes up (a mouse's last button or a finger; a press and release within one tick is
 * held for that tick). Only a person's events count: an event that game code or the harness dispatches is not trusted
 * and presses nothing.
 */
export class DeviceInput implements InputSource {
  private keys = new Set<string>();
  private mouse = new Set<number>();
  /** Pressed since the last read: a tap shorter than a tick still counts for one tick. */
  private latchedKeys = new Set<string>();
  private latchedMouse = new Set<number>();
  /** The action each pointer holds down on a [data-action] element: a finger's by its pointer id, the mouse's as MOUSE_POINTER. */
  private pointers = new Map<number, string>();
  private latchedActions = new Set<string>();
  private cleanup: (() => void)[] = [];

  constructor(
    private map: InputMap,
    target: Window,
    surface: HTMLElement,
  ) {
    const down = (ev: Event) => {
      const e = ev as KeyboardEvent;
      if (!e.isTrusted) return;
      if (this.bound(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.latchedKeys.add(e.code);
    };
    const up = (e: Event) => {
      if (e.isTrusted) this.keys.delete((e as KeyboardEvent).code);
    };
    const blur = () => {
      this.keys.clear();
      this.mouse.clear();
      this.pointers.clear();
    };
    // A press on a data-action element holds its action: a finger's from its pointerdown, the mouse's from its
    // mousedown (a pointerdown the game cancels sends none, and presses nothing), as playtests and --press press it.
    // The window sees the release wherever the pointer is; no capture is taken, so the game's own pointer events go
    // where they go in a replay.
    const hold = (id: number, target: EventTarget | null) => {
      const action = (target as Element | null)?.closest?.<HTMLElement>("[data-action]")?.dataset.action;
      if (!action) return false;
      this.pointers.set(id, action);
      this.latchedActions.add(action);
      return true;
    };
    const pdown = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.isTrusted && e.pointerType !== "mouse") hold(e.pointerId, e.target);
    };
    const pend = (ev: Event) => {
      const e = ev as PointerEvent;
      if (e.isTrusted) this.pointers.delete(e.pointerType === "mouse" ? MOUSE_POINTER : e.pointerId);
    };
    const mdown = (ev: Event) => {
      const e = ev as MouseEvent;
      if (!e.isTrusted || hold(MOUSE_POINTER, e.target)) return;
      this.mouse.add(e.button);
      this.latchedMouse.add(e.button);
    };
    const mup = (ev: Event) => {
      const e = ev as MouseEvent;
      if (!e.isTrusted) return;
      this.mouse.delete(e.button);
      // the last button is up
      if (!e.buttons) this.pointers.delete(MOUSE_POINTER);
    };
    this.cleanup.push(
      natives.listen(target, "keydown", down),
      natives.listen(target, "keyup", up),
      natives.listen(target, "blur", blur),
      natives.listen(surface, "pointerdown", pdown),
      ...["pointerup", "pointercancel"].map((type) => natives.listen(target, type, pend, { capture: true })),
      natives.listen(surface, "mousedown", mdown),
      natives.listen(target, "mouseup", mup),
    );
    natives.listen(surface, "contextmenu", (e) => e.preventDefault());
  }

  private bound(code: string) {
    return Object.values(this.map).some((list) => list.includes(code));
  }

  read(): Map<string, number> {
    const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads().filter((p): p is Gamepad => !!p) : [];
    const out = new Map<string, number>();
    for (const [action, list] of Object.entries(this.map)) {
      let s = 0;
      for (const b of list) {
        if (b.startsWith("pad:")) {
          const k = b.slice(4);
          for (const pad of pads) {
            if (k in PAD_BUTTONS) s = Math.max(s, pad.buttons[PAD_BUTTONS[k]]?.value ?? 0);
            else if (k in PAD_AXES) {
              const [axis, sign] = PAD_AXES[k];
              const v = (pad.axes[axis] ?? 0) * sign;
              if (v > 0.2) s = Math.max(s, Math.min(1, (v - 0.2) / 0.8));
            }
          }
        } else if (b.startsWith("mouse:")) {
          const m = MOUSE[b.slice(6)];
          if (this.mouse.has(m) || this.latchedMouse.has(m)) s = 1;
        } else if (this.keys.has(b) || this.latchedKeys.has(b)) s = 1;
      }
      if (this.latchedActions.has(action) || [...this.pointers.values()].includes(action)) s = 1;
      if (s > 0) out.set(action, Math.round(s * 1000) / 1000);
    }
    this.latchedKeys.clear();
    this.latchedMouse.clear();
    this.latchedActions.clear();
    return out;
  }

  dispose() {
    for (const f of this.cleanup) f();
  }
}

/**
 * Input from a list of events (a recording or a script): an action keeps its strength until its next event. Device
 * entries are kept apart, by tick, for the tick boundary to dispatch (devices(tick)). In a scripted run the keys and
 * buttons those events press hold the actions bound to them, as in live play: the tick boundary reports them (press,
 * tap). A replay's actions come from its recording only. Load deliveries are not input here (io.ts reads them).
 */
export class ScriptedInput implements InputSource {
  private byTick = new Map<number, InputEvent[]>();
  private deviceByTick = new Map<number, InputEvent[]>();
  private state = new Map<string, number>();
  /** Keys and mouse buttons (bindings: KeyD, mouse:left) the dispatched events hold. */
  private held = new Set<string>();
  /** Pressed since the tick before: a press and release within one tick hold their actions for that tick. */
  private latched = new Set<string>();
  /** Actions a press on a [data-action] element holds until the last mouse button comes up, and those pressed since the tick before. */
  private pointerHeld = new Set<string>();
  private tapped = new Set<string>();
  /**
   * The mouse buttons down after the device entries of the ticks peek has read (a click: entry presses and releases the
   * left one). Every button counts: a press on a [data-action] element with the back button ends when it comes up too,
   * though it binds no action.
   */
  private buttons = new Set<number>();
  /** The actions keys, buttons and taps held at the tick peek computed last, and at the tick before it. */
  private byDevices = new Set<string>();
  private byDevicesBefore = new Set<string>();
  private lastTick = -1;
  /** The actions of the tick peek computed last. */
  private peeked: { tick: number; actions: Map<string, number> } | null = null;
  /** A function of the game state that sets actions each tick, over the events (a playtest's bot). */
  drive: ((tick: number) => Record<string, number | boolean> | void) | null = null;

  constructor(events: InputEvent[] = []) {
    this.add(events);
  }

  add(events: InputEvent[]) {
    for (const e of events) {
      if (isIoName(e[1])) continue;
      const by = isDeviceName(e[1]) ? this.deviceByTick : this.byTick;
      const list = by.get(e[0]) ?? [];
      list.push(e);
      by.set(e[0], list);
    }
  }

  /** Sets an action from this tick on (a playtest's hold and release). */
  set(tick: number, action: string, strength: number) {
    this.add([[tick, action, strength]]);
  }

  /** The device entries of a tick, in order. */
  devices(tick: number): readonly InputEvent[] {
    return this.deviceByTick.get(tick) ?? [];
  }

  /** A key or mouse button that a dispatched event pressed or released: it holds the actions bound to it. */
  press(binding: string, down: boolean) {
    if (down) {
      this.held.add(binding);
      this.latched.add(binding);
    } else this.held.delete(binding);
  }

  /**
   * A mouse button pressed on a [data-action] element: the action is held until the last button comes up (the tick
   * whose entries leave none down, as the pointerup ends it live), and for one tick at least, as DeviceInput holds it.
   */
  tap(action: string) {
    this.pointerHeld.add(action);
    this.tapped.add(action);
  }

  /** Whether keys, buttons or taps held the action at the tick peek computed last or at the one before. */
  heldByDevices(action: string): boolean {
    return this.byDevices.has(action) || this.byDevicesBefore.has(action);
  }

  /**
   * The actions at this tick, computed once (drive runs once) and kept for read(tick): the tick boundary looks at them
   * before the tick reads them. Keys, buttons and taps merge with the action entries by max.
   */
  peek(tick: number, map: InputMap): Map<string, number> {
    if (this.peeked?.tick === tick) return this.peeked.actions;
    for (let t = this.lastTick + 1; t <= tick; t++) {
      for (const [, action, strength] of this.byTick.get(t) ?? []) {
        if (strength > 0) this.state.set(action, strength);
        else this.state.delete(action);
      }
      for (const [, name, v] of this.deviceByTick.get(t) ?? []) {
        if (name === "pointer:down") this.buttons.add(v);
        else if (name === "pointer:up") this.buttons.delete(v);
        else if (name.startsWith("click:")) this.buttons.delete(0);
      }
    }
    this.lastTick = tick;
    if (!this.buttons.size) this.pointerHeld.clear();
    const out = new Map(this.state);
    this.byDevicesBefore = this.byDevices;
    this.byDevices = new Set();
    for (const [action, list] of Object.entries(map)) {
      if (this.pointerHeld.has(action) || this.tapped.has(action) || list.some((b) => this.held.has(b) || this.latched.has(b))) this.byDevices.add(action);
    }
    // a key or button gives strength 1, the most an action has
    for (const action of this.byDevices) out.set(action, 1);
    this.latched.clear();
    this.tapped.clear();
    const driven = this.drive?.(tick);
    if (driven) {
      for (const [a, v] of Object.entries(driven)) {
        const s = typeof v === "boolean" ? (v ? 1 : 0) : Math.max(0, Math.min(1, Number(v) || 0));
        if (s > 0) out.set(a, s);
        else out.delete(a);
      }
    }
    this.peeked = { tick, actions: out };
    return out;
  }

  read(tick: number, map: InputMap): Map<string, number> {
    return this.peek(tick, map);
  }
}

/** The actions of a tree, tick by tick, and the record of every change (a replayable recording). */
export class InputState {
  private strength = new Map<string, number>();
  private pressedAt = new Map<string, number>();
  private releasedAt = new Map<string, number>();
  private tick = -1;
  /** Every change of an action's strength, by tick. */
  readonly recording: InputEvent[] = [];

  constructor(
    public readonly map: InputMap,
    public source: InputSource,
  ) {}

  /** Reads this tick's actions from the source. */
  update(tick: number) {
    this.tick = tick;
    const next = this.source.read(tick, this.map);
    for (const [a, s] of next) {
      const before = this.strength.get(a) ?? 0;
      if (s !== before) this.recording.push([tick, a, s]);
      if (before < 0.5 && s >= 0.5) this.pressedAt.set(a, tick);
      this.strength.set(a, s);
    }
    for (const [a, before] of this.strength) {
      if (next.has(a)) continue;
      this.recording.push([tick, a, 0]);
      if (before >= 0.5) this.releasedAt.set(a, tick);
      this.strength.delete(a);
    }
  }

  /**
   * An action game.js does not define is never pressed and reads 0. The tree's trace gets one warning per name, with
   * the line that first asked for it; the names one call asks for that are new go in one warning (`getVector('left',
   * 'right', 'up', 'down')`). Names asked at one line by different calls (`flip ? 'jmup' : 'jupm'`) get one each.
   * `draum check` finds the literal names too, with nothing run.
   */
  private known(...actions: string[]) {
    const unknown = [...new Set(actions)].filter((a) => !(a in this.map) && !this.warned.has(a));
    if (!unknown.length) return;
    for (const a of unknown) this.warned.add(a);
    const at = callSite();
    const names = unknown.map((a) => `"${a}"`).join(", ");
    const text = `no action${unknown.length > 1 ? "s" : ""} ${names} in game.js input (actions: ${Object.keys(this.map).join(", ") || "none"})${at ? ` at ${at}` : ""}`;
    ctx.tree?._warn(text, undefined, { rule: "unknown-action", at: at ?? undefined, about: names });
  }
  private warned = new Set<string>();

  isActionPressed(action: string): boolean {
    this.known(action);
    return (this.strength.get(action) ?? 0) >= 0.5;
  }
  isActionJustPressed(action: string): boolean {
    this.known(action);
    return this.pressedAt.get(action) === this.tick;
  }
  isActionJustReleased(action: string): boolean {
    this.known(action);
    return this.releasedAt.get(action) === this.tick;
  }
  getActionStrength(action: string): number {
    this.known(action);
    return this.strength.get(action) ?? 0;
  }
  /** positive − negative, from −1 to 1. */
  getAxis(negative: string, positive: string): number {
    this.known(negative, positive);
    return this.axis(negative, positive);
  }
  /** A 2D direction from four actions, no longer than 1. */
  getVector(negX: string, posX: string, negY: string, posY: string): THREE.Vector2 {
    this.known(negX, posX, negY, posY);
    const v = new THREE.Vector2(this.axis(negX, posX), this.axis(negY, posY));
    if (v.lengthSq() > 1) v.normalize();
    return v;
  }
  private axis(negative: string, positive: string): number {
    return (this.strength.get(positive) ?? 0) - (this.strength.get(negative) ?? 0);
  }
  /** The actions held now, for the inspector and traces. */
  held(): Record<string, number> {
    return Object.fromEntries(this.strength);
  }
}

let active: InputState | null = null;

/** @internal the tree being run sets this */
export function setActiveInput(state: InputState | null) {
  active = state;
}

function need(): InputState {
  if (!active) throw new Error("Input is read while a game runs (in ready, physicsProcess or process)");
  return active;
}

/** Godot's Input singleton, over the running tree's actions. */
export const Input = {
  isActionPressed: (action: string) => need().isActionPressed(action),
  isActionJustPressed: (action: string) => need().isActionJustPressed(action),
  isActionJustReleased: (action: string) => need().isActionJustReleased(action),
  getActionStrength: (action: string) => need().getActionStrength(action),
  getAxis: (negative: string, positive: string) => need().getAxis(negative, positive),
  getVector: (negX: string, posX: string, negY: string, posY: string) => need().getVector(negX, posX, negY, posY),
};
