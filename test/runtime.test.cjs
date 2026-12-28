const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, realpath, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { patchOpener } = require("../patches/patch-runtime.js");

const fixture = `
  import { dirname } from "node:path";
  export async function openNativePathWithIntent(path, signal, intent, { platform, run }) {
    const wsl = platform === "linux" && isWsl(internals);
    throw new Error("upstream");
  }
  export function canOpenNativePath({ platform }) {
    if (platform === "darwin" || platform === "win32") return true;
    return false;
  }
  export function nativeFileManager({ platform }) {
    return platform === "linux" ? "directory" : null;
  }
  export async function revealNativePath(path, signal, { platform, run }) {
    const manager = nativeFileManager({ platform });
    return manager;
  }
`;

test("Android opener is idempotent and keeps the existing platforms", async () => {
  const out = patchOpener(fixture);
  assert.equal(patchOpener(out), out);
  assert.equal(patchOpener("export const x = 0;"), "export const x = 0;");
  const api = await import("data:text/javascript," + encodeURIComponent(out));
  assert.equal(api.canOpenNativePath({ platform: "android" }), true);
  assert.equal(api.canOpenNativePath({ platform: "darwin" }), true);
  assert.equal(api.canOpenNativePath({ platform: "unknown" }), false);
  assert.equal(api.nativeFileManager({ platform: "android" }), "directory");
  assert.equal(api.nativeFileManager({ platform: "linux" }), "directory");
});

test("files stay one argument and private folders never start an external app", async t => {
  const api = await import("data:text/javascript," + encodeURIComponent(patchOpener(fixture)));
  const root = await realpath(await mkdtemp(join(tmpdir(), "dsh-open-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "a $(example) & 中文.txt");
  await writeFile(file, "a");
  const calls = [];
  const signal = new AbortController().signal;
  const options = { platform: "android", run: (...args) => calls.push(args) };
  await api.openNativePathWithIntent(file, signal, "default", options);
  assert.deepEqual(calls, [["termux-open", ["--view", "--", file], signal, "hidden"]]);
  await assert.rejects(api.revealNativePath(file, signal, options), /共享存储/);
  await assert.rejects(api.openNativePathWithIntent(file, AbortSignal.abort(), "default", options), { name: "AbortError" });
  assert.equal(calls.length, 1);
});
