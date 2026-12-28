#!/usr/bin/env node
/**
 * Patch the installed DSH packages on Termux. Standalone, idempotent.
 * node patch-dsh-android-link.js [--root <dsh/node_modules/@deepseek-ai>]
 */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");

// Injected into the affected modules only. Never change Node's global fs implementation.
// Staged files can move. An attachment alias must leave the source object intact.
async function dshAndroidLink(source, target, keepSource = false) {
	const io = await import("node:fs/promises");
	try {
		await io.link(source, target);
		return;
	} catch (error) {
		if (!["EACCES", "EPERM", "EMLINK", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(error.code)) throw error;
	}
	// Unlike rename(), RENAME_NOREPLACE preserves an existing target even during a race.
	// Older bionic versions may lack the function. Retain exclusive creation there.
	if (process.platform !== "android") return io.copyFile(source, target, io.constants.COPYFILE_EXCL);
	const { default: koffi } = await import("koffi");
	if (!dshAndroidLink.move) {
		const libc = koffi.load("libc.so");
		try {
			dshAndroidLink.move = libc.func("int renameat2(int, const char *, int, const char *, unsigned int)");
		} catch {
			return io.copyFile(source, target, io.constants.COPYFILE_EXCL);
		}
	}
	let staged = source;
	if (keepSource) {
		const { randomUUID } = await import("node:crypto");
		staged = target + "." + randomUUID() + ".tmp";
		await io.copyFile(source, staged, io.constants.COPYFILE_EXCL);
	}
	try {
		if (keepSource) {
			const file = await io.open(staged, "r");
			try { await file.sync(); } finally { await file.close(); }
		}
		// AT_FDCWD = -100, RENAME_NOREPLACE = 1 on Android.
		if (dshAndroidLink.move(-100, staged, -100, target, 1) === 0) return;
		const errno = koffi.errno();
		const { getSystemErrorName } = await import("node:util");
		const code = getSystemErrorName(-errno);
		if (["ENOSYS", "EINVAL", "ENOTSUP", "EOPNOTSUPP"].includes(code)) {
			return await io.copyFile(source, target, io.constants.COPYFILE_EXCL);
		}
		throw Object.assign(new Error(code + ": renameat2 " + source + " -> " + target),
			{ code, errno: -errno, syscall: "renameat2", path: source, dest: target });
	} finally {
		if (keepSource) await io.rm(staged, { force: true });
	}
}

async function syncDirectoryTolerant(path) {
	try {
		await syncDirectory(path);
	} catch (error) {
		if (!["EACCES", "EPERM", "ENOSYS"].includes(error.code)) throw error;
	}
}

function ensureRenameImport(src) {
	// #7: checking only the call misses a previous installer that edited just half
	// the file. Preserve aliases, other imports (including link) and new upstream names.
	const pattern = /^([ \t]*import\s*\{)([^}]*)(\}\s*from\s*["']node:fs\/promises["'])/gm;
	const imports = [...src.matchAll(pattern)];
	if (imports.some(m => m[2].split(",").some(s => /^rename(?:\s+as\s+rename)?$/.test(s.trim())))) return src;
	if (!imports.length) return 'import { rename } from "node:fs/promises";\n' + src;
	const at = imports[0].index + imports[0][1].length;
	return src.slice(0, at) + " rename," + src.slice(at);
}

function patchPublication(src, name) {
	let out = src;
	let recognized = false;
	function replaceCall(first, second, keepSource = false) {
		const args = first.replace(".", "\\.") + "\\s*,\\s*" + second;
		const call = new RegExp("\\bawait\\s+(link|rename|dshAndroidLink)\\(\\s*" + args + "(?:\\s*,\\s*true)?\\s*\\)", "g");
		out = out.replace(call, (whole, fn) => {
			recognized = true;
			if (fn !== "link") return whole;
			return "await dshAndroidLink(" + first + ", " + second + (keepSource ? ", true" : "") + ")";
		});
	}

	if (name === "dsh-session-persistence-jsonl") {
		replaceCall("tmp", "finalPath");
		// 0.2+ also publishes converted logs via defaultFileSystem.link. Earlier
		// installers could leave its shorthand pointing at a missing import.
		out = out.replace(/(\bdefaultFileSystem\s*=\s*\{[^{}]*?\n[ \t]+)link,/, "$1link: dshAndroidLink,");
	} else if (name === "dsh-session-persistence-sqlite") {
		replaceCall("staging", "destination");
		replaceCall("temporary", "path");
	} else if (name === "dsh-attachment-local") {
		replaceCall("temporary", "target");
		replaceCall("staged.path", "target");
		replaceCall("source", "target", true);
		if (out.includes("await syncDirectory(parent);")) {
			out = out.replace("await syncDirectory(parent);", "await syncDirectoryTolerant(parent);");
			if (!out.includes("function syncDirectoryTolerant(")) out += "\n" + syncDirectoryTolerant.toString() + "\n";
		}
		// A successful rename consumes the stage, a successful link does not.
		out = out.replace(/await unlink\((temporary|staged\.path)\);/g,
			'await unlink($1).catch((error) => { if (error.code !== "ENOENT") throw error; });');
	} else if (name === "dsh-fs-local") {
		if (out.includes("const linkFile = internals.linkFile ?? link;")) {
			out = out.replace("const linkFile = internals.linkFile ?? link;", "const linkFile = internals.linkFile ?? dshAndroidLink;");
		}
		// In 0.4 fileOperation is also serialized to remote machines. Install the
		// hook in the local adapter only so remote file operations stay untouched.
		if (out.includes("tempDirName: stagingDirectoryName,") && !out.includes("linkFile: dshAndroidLink,")) {
			out = out.replace("tempDirName: stagingDirectoryName,", "linkFile: dshAndroidLink,\n\t\t\t\ttempDirName: stagingDirectoryName,");
		}
		recognized = out.includes("linkFile: dshAndroidLink,") || out.includes("internals.linkFile ?? dshAndroidLink");
	}
	if (!recognized) throw new Error("未识别文件发布逻辑，未修改。请检查 dsh 版本。");
	if (/\bawait\s+rename\s*\(/.test(out)) out = ensureRenameImport(out);
	if (out.includes("dshAndroidLink") && !out.includes("function dshAndroidLink(")) {
		out += "\n" + dshAndroidLink.toString() + "\n";
	}
	return out;
}

function patch(root) {
	const changes = [];
	for (const name of ["dsh-session-persistence-jsonl", "dsh-attachment-local", "dsh-fs-local", "dsh-session-persistence-sqlite"]) {
		const file = path.join(root, name, "lib/index.js");
		if (name === "dsh-session-persistence-sqlite" && !fs.existsSync(path.join(root, name))) continue;
		const src = fs.readFileSync(file, "utf8");
		let out;
		try { out = patchPublication(src, name); }
		catch (error) { throw new Error(name + ": " + error.message); }
		if (src === out) console.log("[OK] " + name);
		else changes.push({ name, file, out });
	}
	// Check every pattern before writing any file. Replace complete files atomically.
	for (const { name, file, out } of changes) {
		const tmp = file + "." + randomUUID() + ".tmp";
		try {
			fs.writeFileSync(tmp, out, { flag: "wx", mode: fs.statSync(file).mode });
			fs.renameSync(tmp, file);
		} finally {
			fs.rmSync(tmp, { force: true });
		}
		console.log("[PATCHED] " + name);
	}
}

try {
	const args = process.argv.slice(2);
	if (args.length && (args.length !== 2 || args[0] !== "--root" || !args[1])) {
		throw new Error("用法: node patch-dsh-android-link.js [--root <dsh/node_modules/@deepseek-ai>]");
	}
	const root = args[1] || path.join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(),
		"@deepseek-ai", "dsh", "node_modules", "@deepseek-ai");
	patch(root);
} catch (error) {
	console.error("[android-link] " + error.message);
	process.exitCode = 2;
}
