import { currentOwner, scopeHooks } from "./harness/context.js";
import type { Node3D } from "./node.js";

/** An element of ui.html as it was loaded. */
interface Pristine {
  attrs: [string, string][];
  children: ChildNode[];
  /** The element of ui.html it was in (none for the root). */
  home: Element | null;
}

/** A form control of ui.html. */
type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** A form control's value, and for an input its checked state. */
interface ControlState {
  value: string;
  checked?: boolean;
}

/** What autoloads changed in the attributes of an element of ui.html. */
interface AttrClaims {
  /** Attributes they set (null: removed), other than class and style. */
  attrs: Map<string, string | null>;
  /** Classes they added (true) or removed (false). */
  classes: Map<string, boolean>;
  /** Style declarations they set ("value" or "value!important"; null: removed). */
  styles: Map<string, string | null>;
}

/** What autoloads changed in the HUD, put back on every restore. */
interface Claims {
  /** Nodes they added to an element of ui.html, with the node they went before. */
  placed: Map<Node, Map<Node, Node | null>>;
  /** Nodes of ui.html they took out of their element. */
  taken: Set<Node>;
  /** Text they changed in place. */
  text: Map<CharacterData, string>;
  /** Attributes, classes and style declarations. */
  attrs: Map<Element, AttrClaims>;
  /** Values of form controls. */
  values: Map<Control, ControlState>;
}

/** HUD changes, with the text, attribute values and form values they left. */
interface Batch {
  records: MutationRecord[];
  text: Map<CharacterData, string>;
  attrs: Map<Element, Map<string, string | null>>;
  values: Map<Control, ControlState>;
}

/** The HUD changes a new scene's constructors made (see Ui.hold). */
export type Held = Batch[];

/**
 * The HUD: `ui.html` in the game folder, an HTML overlay on the canvas at the game's view size. Scripts set text with
 * `this.tree.ui.set('#coins', 3)`. An element with `data-action="thrust"` holds that action while a mouse button or
 * a finger is down on it (a click with no hold presses it for one tick), so on-screen move and thrust buttons work.
 *
 * A scene change or reload puts the HUD back as ui.html has it (restore), in place: the elements stay the same
 * objects, so a reference a script holds to one stays good. What autoloads added or changed stays, and so do elements
 * with `data-keep` (with what is inside them). What the new scene's constructors wrote stays too.
 */
export class Ui {
  private last = new Map<Element, string>();
  /** Every element of ui.html as loaded. */
  private pristine = new Map<Element, Pristine>();
  /** The data of every text node of ui.html as loaded, and the element it was in. */
  private pristineText = new Map<CharacterData, { data: string; home: Element }>();
  /** The form controls of ui.html, with their values as loaded. */
  private controls = new Map<Control, ControlState>();
  /** Their values at the last look: a change since is the code's that ran since. */
  private seen = new Map<Control, ControlState>();
  /**
   * Watches the HUD for what autoloads change. The records are taken around their code (scopeHooks); those it is
   * given are the code's that runs with no scope on the stack (the code after an await).
   */
  private observer = new MutationObserver((records) => this.take(!!currentOwner()?._autoload, records));
  /** What autoloads changed. */
  private claims: Claims = noClaims();
  /** While a new scene is made: the changes of code that is no autoload's, which its constructors made. */
  private holding: Held | null = null;

  constructor(readonly root: HTMLElement) {
    this.observer.observe(root, { childList: true, characterData: true, attributes: true, attributeOldValue: true, subtree: true });
    // the changes made since the last look are the code's that ran until now: the code around an owner's before it
    // runs, the owner's own after it
    scopeHooks.enter = (_owner, outer) => this.take(!!outer?._autoload);
    scopeHooks.leave = (owner) => this.take(!!owner?._autoload);
  }

