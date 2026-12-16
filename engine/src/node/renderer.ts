import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright";

/**
 * How WebGL runs in the headless Chromium (DRAUM_GL): `auto` takes the GPU through Metal on macOS and SwiftShader
 * (CPU, works anywhere) elsewhere; `metal`, `vulkan`, `gl` or `swiftshader` force one ANGLE back end.
 */
export function glArgs(choice = process.env.DRAUM_GL ?? "auto"): string[] {
  const args = ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
  const backend = choice === "auto" ? (process.platform === "darwin" ? "metal" : "swiftshader") : choice;
  if (backend === "vulkan") args.push("--use-angle=vulkan", "--enable-features=Vulkan");
  else if (["metal", "gl", "swiftshader"].includes(backend)) args.push(`--use-angle=${backend}`);
  return args;
}

export interface Booted {
  ok: boolean;
  error?: { message: string; at?: string; problems?: { level: string; message: string; at?: string }[] };
}

/** A line the page logged: a console message, or an error nothing caught (`pageerror`). */
export interface PageLog {
  /** The console method ("error", "warning", "log", …), or "pageerror". */
  type: string;
  text: string;
  /** file:line:col in the game's files, when the page says. */
  at?: string;
}

/**
 * What one game page logged, which requests it made outside the game folder (aborted), by URL with counts, and the
 * files it asked this server for that the server does not have, as game paths with counts.
 */
export interface PageSession {
  logs: PageLog[];
  blocked: Map<string, number>;
  missing: Map<string, number>;
  /** Gives the page a function to call (page.exposeFunction) for this session. */
  expose(name: string, fn: (...args: never[]) => unknown): Promise<void>;
}

/**
 * A page in a context of its own (its own storage). Each session boots it again: the navigation gives a fresh document
 * (module state, timers, frames, listeners), and the page's renderer process keeps the code it compiled.
 */
interface Slot {
  context: BrowserContext;
  page: Page;
  cdp: CDPSession;
  /** The record of the page's document now: what it logged and requested. */
  now: Pick<PageSession, "logs" | "blocked" | "missing">;
  /** The functions exposed on the page, and the ones the session that has it gave. */
  bound: Set<string>;
  handlers: Map<string, (...args: never[]) => unknown>;
}

interface Booting {
  slot: Slot;
  booted: Booted;
  session: PageSession;
}

/** A page on its way up: its slot comes first, so a page that hangs while it boots can be closed. */
interface Boot {
  slot: Promise<Slot>;
  ready: Promise<Booting>;
}

const MAX_LOGS = 500;

/** Pages kept for the next sessions: the one a session used and the spare. */
const MAX_IDLE = 2;

/** The proxy every request outside the server goes to: its name does not resolve, so the request fails at once. */
const BLOCKED = "http://blocked.invalid";

/**
 * The renderer's own console noise, and the browser's line for each failed request (a blocked request and a missing
 * file have lines of their own in the report).
 */
