import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer, type Running } from "../src/node/server.js";

const ASSET = `import * as THREE from 'three';
export const asset = { format: 1, type: 'prop', name: 'Box' };
export const params = { size: 1 };
export default function build({ size }) { return new THREE.BoxGeometry(size, size, size); }
`;

/** The status of a GET, its body read so the connection is free to close. */
async function status(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  await r.arrayBuffer();
  return r.status;
}

function folder() {
  const root = mkdtempSync(path.join(os.tmpdir(), "skap-server-"));
  writeFileSync(path.join(root, "box.asset.js"), ASSET);
  return root;
}

describe("on loopback", () => {
  let s: Running;
  beforeAll(async () => {
    s = await startServer({ root: folder() });
  });
  afterAll(() => s.close());

  it("lists assets and serves one with the files it is made of", async () => {
    expect(await (await fetch(`${s.url}/api/models`)).json()).toMatchObject({ models: ["box.asset.js"] });
    const info = await (await fetch(`${s.url}/api/model?entry=box.asset.js`)).json();
    expect(info).toMatchObject({ params: {}, notes: [], files: ["box.asset.js"] });
    expect(await (await fetch(`${s.url}/m/1/box.asset.js`)).text()).toBe(ASSET);
  });

  it("serves the kit and the libraries of the import map, nothing else", async () => {
    expect(await status(`${s.url}/lib/skap/kit.js`)).toBe(200);
    expect(await status(`${s.url}/lib/three/build/three.module.js`)).toBe(200);
    expect(await status(`${s.url}/lib/three/package.json`)).toBe(404);
    expect(await status(`${s.url}/m/1/..%2F..%2Fetc%2Fpasswd`)).toBe(404);
  });

  it("refuses other host names (DNS rebinding)", async () => {
    // fetch() will not send another Host header, so a plain request does.
    const statusFor = (host: string) =>
      new Promise<number>((resolve, reject) => {
        http.get({ host: "127.0.0.1", port: s.port, path: "/api/models", headers: { host } }, (res) => (res.resume(), resolve(res.statusCode!))).on("error", reject);
      });
    expect(await statusFor(`evil.example:${s.port}`)).toBe(403);
    expect(await statusFor(`localhost:${s.port}`)).toBe(200);
  });

  it("only writes with the viewer's header", async () => {
    const put = (headers: Record<string, string>) =>
      status(`${s.url}/api/params?entry=box.asset.js`, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ values: { size: 2 } }) });
    expect(await put({})).toBe(403);
    expect(await put({ "x-skap": "1" })).toBe(200);
    expect(JSON.parse(readFileSync(path.join(s.root, "box.params.json"), "utf8"))).toEqual({ size: 2 });
  });

  it("runs jobs only for the CLI's token", async () => {
    const job = (headers: Record<string, string>) =>
      status(`${s.url}/api/job`, { method: "POST", headers: { "content-type": "application/json", "x-skap": "1", ...headers }, body: JSON.stringify({ kind: "check", entry: "box.asset.js", cwd: s.root }) });
    expect(await job({})).toBe(401);
  });
});

describe("off loopback", () => {
  it("will not start without a password", async () => {
    await expect(startServer({ root: folder(), host: "0.0.0.0", port: 0 })).rejects.toThrow(/SKAP_PASSWORD/);
  });

  it("asks for the password, by sign-in or bearer token", async () => {
    const s = await startServer({ root: folder(), host: "0.0.0.0", port: 0, password: "codacuslab-test" });
    try {
      const base = `http://127.0.0.1:${s.port}`;
      expect(await status(`${base}/api/models`)).toBe(401);
      const page = await fetch(`${base}/`, { redirect: "manual" });
      expect(page.headers.get("location")).toBe("/login");
      expect(await status(`${base}/api/models`, { headers: { authorization: "Bearer wrong" } })).toBe(401);
      expect(await status(`${base}/api/models`, { headers: { authorization: "Bearer codacuslab-test" } })).toBe(200);

      const bad = await fetch(`${base}/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=nope", redirect: "manual" });
      expect(bad.status).toBe(401);
      const good = await fetch(`${base}/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "password=codacuslab-test", redirect: "manual" });
      const cookie = good.headers.get("set-cookie")!.split(";")[0];
      expect(cookie).toMatch(/^sk_session=/);
      expect(await status(`${base}/api/models`, { headers: { cookie } })).toBe(200);
    } finally {
      await s.close();
    }
  });
});