  /** Loads ui.html (every start) and keeps it as the HUD that restore puts back. */
  load(html: string | null) {
    this.root.innerHTML = html ?? "";
    this.last.clear();
    this.observer.takeRecords();
    this.pristine.clear();
    this.pristineText.clear();
    this.controls.clear();
    this.seen.clear();
    this.claims = noClaims();
    this.holding = null;
    for (const el of [this.root, ...this.root.querySelectorAll("*")]) {
      this.pristine.set(el, { attrs: [...el.attributes].map((a) => [a.name, a.value]), children: [...el.childNodes], home: el === this.root ? null : el.parentElement });
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        this.controls.set(el, state(el));
        this.seen.set(el, state(el));
      }
      for (const c of el.childNodes) if (c instanceof CharacterData) this.pristineText.set(c, { data: c.data, home: el });
    }
  }

  /** The HUD changes made since the last look are an autoload's: its constructor made them. */
  keep() {
    this.take(true);
  }

  /**
   * A new scene is made from here to held(): the changes its constructors make are kept apart, so the restore of the
   * scene change (which comes after them) keeps them.
   */
  hold() {
    this.take(!!currentOwner()?._autoload);
    this.holding = [];
  }

  /** The changes made since hold() that are no autoload's. */
  held(): Held {
    this.take(false);
    const out = this.holding ?? [];
    this.holding = null;
    return out;
  }

  /**
   * Puts the HUD back as ui.html has it (a scene change does this): attributes, children, text and form values. Then
   * what autoloads added or changed goes back on top, and so does what the new scene's constructors wrote (`held`, this
   * time only). Elements with `data-keep` are left as they are.
   */
  restore(held: Held = []) {
    // changes made so far are the running code's; the restore's own changes are nobody's
    this.take(!!currentOwner()?._autoload);
    let claims = this.claims;
    if (held.length) {
      claims = copy(claims);
      for (const b of held) this.claim(b, claims);
    }
    for (const [el, p] of this.pristine) {
      if (this.kept(el)) continue;
      const want: Node[] = p.children.filter((n) => !claims.taken.has(n));
      // what autoloads added, before the node it went before when that is there
      for (const [n, before] of claims.placed.get(el) ?? []) {
        if (want.includes(n)) continue;
        const i = before ? want.indexOf(before) : -1;
        if (i >= 0) want.splice(i, 0, n);
        else want.push(n);
      }
      // elements with data-keep that were added later stay after the node they follow now
      let at = 0;
      for (const c of el.childNodes) {
        const i = want.indexOf(c);
        if (i >= 0) at = i + 1;
        else if (c instanceof Element && c.hasAttribute("data-keep") && !this.pristine.has(c)) want.splice(at++, 0, c);
      }
      if (!same(el.childNodes, want)) el.replaceChildren(...want);
    }
    for (const [el, p] of this.pristine) {
      if (this.kept(el)) continue;
      const attrs = new Map(p.attrs);
      const c = claims.attrs.get(el);
      if (c) {
        for (const [k, v] of c.attrs) {
          if (v === null) attrs.delete(k);
          else attrs.set(k, v);
        }
        if (c.classes.size) setOrDelete(attrs, "class", withClasses(attrs.get("class"), c.classes));
        if (c.styles.size) setOrDelete(attrs, "style", withStyles(attrs.get("style"), c.styles));
      }
      for (const a of [...el.attributes]) if (!attrs.has(a.name)) el.removeAttribute(a.name);
      for (const [k, v] of attrs) if (el.getAttribute(k) !== v) el.setAttribute(k, v);
    }
    for (const [el, p] of this.controls) {
      if (this.kept(el)) continue;
      const want = claims.values.get(el) ?? p;
      if (el.value !== want.value) el.value = want.value;
      if (want.checked !== undefined && (el as HTMLInputElement).checked !== want.checked) (el as HTMLInputElement).checked = want.checked;
    }
    for (const [node, t] of this.pristineText) {
      if (this.kept(t.home)) continue;
      const data = claims.text.get(node) ?? t.data;
      if (node.data !== data) node.data = data;
    }
    this.last.clear();
    this.look();
  }

  /** An element of ui.html with data-keep, or inside one, is left as it is. */
  private kept(el: Element): boolean {
    for (let e: Element | null = el; e; e = this.pristine.get(e)?.home ?? null) if (e.hasAttribute("data-keep")) return true;
    return false;
  }

  /**
   * Takes the HUD changes made since the last look (or `records`, which the observer was given): an autoload's code
   * made them (`auto`), and they are kept as its claims, or other code did, and they are dropped (while a scene is
   * made, held).
   */
  private take(auto: boolean, records?: MutationRecord[]) {
    const b = this.look(records);
    if (auto) this.claim(b, this.claims);
    else if (this.holding && (b.records.length || b.values.size)) this.holding.push(b);
  }

  /** The changes since the last look, with the text, attribute values and form values they left. */
  private look(records = this.observer.takeRecords()): Batch {
    const b: Batch = { records, text: new Map(), attrs: new Map(), values: new Map() };
    for (const r of records) {
      if (r.type === "characterData") b.text.set(r.target as CharacterData, (r.target as CharacterData).data);
      else if (r.type === "attributes") {
        const el = r.target as Element;
        let m = b.attrs.get(el);
        if (!m) b.attrs.set(el, (m = new Map()));
        m.set(r.attributeName!, el.getAttribute(r.attributeName!));
      }
    }
    for (const [el, was] of this.seen) {
      const now = state(el);
      if (now.value === was.value && now.checked === was.checked) continue;
      b.values.set(el, now);
      this.seen.set(el, now);
    }
    return b;
  }

  /** Adds the changes of a batch to claims. */
  private claim(b: Batch, c: Claims) {
    /** The value each attribute had before its first change in these records. */
    const before = new Map<Element, Map<string, string | null>>();
    for (const r of b.records) {
      if (r.type === "childList") {
        const parent = r.target as Element;
        if (!this.pristine.has(parent)) continue;
        if (!r.previousSibling && !r.nextSibling && (r.removedNodes.length || [...r.addedNodes].every((n) => n instanceof CharacterData))) {
          // it set the element's content (textContent, innerHTML, replaceChildren), or wrote text into an empty one:
          // what the element had before, the nodes of ui.html that the scene's code took out included, stays out
          for (const n of this.pristine.get(parent)!.children) c.taken.add(n);
          c.placed.delete(parent);
        } else {
          for (const n of r.removedNodes) {
            if (c.placed.get(parent)?.delete(n)) continue;
            if (this.homeOf(n) === parent) c.taken.add(n);
          }
        }
        for (const n of r.addedNodes) {
          if (this.homeOf(n) === parent) {
            c.taken.delete(n);
            continue;
          }
          let m = c.placed.get(parent);
          if (!m) c.placed.set(parent, (m = new Map()));
          m.set(n, r.nextSibling);
        }
      } else if (r.type === "characterData") {
        const t = r.target as CharacterData;
        if (this.pristineText.has(t)) c.text.set(t, b.text.get(t)!);
      } else if (r.type === "attributes") {
        const el = r.target as Element;
        if (!this.pristine.has(el)) continue;
        let m = before.get(el);
        if (!m) before.set(el, (m = new Map()));
        if (!m.has(r.attributeName!)) m.set(r.attributeName!, r.oldValue);
      }
    }
    // what the autoload changed in each attribute: for class the classes, for style the declarations
    for (const [el, m] of before) {
      let a = c.attrs.get(el);
      if (!a) c.attrs.set(el, (a = { attrs: new Map(), classes: new Map(), styles: new Map() }));
      for (const [name, old] of m) {
        const now = b.attrs.get(el)!.get(name)!;
        if (name === "class") {
          const was = classes(old);
          const is = classes(now);
          for (const k of is) if (!was.has(k)) a.classes.set(k, true);
          for (const k of was) if (!is.has(k)) a.classes.set(k, false);
        } else if (name === "style") {
          const was = styles(old);
          const is = styles(now);
          for (const [k, v] of is) if (was.get(k) !== v) a.styles.set(k, v);
          for (const k of was.keys()) if (!is.has(k)) a.styles.set(k, null);
        } else a.attrs.set(name, now);
      }
    }
    for (const [el, v] of b.values) c.values.set(el, v);
  }

  /** The element of ui.html a node of it was in. */
  private homeOf(n: Node): Element | null {
    if (n instanceof CharacterData) return this.pristineText.get(n)?.home ?? null;
    return n instanceof Element ? (this.pristine.get(n)?.home ?? null) : null;
  }

  /** The first element that matches a CSS selector. */
  $<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = this.root.querySelector(selector);
    if (!el) {
      const ids = [...this.root.querySelectorAll("[id]")].map((e) => `#${e.id}`).join(", ") || "none";
      throw new Error(`ui: no element "${selector}" in ui.html (elements with ids: ${ids})`);
    }
    return el as T;
  }

  /** Sets an element's text (only touching the page when it changes). */
  set(selector: string, value: unknown) {
    const el = this.$(selector);
    const text = typeof value === "number" ? String(Math.round(value * 1000) / 1000) : String(value);
    if (this.last.get(el) === text) return;
    this.last.set(el, text);
    el.textContent = text;
  }

  /** Shows or hides an element. */
  show(selector: string, visible = true) {
    const el = this.$(selector);
    el.style.display = visible ? "" : "none";
    // hidden by the stylesheet rather than inline: show it as a block
    if (visible && getComputedStyle(el).display === "none") el.style.display = "block";
  }

  /**
   * Sets an inline style property, e.g. `ui.style('#bar', 'width', '40%')`. The name is a CSS name ('background-color')
   * or the same in JS camelCase ('backgroundColor'); custom properties ('--glow') are set as they are.
   */
  style(selector: string, prop: string, value: string) {
    this.$(selector).style.setProperty(cssName(prop), value);
  }

  /**
   * The text of every element with an id that is shown, for run summaries: the text it shows, its shown child
   * elements' too (`<div id="score">Score <b>3</b></div>` gives "Score 3"; a hidden panel inside gives nothing), with
   * runs of white space as one space.
   */
  texts(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const el of this.root.querySelectorAll<HTMLElement>("[id]")) {
      if (!el.checkVisibility()) continue;
      const t = shownText(el);
      if (t) out[`#${el.id}`] = t.length > 80 ? t.slice(0, 80) + "…" : t;
    }
    return out;
  }
}