const NOISE = /THREE\.WebGLRenderer|GPU stall|GroupMarkerNotSet|Automatic fallback to software WebGL|\[\.WebGL-|^Failed to load resource: /;

/** A game file's place from a URL or stack under /g/<gen>/, as file:line:col. */
function gameAt(text: string): string | undefined {
  const m = text.match(/\/g\/\d+\/([^\s)?#]+?):(\d+):(\d+)/);
  return m ? `${decodeURIComponent(m[1])}:${m[2]}:${m[3]}` : undefined;
}

/** A URL of this server as the game names it: a game file's path (no /g/<gen>/), else the URL's path. */
function served(url: URL): string {
  const p = decodeURIComponent(url.pathname);
  return p.match(/^\/g\/\d+\/(.*)$/)?.[1] ?? p;
}

/**
 * A headless Chromium where games run for the CLI. Each session boots a game page afresh (a clean world: its own
 * physics, random numbers, module state and empty storage, in UTC and en-US, the window at the game's view size). One
 * session at a time; a session that runs too long (a script in an endless loop) is closed. A session of a job that asks
 * for a spare boots the next page while it runs, and the job's next session takes it.
 */
export class Renderer {
  private browser: Browser | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Pages no session has, to boot again. */
  private idle: Slot[] = [];
  /** Pages on their way back to the idle ones after a session (a blank document, the tab reset). */
  private returning = new Set<Promise<void>>();
  /** A page booted ahead for the next session of the job that asked for it. */
  private spare: (Boot & { job: object }) | null = null;
  /** The view of the game the last page booted: new pages open at that size, and a page that boots at another size boots again. */
  private view: [number, number] = [1280, 720];

  constructor(
    private baseUrl: string,
    private token: string,
    private timeoutMs = Number(process.env.DRAUM_TIMEOUT_MS ?? 120_000),
  ) {}

  /**
   * The browser, started once. The game reaches this server only: every other request (other hosts, other ports of
   * this one, addresses; from pages, workers and sockets) goes to a proxy whose name does not resolve, as no other host
   * name does. No request waits on this process, so the browser's cache keeps the libraries. When the browser goes away
   * (it crashed), its pages go with it and the next session starts it again.
   */
  private async launch(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser;
    const url = new URL(this.baseUrl);
    const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
    const browser = await chromium.launch({
      headless: true,
      args: [...glArgs(), `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${host}`, `--proxy-server=${BLOCKED}`, `--proxy-bypass-list=<-loopback>;${url.hostname}:${url.port || 80}`],
    });
    browser.on("disconnected", () => {
      if (this.browser !== browser) return;
      this.idle = [];
      this.spare = null;
    });
    this.browser = browser;
    return browser;
  }

  /** Boots the game in a page no session has, or in a new one. */
  private boot(): Boot {
    const slot = this.take();
    const ready = slot.then(async (sl) => {
      try {
        return await this.load(sl);
      } catch (e) {
        await sl.context.close().catch(() => undefined);
        throw e;
      }
    });
    return { slot, ready };
  }

  /** A page no session has: an idle one, else the next one back from its session, else a new one. */
  private async take(): Promise<Slot> {
    for (;;) {
      const slot = this.idle.pop();
      if (slot) return slot;
      if (!this.returning.size) return this.open();
      await Promise.race(this.returning);
    }
  }

  /** A new context with its page, which reaches this server only and starts each document with empty storage. */
  private async open(): Promise<Slot> {
    const browser = await this.launch();
    const [width, height] = this.view;
    const context = await browser.newContext({ viewport: { width, height }, timezoneId: "UTC", locale: "en-US", extraHTTPHeaders: { "x-draum-token": this.token } });
    try {
      const origin = new URL(this.baseUrl).origin;
      // each page starts with empty storage; a test's storage option fills it before its first start (frames in the
      // page share its storage: only the page itself clears it)
      await context.addInitScript(() => {
        if (window !== window.top) return;
        try {
          localStorage.clear();
          sessionStorage.clear();
        } catch {
          // storage is off in this page
        }
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const slot: Slot = { context, page, cdp, now: { logs: [], blocked: new Map(), missing: new Map() }, bound: new Set(), handlers: new Map() };
      // a request outside the server that fails was blocked (see launch)
      page.on("requestfailed", (req) => {
        const url = req.url();
        if (url.startsWith(origin + "/") || url.startsWith("data:") || url.startsWith("blob:")) return;
        slot.now.blocked.set(url, (slot.now.blocked.get(url) ?? 0) + 1);
      });
      page.on("console", (msg) => {
        const text = msg.text();
        const logs = slot.now.logs;
        if (logs.length >= MAX_LOGS || NOISE.test(text)) return;
        const { url, lineNumber, columnNumber } = msg.location();
        logs.push({ type: msg.type(), text, at: url ? gameAt(`${url}:${lineNumber + 1}:${columnNumber + 1}`) : undefined });
      });
      page.on("pageerror", (err) => {
        const logs = slot.now.logs;
        if (logs.length < MAX_LOGS) logs.push({ type: "pageerror", text: `${err.name && err.name !== "Error" ? err.name + ": " : ""}${err.message}`, at: gameAt(err.stack ?? "") });
      });
      page.on("response", (res) => {
        if (res.status() < 400) return;
        const url = new URL(res.url());
        if (url.origin !== origin || url.pathname.startsWith("/api/")) return;
        const key = `${served(url)}${res.status() === 404 ? "" : ` (${res.status()})`}`;
        slot.now.missing.set(key, (slot.now.missing.get(key) ?? 0) + 1);
      });
      return slot;
    } catch (e) {
      await context.close().catch(() => undefined);
      throw e;
    }
  }

  /** Loads the game page in the slot's page at the game's view size and waits for the game to load. */
  private async load(slot: Slot): Promise<Booting> {
    const page = slot.page;
    for (;;) {
      slot.now = { logs: [], blocked: new Map(), missing: new Map() };
      slot.handlers.clear();
      const [width, height] = this.view;
      const size = page.viewportSize();
      if (size?.width !== width || size?.height !== height) await page.setViewportSize({ width, height });
      // what the game kept in the browser the last time (the init script clears localStorage and sessionStorage)
      await slot.cdp.send("Storage.clearDataForOrigin", { origin: new URL(this.baseUrl).origin, storageTypes: "cookies,file_systems,indexeddb,websql,service_workers,cache_storage" });
      await page.goto(`${this.baseUrl}/play.html?mode=headless`);
      // the page's modules ran before its load event: draumReady is there, unless they did not load
      const ready = () => page.evaluate(async () => (window.draumReady ? { booted: (await window.draumReady) as Booted, view: window.draum?.info().header.view as [number, number] | undefined } : null));
      let got = await ready();
      if (!got) {
        await page.waitForFunction(() => !!window.draumReady, undefined, { timeout: 30_000 });
        got = (await ready())!;
      }
      const { booted, view } = got;
      // the page opened at another size than the game's: module code may have read it, so it boots again at the game's
      if (booted.ok && view && (view[0] !== width || view[1] !== height)) {
        this.view = view;
        continue;
      }
      const now = slot.now;
      const expose = async (name: string, fn: (...args: never[]) => unknown) => {
        if (!slot.bound.has(name)) {
          slot.bound.add(name);
          await page.exposeFunction(name, (...args: never[]) => slot.handlers.get(name)?.(...args));
        }
        slot.handlers.set(name, fn);
      };
      return { slot, booted, session: { ...now, expose } };
    }
  }

  /**
   * Sends a page back to the idle ones after its session, while the next session starts: on a blank document (the
   * game's ends: its timers, frames and CSS animations stop), with no window.name and no history, as a new tab has. The
   * session's record of the page stays open until the page has left the game's document, so a request the game's last
   * tick started is in it once returned() resolves. A page that failed or ran too long is closed.
   */
  private release(slot: Slot, ok: boolean) {
    const back = (async () => {
      if (ok) {
        try {
          await slot.page.goto("about:blank");
          slot.now = { logs: [], blocked: new Map(), missing: new Map() };
          slot.handlers.clear();
          await slot.page.evaluate(() => (window.name = ""));
          await slot.cdp.send("Page.resetNavigationHistory");
          if (this.idle.length < MAX_IDLE) {
            this.idle.push(slot);
            return;
          }
        } catch {
          // closed below
        }
      }
      await slot.context.close().catch(() => undefined);
    })();
    this.returning.add(back);
    void back.finally(() => this.returning.delete(back));
  }

  /** Waits for the pages on their way back after their sessions: their sessions' records are complete then. */
  async returned() {
    await Promise.all(this.returning);
  }

  /**
   * Boots a game page, waits for the game to load, runs fn. It takes the page booted ahead for the job when there is
   * one; with `spare`, it boots the job's next page while fn runs. The page goes back while the next session starts.
   */
  session<T>(fn: (page: Page, booted: Booted, s: PageSession) => Promise<T>, opts: { job?: object; spare?: boolean } = {}): Promise<T> {
    const run = async (): Promise<T> => {
      let boot: Boot | undefined;
      let ok = false;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`the game did not finish within ${Math.round(this.timeoutMs / 1000)} s (a script in an endless loop?); DRAUM_TIMEOUT_MS raises the limit`)), this.timeoutMs);
      });
      try {
        const value = await Promise.race([
          (async () => {
            const ahead = this.spare && this.spare.job === opts.job ? this.spare : null;
            if (ahead) this.spare = null;
            boot = ahead ?? this.boot();
            const b = await boot.ready;
            if (opts.spare && opts.job) this.bootAhead(opts.job);
            return fn(b.slot.page, b.booted, b.session);
          })(),
          timeout,
        ]);
        ok = true;
        return value;
      } finally {
        clearTimeout(timer);
        const slot = await boot?.slot.catch(() => undefined);
        if (slot) this.release(slot, ok);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Boots the job's next page, for its next session to take, unless a page is booted ahead already. */
  bootAhead(job: object) {
    if (this.spare) return;
    const next = this.boot();
    // a spare that fails to boot fails the session that takes it
    next.ready.catch(() => undefined);
    this.spare = { ...next, job };
  }

  /** The end of a job: the page it booted ahead goes back to the idle ones (the next session boots it again). */
  dropSpare(job: object) {
    const spare = this.spare;
    if (spare?.job !== job) return;
    this.spare = null;
    spare.ready.then(
      (b) => this.release(b.slot, true),
      () => undefined,
    );
  }

  async close() {
    this.spare = null;
    this.idle = [];
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
  }
}
