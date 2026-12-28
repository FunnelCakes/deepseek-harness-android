#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// DSH checks that a local path is authorized before calling its native opener.
// Pass separate arguments, never shell text. termux-open handles individual
// files via a content provider, but silently ignores a directory on Android.
async function dshAndroidOpen(path, signal, run) {
	signal.throwIfAborted();
	const { realpath, stat } = await import("node:fs/promises");
	const target = await realpath(path);
	const info = await stat(target);
	signal.throwIfAborted();
	if (info.isFile()) return run("termux-open", ["--view", "--", target], signal, "hidden");
	if (!info.isDirectory()) throw new Error("只能打开普通文件或目录");
	const shared = /^\/storage\/emulated\/\d+(?:\/(.*))?$/s.exec(target);
	if (!shared) throw new Error("此目录不在 Android 共享存储中。请在系统文件管理器中选择 Termux 查看：" + target);
	const uri = "content://com.android.externalstorage.documents/document/" + encodeURIComponent("primary:" + (shared[1] ?? ""));
	return run("am", ["start", "-a", "android.intent.action.VIEW", "-d", uri, "-t", "vnd.android.document/directory"], signal, "hidden");
}

function patchOpener(src) {
	if (src.includes("function dshAndroidOpen(") || !src.includes("function openNativePathWithIntent(")) return src;
	const anchors = [
		['const wsl = platform === "linux" && isWsl(internals);', 'if (platform === "android") return dshAndroidOpen(path, signal, run);'],
		['if (platform === "darwin" || platform === "win32") return true;', 'if (platform === "android") return true;'],
		['return platform === "linux" ? "directory" : null;', 'if (platform === "android") return "directory";'],
		['const manager = nativeFileManager({', 'if (platform === "android") return dshAndroidOpen(dirname(path), signal, run);'],
	];
	for (const [anchor, hook] of anchors) {
		if (src.split(anchor).length !== 2) {
			console.warn("[runtime] 未能唯一定位打开文件逻辑，保留上游行为");
			return src;
		}
	}
	for (const [anchor, hook] of anchors) src = src.replace(anchor, hook + "\n\t" + anchor);
	return src + "\n" + dshAndroidOpen.toString() + "\n";
}

function patch(dir, rg) {
	const modules = path.resolve(dir, "node_modules");
	const deepseek = path.join(modules, "@deepseek-ai");
	const inspector = path.join(deepseek, "dsh-subprocess-local/lib");
	const original = 'if (platform === "linux") return new LinuxProcessInspector(arch, internals);';
	const android = 'if (platform === "linux" || platform === "android") return new LinuxProcessInspector(arch, internals);';
	let found = false;
	// Later versions split the launcher into runner-launch-<hash>.js.
	for (const name of fs.readdirSync(inspector).filter(name => name.endsWith(".js"))) {
		const file = path.join(inspector, name);
		const src = fs.readFileSync(file, "utf8");
		if (src.includes(original)) fs.writeFileSync(file, src.replace(original, android));
		if (src.includes(original) || src.includes(android)) found = true;
	}
	if (!found) throw new Error("无法定位 PTY 平台检测，请核对 DSH 版本");

	const system = path.join(deepseek, "node-addon-system/lib");
	if (fs.existsSync(system)) {
		const file = path.join(system, "flock.js");
		const src = fs.readFileSync(file, "utf8");
		const marker = "const { platform, arch } = process;";
		const load = "if (platform === 'android') return binding = createRequire(import.meta.url)('./system.node');";
		if (!fs.existsSync(path.join(system, "system.node"))) throw new Error("缺少 Android flock 原生模块");
		if (!src.includes(load)) {
			if (!src.includes(marker)) throw new Error("不支持的 node-addon-system 加载器");
			fs.writeFileSync(file, src.replace(marker, marker + "\n    " + load));
		}
	}

	// @vscode/ripgrep resolves this path for both the old fs-search plugin
	// and the new shared ripgrep provider. Use an absolute, verified executable.
	if (!path.isAbsolute(rg)) throw new Error("需要 ripgrep 可执行文件的绝对路径");
	const version = execFileSync(rg, ["--version"], { encoding: "utf8" });
	if (!version.startsWith("ripgrep ")) throw new Error("rg 版本检查失败");
	const bin = path.join(modules, "@vscode", "ripgrep-android-" + process.arch, "bin");
	fs.mkdirSync(bin, { recursive: true });
	const link = path.join(bin, "rg");
	const previous = fs.lstatSync(link, { throwIfNoEntry: false });
	if (previous?.isSymbolicLink() && fs.readlinkSync(link) !== rg) fs.unlinkSync(link);
	if (!fs.lstatSync(link, { throwIfNoEntry: false })) fs.symlinkSync(rg, link);
	console.log("[runtime] PTY / flock / " + version.split("\n")[0]);

	const opener = path.join(deepseek, "dsh-native-command/lib/index.js");
	if (fs.existsSync(opener)) {
		const before = fs.readFileSync(opener, "utf8");
		const after = patchOpener(before);
		if (before !== after) fs.writeFileSync(opener, after);
	}
	const client = path.join(deepseek, "dsh-client-ui-conversation/lib/client.js");
	const src = fs.readFileSync(client, "utf8");
	if (src.includes("dsh-android: 普通回车换行")) return;
	// Let the editor insert a newline after IME and popup arbitration. Do not
	// swallow Ctrl/Cmd+Enter or turn composition confirmation into a submission.
	const modern = /(if\s*\(handlers\.arbitrate\(["\x60]enter["\x60],\s*false\)\s*!==\s*["\x60]pass["\x60]\)\s*\{\s*event\?\.preventDefault\(\);\s*return true;?\s*\})(\s*event\?\.preventDefault\(\);)/g;
	const classic = /(if\s*\(keyboard\.arbitrate\("enter",\s*composing\)\s*!==\s*"pass"\)\s*\{\s*e\.preventDefault\(\);\s*return;\s*\})(\s*e\.preventDefault\(\);)/g;
	const tag = "/* dsh-android: 普通回车换行 */";
	let out;
	if ([...src.matchAll(modern)].length === 1) {
		out = src.replace(modern, "$1if (!event?.ctrlKey && !event?.metaKey) return false;" + tag + "$2");
	} else if ([...src.matchAll(classic)].length === 1) {
		out = src.replace(classic, "$1\n\t\t\t\tif (!e.ctrlKey && !e.metaKey) return; " + tag + "$2");
	} else {
		console.warn("[runtime] 未能唯一定位输入框事件，保留上游回车行为");
		return;
	}
	fs.writeFileSync(client, out);
}

if (require.main === module) {
	try { patch(process.argv[2], process.argv[3]); }
	catch (error) { console.error("[runtime] " + error.message); process.exitCode = 1; }
}
module.exports = { patch, patchOpener };