/** The text an element shows: the text nodes in it whose element is shown, with runs of white space as one space. */
function shownText(el: HTMLElement): string {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let t = "";
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.parentElement?.checkVisibility()) t += n.nodeValue;
  return t.replace(/\s+/g, " ").trim();
}

/** A style property's CSS name: camelCase as kebab-case (backgroundColor → background-color); `--x` and kebab names as they are. */
function cssName(prop: string): string {
  if (prop.startsWith("--")) return prop;
  return prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

function noClaims(): Claims {
  return { placed: new Map(), taken: new Set(), text: new Map(), attrs: new Map(), values: new Map() };
}

function copy(c: Claims): Claims {
  return {
    placed: new Map([...c.placed].map(([el, m]) => [el, new Map(m)])),
    taken: new Set(c.taken),
    text: new Map(c.text),
    attrs: new Map([...c.attrs].map(([el, a]) => [el, { attrs: new Map(a.attrs), classes: new Map(a.classes), styles: new Map(a.styles) }])),
    values: new Map(c.values),
  };
}

function state(el: Control): ControlState {
  return el instanceof HTMLInputElement ? { value: el.value, checked: el.checked } : { value: el.value };
}

/** The node list holds exactly these nodes, in this order. */
function same(list: NodeListOf<ChildNode>, want: Node[]): boolean {
  if (list.length !== want.length) return false;
  for (let i = 0; i < want.length; i++) if (list[i] !== want[i]) return false;
  return true;
}

/** The classes in a class attribute. */
function classes(value: string | null): Set<string> {
  return new Set((value ?? "").split(/\s+/).filter(Boolean));
}

/** Parses style attributes. */
let scratch: CSSStyleDeclaration | null = null;
function parser(text: string | null | undefined): CSSStyleDeclaration {
  scratch ??= document.createElement("div").style;
  scratch.cssText = text ?? "";
  return scratch;
}

/** The declarations in a style attribute, by property: "value", or "value!important". */
function styles(value: string | null): Map<string, string> {
  const s = parser(value);
  const out = new Map<string, string>();
  for (let i = 0; i < s.length; i++) out.set(s[i], s.getPropertyValue(s[i]) + (s.getPropertyPriority(s[i]) ? "!important" : ""));
  return out;
}

/** A class attribute with these classes added and removed (null: no attribute). */
function withClasses(base: string | undefined, claims: Map<string, boolean>): string | null {
  const list = [...classes(base ?? null)].filter((k) => claims.get(k) !== false);
  for (const [k, on] of claims) if (on && !list.includes(k)) list.push(k);
  return list.length || base !== undefined ? list.join(" ") : null;
}

/** A style attribute with these declarations set and removed (null: no attribute). */
function withStyles(base: string | undefined, claims: Map<string, string | null>): string | null {
  const s = parser(base);
  for (const [k, v] of claims) {
    if (v === null) s.removeProperty(k);
    else if (v.endsWith("!important")) s.setProperty(k, v.slice(0, -"!important".length), "important");
    else s.setProperty(k, v);
  }
  return s.cssText || base !== undefined ? s.cssText : null;
}

function setOrDelete(attrs: Map<string, string>, name: string, value: string | null) {
  if (value === null) attrs.delete(name);
  else attrs.set(name, value);
}
