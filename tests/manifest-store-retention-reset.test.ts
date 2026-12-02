/**
 * manifest-store.ts retentionReset 字段测试（任务 2.4：manifest 层读写与容错）
 *
 * 覆盖：
 * - saveManifest：写出 retentionReset（非空 / 缺省 []）
 * - loadManifest：正常数组恢复 / 旧 manifest 无键 / 类型不符（"not-array"）/
 *   含非字符串条目 / 混合 / 二次加载先清空
 * ——全部走真实 manifest-store.ts（fail-open 契约的加载层证据）
 */
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

vi.hoisted(() => {
	const { join: pJoin } = require("node:path") as typeof import("path");
	const os = require("node:os") as typeof import("os");
	const tmpHome = pJoin(os.tmpdir(), `pi-context-rr-${Date.now()}`);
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
import {
	distilledMap,
	loadManifest,
	saveManifest,
} from "../manifest-store.js";

beforeAll(() => {
	mkdirSync(DISTILL_DIR, { recursive: true });
});

const sid = "test-rr-session";
const manifestPath = join(DISTILL_DIR, sid, "manifest.json");

beforeEach(() => {
	distilledMap.clear();
});

afterEach(() => {
	const sessionDir = join(DISTILL_DIR, sid);
	if (existsSync(sessionDir)) rmSync(sessionDir, { recursive: true });
});

function writeManifest(raw: unknown) {
	mkdirSync(join(DISTILL_DIR, sid), { recursive: true });
	writeFileSync(manifestPath, JSON.stringify(raw), "utf-8");
}

function loadInto() {
	const rr = new Set<string>();
	loadManifest(sid, {
		manuallyDeleted: new Set(),
		agingDeleted: new Set(),
		retentionReset: rr,
	});
	return rr;
}

describe("saveManifest retentionReset", () => {
	it("传入时写出 retentionReset 数组", () => {
		saveManifest(sid, {
			manuallyDeleted: [],
			agingDeleted: [],
			retentionReset: ["t1", "t2"],
		});
		const c = JSON.parse(readFileSync(manifestPath, "utf-8"));
		expect(c.retentionReset).toEqual(["t1", "t2"]);
	});

	it("不传时写出空数组（缺省 []）", () => {
		saveManifest(sid, { manuallyDeleted: [], agingDeleted: [] });
		const c = JSON.parse(readFileSync(manifestPath, "utf-8"));
		expect(c.retentionReset).toEqual([]);
	});

	it("传空 Set 时写出空数组（消费后落盘形态）", () => {
		saveManifest(sid, {
			manuallyDeleted: [],
			agingDeleted: [],
			retentionReset: new Set<string>(),
		});
		const c = JSON.parse(readFileSync(manifestPath, "utf-8"));
		expect(c.retentionReset).toEqual([]);
	});
});

describe("loadManifest retentionReset 容错（fail-open）", () => {
	it("正常数组恢复到 Set", () => {
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
			retentionReset: ["a", "b"],
		});
		expect(loadInto()).toEqual(new Set(["a", "b"]));
	});

	it("旧 manifest 无该键：按空集处理，不报错", () => {
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
		});
		expect(() => loadInto()).not.toThrow();
		expect(loadInto()).toEqual(new Set());
	});

	it("类型不符（字符串）：按空集处理", () => {
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
			retentionReset: "not-array",
		});
		expect(loadInto()).toEqual(new Set());
	});

	it("含非字符串条目：全部丢弃", () => {
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
			retentionReset: [1, 2, {}],
		});
		expect(loadInto()).toEqual(new Set());
	});

	it("混合条目：只收字符串", () => {
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
			retentionReset: ["a", 1, "b"],
		});
		expect(loadInto()).toEqual(new Set(["a", "b"]));
	});

	it("二次加载先清空：旧条目不残留", () => {
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
			retentionReset: ["a"],
		});
		const rr = loadInto();
		expect(rr).toEqual(new Set(["a"]));

		// 再写一个不含该键的 manifest，用同一个 Set 再加载
		writeManifest({
			distilled: [],
			manuallyDeleted: [],
			agingDeleted: [],
			agingCounts: [],
		});
		loadManifest(sid, {
			manuallyDeleted: new Set(),
			agingDeleted: new Set(),
			retentionReset: rr,
		});
		expect(rr.size).toBe(0);
	});
});
