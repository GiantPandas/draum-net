import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

/**
 * How WebGL runs in the headless Chromium (SKAP_GL): `auto` takes the GPU through Metal on macOS and SwiftShader
 * (CPU, works anywhere) elsewhere; `metal`, `vulkan`, `gl` or `swiftshader` force one ANGLE back end.
 */
export function glArgs(choice = process.env.SKAP_GL ?? "auto"): string[] {
  const args = ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"];
  const backend = choice === "auto" ? (process.platform === "darwin" ? "metal" : "swiftshader") : choice;
  if (backend === "vulkan") args.push("--use-angle=vulkan", "--enable-features=Vulkan");
  else if (["metal", "gl", "swiftshader"].includes(backend)) args.push(`--use-angle=${backend}`);
  return args;
}

/**
 * A headless Chromium with the render page open, where models are built, rendered and exported. One call at a time
 * (calls queue); a call that runs too long (a model in an endless loop) closes the page, and the next call opens a
 * fresh one.
 */
export class Renderer {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private logs: string[] = [];

  constructor(
    private baseUrl: string,
    private token: string,
    private timeoutMs = Number(process.env.SKAP_TIMEOUT_MS ?? 60_000),
  ) {}

  private async open(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({ headless: true, args: glArgs() });
    }
    const origin = new URL(this.baseUrl).origin;
    this.context = await this.browser.newContext({ viewport: { width: 1024, height: 1024 }, extraHTTPHeaders: { "x-skap-token": this.token } });
    // The model runs here: it reaches this server's files and libraries, and nothing else.
    await this.context.route("**/*", (route) => {
      const url = route.request().url();
      return url.startsWith(origin + "/") || url.startsWith("data:") || url.startsWith("blob:") ? route.continue() : route.abort();
    });
    const page = await this.context.newPage();
    page.on("console", (msg) => {
      if (this.logs.length < 200) this.logs.push(`${msg.type() === "log" ? "" : msg.type() + ": "}${msg.text()}`);
    });
    page.on("pageerror", (err) => {
      if (this.logs.length < 200) this.logs.push(`error: ${err.message}`);
    });
    await page.goto(`${this.baseUrl}/render.html`);
    await page.waitForFunction(() => window.skapReady === true, undefined, { timeout: 30_000 });
    this.page = page;
    return page;
  }

  /** Calls `window.skap[fn](...args)` in the render page. */
  call<T>(fn: string, ...args: unknown[]): Promise<T> {
    const run = async (): Promise<T> => {
      const page = await this.open();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`the model did not finish within ${Math.round(this.timeoutMs / 1000)} s (an endless loop?)`)), this.timeoutMs);
      });
      try {
        return await Promise.race([
          page.evaluate(({ fn, args }) => (window.skap as unknown as Record<string, (...a: unknown[]) => unknown>)[fn](...args), { fn, args }) as Promise<T>,
          timeout,
        ]);
      } catch (e) {
        await this.resetPage();
        throw e;
      } finally {
        clearTimeout(timer);
      }
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** What the model printed (console.log…) since the last take. */
  takeLogs(): string[] {
    const out = this.logs;
    this.logs = [];
    return out;
  }

  private async resetPage() {
    const ctx = this.context;
    this.page = null;
    this.context = null;
    await ctx?.close().catch(() => undefined);
  }

  async close() {
    await this.resetPage();
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
  }
}
