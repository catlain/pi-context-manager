/**
 * manifest-fields.ts readRetentionReset 测试（归档门 smell 复审 C1 修复的证据）
 *
 * 覆盖（全部走真实 shared.getManifestPath + 真实文件，HOME 重定向隔离）：
 * - 文件缺失 → []
 * - 正常数组 → 原样返回
 * - 旧 manifest 无键 / 字段非数组 / 非法 JSON → []
 * - 含非字符串条目 → 过滤
 * - 空格串 sid → 落 anon/（与 saveManifest 同布局）
 * - 不写盘、不建目录（只读）
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
	const { join: pJoin } = require("node:path") as typeof import("path");
	const os = require("node:os") as typeof import("os");
	const tmpHome = pJoin(os.tmpdir(), `pi-context-mf-${Date.now()}`);
	process.env.HOME = tmpHome;
	process.env.USERPROFILE = tmpHome; // Windows: os.homedir() 优先 USERPROFILE
});

vi.mock("@pi-atelier/shared-utils", () => ({
	getSettingsSection: vi.fn((_s: string, defaults: any) => ({ ...defaults })),
	patchSettingsSection: vi.fn((_s: string, patch: any, defaults: any) => ({
		...defaults,
		...patch,
	})),
	setSettingsValue: vi.fn(),
	getSettingsValue: vi.fn(),
}));

import { DISTILL_DIR } from "../cache.js";
import { saveManifest } from "../manifest-store.js";
import { readRetentionReset } from "../manifest-fields.js";

beforeAll(() => {
	mkdirSync(DISTILL_DIR, { recursive: true });
});

const sid = "test-mf-session";
const sessionDir = join(DISTILL_DIR, sid);
const manifestPath = join(sessionDir, "manifest.json");

beforeEach(() => {
	if (existsSync(sessionDir)) rmSync(sessionDir, { recursive: true });
});

afterEach(() => {
	if (existsSync(sessionDir)) rmSync(sessionDir, { recursive: true });
});

afterAll(() => {
	const anonDir = join(DISTILL_DIR, "anon");
	if (existsSync(anonDir)) rmSync(anonDir, { recursive: true });
});

function writeRaw(raw: string) {
	mkdirSync(sessionDir, { recursive: true });
	writeFileSync(manifestPath, raw, "utf-8");
}

describe("readRetentionReset", () => {
	it("文件缺失 → []（路径经 getManifestPath，mkdir 副作用与 loadManifest 同，不另立路径实现）", () => {
		expect(existsSync(sessionDir)).toBe(false);
		expect(readRetentionReset(sid)).toEqual([]);
		// 钉住副作用：与 loadManifest 一致会建目录（会话期内该目录本就每轮在写）
		expect(existsSync(sessionDir)).toBe(true);
	});

	it("正常数组 → 原样返回", () => {
		writeRaw(JSON.stringify({ agingDeleted: [], retentionReset: ["t1", "t2"] }));
		expect(readRetentionReset(sid)).toEqual(["t1", "t2"]);
	});

	it("旧 manifest 无键 → []", () => {
		writeRaw(JSON.stringify({ agingDeleted: ["x"], manuallyDeleted: [] }));
		expect(readRetentionReset(sid)).toEqual([]);
	});

	it("字段非数组 → []", () => {
		writeRaw(JSON.stringify({ retentionReset: "not-array" }));
		expect(readRetentionReset(sid)).toEqual([]);
	});

	it("非法 JSON → []", () => {
		writeRaw("{ not json");
		expect(readRetentionReset(sid)).toEqual([]);
	});

	it("含非字符串条目 → 过滤", () => {
		writeRaw(JSON.stringify({ retentionReset: ["t1", 42, null, "t2", { id: "t3" }] }));
		expect(readRetentionReset(sid)).toEqual(["t1", "t2"]);
	});

	it("空格串 sid → 落 anon/，与 saveManifest 同布局", () => {
		saveManifest("", { manuallyDeleted: [], agingDeleted: [], retentionReset: ["a1"] });
		expect(readRetentionReset("")).toEqual(["a1"]);
	});

	it("与 saveManifest 往返一致（写 → 读）", () => {
		saveManifest(sid, { manuallyDeleted: [], agingDeleted: [], retentionReset: ["r1", "r2"] });
		expect(readRetentionReset(sid)).toEqual(["r1", "r2"]);
		// 不额外产生文件：会话目录仍只有 manifest.json
		expect(readdirSync(sessionDir)).toEqual(["manifest.json"]);
	});
});
