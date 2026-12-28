const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const patch = path.resolve(__dirname, "../patches/patch-dsh-android-link.js");
const session = "dsh-session-persistence-jsonl";
const attachment = "dsh-attachment-local";
const local = "dsh-fs-local";
const sqlite = "dsh-session-persistence-sqlite";

function fixture(t, overrides) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-link-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    [session]: 'import { link, lstat, rm } from "node:fs/promises";\nexport async function save(tmp, finalPath) {\n\t\t\tawait link(tmp, finalPath);\n}',
    [attachment]: 'import { link, unlink } from "node:fs/promises";\nexport async function store(temporary, target) {\n\t\t\tawait link(temporary, target);\n\t\tawait unlink(temporary);\n}',
    [local]: 'import { link } from "node:fs/promises";\nconst internals = {};\nconst linkFile = internals.linkFile ?? link;\nexport async function write(tempPath, absolutePath) { await linkFile(tempPath, absolutePath); }',
    ...overrides,
  };
  const file = name => path.join(root, name, "lib/index.js");
  for (const [name, source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), source + "\n");
  }
  fs.writeFileSync(path.join(root, "package.json"), '{"type":"module"}');
  const run = () => spawnSync(process.execPath, [patch, "--root", root], { encoding: "utf8" });
  const apply = () => {
    const result = run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
  };
  const read = name => fs.readFileSync(file(name), "utf8");
  const load = name => import(pathToFileURL(file(name)).href);
  const twice = () => {
    apply();
    const first = Object.keys(files).map(read);
    apply();
    assert.deepEqual(Object.keys(files).map(read), first);
  };
  return { root, run, apply, read, load, twice };
}

test("#7 repairs an existing rename call without disturbing other fs imports", async t => {
  const f = fixture(t, {
    [session]: 'import { link, lstat, mkdir, rm } from "node:fs/promises";\nexport async function save(tmp, finalPath) {\n\t\t\tawait rename(tmp, finalPath);\n}',
    [attachment]: "import {\n link, rename as move, unlink\n} from 'node:fs/promises';\nexport async function store(temporary, target) { await rename(temporary, target); }",
  });
  f.twice();
  assert.match(f.read(session), /\blstat\b/);
  assert.match(f.read(attachment), /rename as move/);
  const a = path.join(f.root, "one"), b = path.join(f.root, "two"), c = path.join(f.root, "three");
  fs.writeFileSync(a, "data");
  await (await f.load(session)).save(a, b);
  await (await f.load(attachment)).store(b, c);
  assert.equal(fs.readFileSync(c, "utf8"), "data");
});

test("#7 distinguishes a multiline link import from the migration file system", async t => {
  const f = fixture(t, {
    [session]: "import {\n  link,\n  lstat,\n  rename as move\n} from 'node:fs/promises';\nexport const defaultFileSystem = {\n  link,\n};\nexport async function save(tmp, finalPath) { await rename(tmp, finalPath); }",
    [attachment]: "export async function store(temporary, target) { await rename(temporary, target); }",
  });
  f.twice();
  const mod = await f.load(session);
  assert.notEqual(mod.defaultFileSystem.link, require("node:fs/promises").link);
  const src = path.join(f.root, "one"), dst = path.join(f.root, "two");
  fs.writeFileSync(src, "use original rename");
  await mod.save(src, dst);
  await (await f.load(attachment)).store(dst, src);
  assert.equal(fs.readFileSync(src, "utf8"), "use original rename");
});

test("unknown code is reported and --root never falls through to a global install", t => {
  const f = fixture(t, { [session]: "export const unrelated = true;" });
  assert.equal(f.run().status, 2);
  assert.equal(f.read(session), "export const unrelated = true;\n");
  assert.notEqual(spawnSync(process.execPath, [patch, "--root", path.join(f.root, "missing")]).status, 0);
});

test("new publications never replace an existing file", async t => {
  const f = fixture(t, {});
  f.twice();
  for (const [mod, method] of [[session, "save"], [local, "write"], [attachment, "store"]]) {
    const src = path.join(f.root, mod + ".tmp"), dst = path.join(f.root, mod + ".target");
    const publish = (await f.load(mod))[method];
    fs.writeFileSync(src, "original");
    await publish(src, dst);
    fs.rmSync(src, { force: true });
    fs.writeFileSync(src, "replacement");
    await assert.rejects(publish(src, dst), { code: "EEXIST" });
    assert.equal(fs.readFileSync(dst, "utf8"), "original");
  }
});

test("0.4 handles session migrations, SQLite, attachment aliases and the local file hook", async t => {
  const f = fixture(t, {
    [session]: 'import { link, rename } from "node:fs/promises";\nexport const defaultFileSystem = {\n\tlink,\n};\nexport async function save(tmp, finalPath) { await link(tmp, finalPath); }',
    [attachment]: 'import { link, unlink } from "node:fs/promises";\nexport async function store(staged, target) { await link(staged.path, target); await unlink(staged.path); }\nexport async function alias(source, target) { await link(source, target); }',
    [local]: 'const stagingDirectoryName = () => ".";\nexport const options = { hooks: {\n\t\t\t\ttempDirName: stagingDirectoryName,\n} };',
    [sqlite]: 'import { link } from "node:fs/promises";\nexport async function save(staging, destination) { await link(staging, destination); }\nexport async function mark(temporary, path) { await link(temporary, path); }',
  });
  f.twice();
  assert.notEqual((await f.load(session)).defaultFileSystem.link, require("node:fs/promises").link);
  assert.equal(typeof (await f.load(local)).options.hooks.linkFile, "function");
  assert.doesNotMatch(f.read(sqlite), /await link\(/);
  const { store, alias } = await f.load(attachment);
  const src = path.join(f.root, "temp"), obj = path.join(f.root, "object"), ref = path.join(f.root, "alias");
  fs.writeFileSync(src, "photo");
  await store({ path: src }, obj);
  await alias(obj, ref);
  assert.equal(fs.readFileSync(obj, "utf8"), "photo");
  assert.equal(fs.readFileSync(ref, "utf8"), "photo");
});
