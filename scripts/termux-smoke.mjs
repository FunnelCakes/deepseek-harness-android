// Run from the installed package via bash test/termux.sh.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context } from "@deepseek-ai/cordis";
import { LocalAttachmentStore } from "@deepseek-ai/dsh-attachment-local";
import { LocalFileSystem } from "@deepseek-ai/dsh-fs-local";
import { LocalSubprocessRuntime } from "@deepseek-ai/dsh-subprocess-local";
import * as jsonl from "@deepseek-ai/dsh-session-persistence-jsonl";
import { SESSION_FORMAT_VERSION } from "@deepseek-ai/dsh-session";
import sharp from "sharp";

const Persistence = jsonl.JsonlSessionPersistence ?? jsonl.default;
const root = await realpath(await mkdtemp(join(tmpdir(), "dsh-smoke-")));
const ctx = new Context();
try {
  const store = new LocalAttachmentStore(ctx, { dshHome: root });
  const png = await sharp({ create: { width: 5, height: 3, channels: 3, background: "#404040" } }).png().toBuffer();
  const image = await store.saveImage({ data: png, name: "photo.png", mediaType: "image/png" });
  const read = await store.readImage(image);
  assert.equal(read.ref.width, 5);
  assert.equal(read.data.length, image.bytes);
  console.log("PASS image round trip");
  if (store.saveFile) {
    const data = Buffer.from("attachment 123");
    const first = await store.saveFile({ name: "one.txt", data });
    const second = await store.saveFile({ name: "two.txt", data });
    assert.equal(first.attachmentId, second.attachmentId);
    assert.deepEqual(await readFile(store.fileHostPath(first)), data);
    assert.deepEqual(await readFile(store.fileHostPath(second)), data);
    console.log("PASS attachment aliases retain the source");
  }

  const files = new LocalFileSystem(ctx, { cwd: root, diffBasisMaxBytes: 1000 });
  const dst = join(root, "document.txt");
  const target = await files.resolve(dst);
  await files.writeText(target, "document", { kind: "createIfAbsent" });
  await assert.rejects(files.writeText(target, "other", { kind: "createIfAbsent" }), { code: "FS_NOT_OBSERVED" });
  assert.equal(await readFile(dst, "utf8"), "document");
  console.log("PASS exclusive file creation");

  const { version } = JSON.parse(await readFile("./package.json", "utf8"));
  if (version.startsWith("0.1.")) {
    const { SessionStore } = await import("@deepseek-ai/dsh-session");
    new SessionStore(ctx);
  }
  const storage = { root: join(root, "sessions") };
  // 0.2.2 exposes the Cordis plugin but keeps the service class private.
  if (!Persistence) await jsonl.apply(ctx, storage);
  const sessions = Persistence ? new Persistence(ctx, storage) : ctx.sessionPersistence;
  const id = randomUUID();
  const session = await sessions.create({ version: SESSION_FORMAT_VERSION, id, createdAt: Date.now(), cwd: root, isSeeded: false });
  if (version.startsWith("0.1.")) {
    await sessions.append(id, [{ seq: 0, type: "session/end-seed", data: {}, timestamp: Date.now() }]);
    assert.equal((await sessions.loadStored(id)).meta.id, id);
  } else {
    await session.flush();
    await session.close();
    const reopened = await sessions.open(id, "write");
    try { assert.equal(reopened.header.id, id); } finally { await reopened.close(); }
  }
  console.log("PASS session create, flush and resume");

  const runtime = new LocalSubprocessRuntime(ctx);
  const argv = ["--no-config", "--no-heading", "document", "document.txt"];
  if (version.startsWith("0.4.")) {
    const { spawnRipgrep } = await import("@deepseek-ai/dsh-util-ripgrep");
    const task = await spawnRipgrep(runtime, {
      argv, cwd: root, graceMs: 500, stdio: { stdin: "ignore", stdout: { maxBytes: 1024 }, stderr: { maxBytes: 1024 } },
    });
    assert.equal((await task.done).exitCode, 0);
    assert.match(task.collected.stdout.readFrom(0).text, /document/);
  } else {
    const { rgPath } = await import("@vscode/ripgrep");
    assert.match(execFileSync(rgPath, argv, { cwd: root, encoding: "utf8" }), /document/);
  }
  console.log("PASS ripgrep search");

  const term = await runtime.spawnTerminal({
    argv: [join(process.env.PREFIX, "bin/bash"), "-c", "echo term-ok"],
    cwd: root, rows: 24, cols: 80, terminalType: "xterm-256color", graceMs: 500,
  });
  try {
    let output = "";
    for await (const chunk of term.output) output += chunk.toString();
    assert.equal((await term.done).exitCode, 0);
    assert.match(output, /term-ok/);
  } finally {
    await term.terminate();
  }
  console.log("PASS local terminal");
} finally {
  await rm(root, { recursive: true, force: true });
}
