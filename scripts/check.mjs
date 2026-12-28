// Check the exact dependency tree about to be activated, without a model or credentials.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const dir = resolve(process.argv[2]);
const require = createRequire(join(dir, "package.json"));
const load = spec => import(pathToFileURL(require.resolve(spec)).href);
const version = require("./package.json").version;
const cli = join(dir, "lib/bin.js");
const scratch = await mkdtemp(join(tmpdir(), "dsh-check-"));
const node = join(process.env.PREFIX, "bin/node");
const env = {
  ...process.env, HOME: scratch, DSH_HOME: scratch, DSH_PERMISSION_MODE: "danger-full-access",
  DSH_TELEMETRY_DISABLED: "1", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost",
};
delete env.DEEPSEEK_API_KEY;
delete env.DEEPSEEK_BASE_URL;

// --help does not run the plugin tree. A real boot catches incompatible
// transitive dependencies before setup replaces a working installation.
async function checkWeb() {
  const child = spawn(node, ["--expose-internals", cli, "web", "--no-open", "--host", "127.0.0.1", "--port", "0"],
    { cwd: scratch, env, stdio: ["ignore", "pipe", "pipe"] });
  const closed = new Promise(resolve => child.once("close", resolve));
  let timer;
  try {
    const url = await new Promise((resolve, reject) => {
      let output = "";
      timer = setTimeout(() => reject(new Error("Web startup timed out")), 90000);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Web exited during startup (" + code + ")")));
      // Never print raw output, which can include a login token.
      const scan = chunk => {
        output = (output + chunk).slice(-16384);
        const match = output.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\S*)\s/);
        if (match) resolve(match[1]);
      };
      child.stdout.on("data", scan);
      child.stderr.on("data", scan);
    });
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30000) });
    assert.ok([200, 302, 303, 307, 308].includes(response.status), "Web HTTP " + response.status);
    await response.body?.cancel();
    assert.equal(child.exitCode, null);
    console.log("[check] Web 本机启动和登录入口 HTTP " + response.status);
  } finally {
    clearTimeout(timer);
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    await closed;
    clearTimeout(force);
  }
}
try {
  // Under termux-exec process.execPath can point to the Android system linker.
  const run = (...args) => execFileSync(node, ["--expose-internals", cli, ...args],
    { cwd: scratch, env, timeout: 90000, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
  assert.match(await readFile(cli, "utf8"), /^#!.*\bnode\b/);
  assert.ok(run("--version").includes(version));
  console.log("[check] dsh " + version + ", Node " + process.version + ", " + process.platform + "-" + process.arch);

  if (!version.startsWith("0.1.")) {
    const addon = require("node-addon-require-builtin");
    assert.equal(typeof addon.requireBuiltin("internal/modules/esm/loader").getOrInitializeCascadedLoader, "function");
    console.log("[check] require-builtin " + addon.getBindingInfo().bindingSource);

    const { tryLockExclusive } = await load("@deepseek-ai/node-addon-system/flock");
    const lock = join(scratch, "check.lock");
    const first = await open(lock, "wx", 0o600);
    const other = await open(lock, "r+");
    try {
      await tryLockExclusive(first.fd);
      await assert.rejects(tryLockExclusive(other.fd), e => e.code === "EAGAIN" || e.code === "EWOULDBLOCK");
    } finally {
      await first.close();
      await other.close();
    }
    console.log("[check] flock 独占锁");
  }
  assert.ok(require("koffi").load("libc.so"));
  const terminal = require("node-pty").spawn(join(process.env.PREFIX, "bin/bash"), ["-c", "echo pty-ok"],
    { cwd: scratch, env: { PATH: process.env.PATH, HOME: scratch } });
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { terminal.kill(); reject(new Error("PTY timeout")); }, 10000);
    terminal.onData(data => { output += data; });
    terminal.onExit(({ exitCode }) => {
      clearTimeout(timer);
      if (exitCode === 0 && output.includes("pty-ok")) resolve();
      else reject(new Error("PTY failed: " + exitCode));
    });
  });
  const { rgPath } = await load("@vscode/ripgrep");
  assert.match(execFileSync(rgPath, ["--version"], { encoding: "utf8" }), /^ripgrep /);
  const png = await require("sharp")({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer();
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  console.log("[check] koffi / PTY / ripgrep / sharp PNG");

  for (const name of ["dsh-session-persistence-jsonl", "dsh-attachment-local", "dsh-fs-local"]) {
    await load("@deepseek-ai/" + name);
  }
  if (version.startsWith("0.1.")) await load("@deepseek-ai/dsh-agent-presets");
  console.log("[check] 会话、附件、文件");
  await checkWeb();
} finally {
  await rm(scratch, { recursive: true, force: true });
}
