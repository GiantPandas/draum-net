import type { Node3D } from "../node.js";
import type { SceneTree } from "../tree.js";
import { ctx, currentOwner, inGame } from "./context.js";

/**
 * Elements game code adds to the page's body (`document.body.appendChild(div)`, a message or a menu built by hand)
 * belong to the scene: a scene change or a reload removes them, unless an autoload added them. Elements added from
 * module scope or before the first start are not tracked and stay for the page's life. The HUD (ui.html) has its own
 * reset: see Ui.restore.
 */

export interface ElementRecord {
  tree: SceneTree;
  /** The node whose code added it (null: none). */
  owner: Node3D | null;
  /** Its place in the order game elements were added (see elementMark). */
  n: number;
}

/** The body elements game code added that are still in the body. */
const tracked = new Map<Node, ElementRecord>();
/** How many body elements game code added on this page. */
let made = 0;

/** A mark: elements added from now on have this n or a larger one. */
export function elementMark(): number {
  return made;
}

let installed = false;

/** Gives document.body its own appendChild, append, prepend and insertBefore, once per page (the first SceneTree does it). */
export function installDom(): void {
  if (installed) return;
  installed = true;
  const body = document.body;
  body.appendChild = function <T extends Node>(this: HTMLElement, node: T): T {
    record([node]);
    return Node.prototype.appendChild.call(this, node) as T;
  };
  body.insertBefore = function <T extends Node>(this: HTMLElement, node: T, child: Node | null): T {
    record([node]);
    return Node.prototype.insertBefore.call(this, node, child) as T;
  };
  body.append = function (this: HTMLElement, ...nodes: (Node | string)[]) {
    const list = nodes.map(asNode);
    record(list);
    Element.prototype.append.apply(this, list);
  };
  body.prepend = function (this: HTMLElement, ...nodes: (Node | string)[]) {
    const list = nodes.map(asNode);
    record(list);
    Element.prototype.prepend.apply(this, list);
  };
  // an element that leaves the body (el.remove()) is forgotten, so a removed one can be collected
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.removedNodes) if (n.parentNode !== body) tracked.delete(n);
  }).observe(body, { childList: true });
}

/** A string becomes the text node the browser would make for it, so it can be tracked. */
function asNode(n: Node | string): Node {
  return typeof n === "string" ? document.createTextNode(n) : n;
}

function record(nodes: Node[]) {
  if (!inGame()) return;
  const tree = ctx.tree!;
  const owner = currentOwner();
  for (const n of nodes) {
    // a fragment's children are what lands in the body
    if (n instanceof DocumentFragment) for (const c of n.childNodes) tracked.set(c, { tree, owner, n: made++ });
    else tracked.set(n, { tree, owner, n: made++ });
  }
}

/** Gives the ownerless body elements added since `since` (a mark) to an autoload: its constructor added them. */
export function adoptElements(tree: SceneTree, since: number, owner: Node3D): void {
  for (const r of tracked.values()) if (r.tree === tree && r.owner === null && r.n >= since) r.owner = owner;
}

/** Removes the tree's body elements that `test` picks, and forgets them; returns how many were still in the body. */
export function dropElements(tree: SceneTree, test: (r: ElementRecord) => boolean): number {
  let n = 0;
  for (const [el, r] of [...tracked]) {
    if (r.tree !== tree || !test(r)) continue;
    tracked.delete(el);
    if (el.parentNode === document.body) {
      document.body.removeChild(el);
      n++;
    }
  }
  return n;
}
