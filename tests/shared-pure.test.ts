/**
 * shared.ts 单元测试（纯函数 / 无副作用的导出）
 *
 * 覆盖：fillTemplate, 常量, hintsConfig 默认值（hints.js）,
 *      getContextConfig, setContextConfig（context-config.js）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import { join } from "node:path";

// 保证「默认环境」前提：静态模块（shared.js / shared-utils 子路径）求值前
// 清除 PI_AGENT_DIR，使 DISTILL_DIR / AGENT_DIR 按默认分支求值；
// 外部环境变量值在覆盖测试的 finally 中恢复
const externalPiAgentDir = vi.hoisted(() => {
	const prev = process.env.PI_AGENT_DIR;
	delete process.env.PI_AGENT_DIR;
	return prev;
});

// vi.mock 工厂被 hoist 到顶部，所以用 vi.hoisted 定义数据
const mockFs = vi.hoisted(() => ({
	existsSync: vi.fn(() => false),
	mkdirSync: vi.fn(),
	readFileSync: vi.fn(),
	writeFileSync: vi.fn(),
}));

type FsModule = typeof import("fs");

vi.mock("fs", async (importOriginal) => {
	return {
		...(await importOriginal<FsModule>()),
		existsSync: mockFs.existsSync,
		mkdirSync: mockFs.mkdirSync,
		readFileSync: mockFs.readFileSync,
		writeFileSync: mockFs.writeFileSync,
	};
});

const mockSettingsData = vi.hoisted(() => ({}) as Record<string, any>);

vi.mock("@pi-atelier/shared-utils", () => {
	// 与 getSettingsSection 同源的深合并（对象按键深合并，数组/原始值覆盖）——贴近真实 deepMerge 语义
	const deepMerge = (base: any, over: any): any => {
		if (
			over === undefined ||
			typeof over !== "object" ||
			over === null ||
			Array.isArray(over) ||
			typeof base !== "object" ||
			base === null ||
			Array.isArray(base)
		) {
			return over === undefined ? base : over;
		}
		const out: Record<string, any> = { ...base };
		for (const k of Object.keys(over)) out[k] = deepMerge(base[k], over[k]);
		return out;
	};
	return {
		getSettingsSection: vi.fn(
			(section: string, defaults: Record<string, any>) => ({
				...defaults,
				...mockSettingsData[section],
			}),
		),
		patchSettingsSection: vi.fn(
			(
				section: string,
				patch: Record<string, any>,
				defaults: Record<string, any>,
			) => {
				mockSettingsData[section] = { ...mockSettingsData[section], ...patch };
				return { ...defaults, ...mockSettingsData[section] };
			},
		),
		setSettingsValue: vi.fn(),
		getSettingsValue: vi.fn(),
		// 与真实 getEffectiveConfig 同构：defaults → 全局（mockSettingsData，与 getSettingsSection 同源）两层读取
		//（本 mock 无项目层数据源，视为空），返回 { config, sources } 形状，sources 按顶层键给 "default"/"global"
		getEffectiveConfig: vi.fn(
			(section: string, defaults: Record<string, any>) => {
				const override = mockSettingsData[section] ?? {};
				const config = deepMerge(defaults, override);
				const sources: Record<string, "default" | "global"> = {};
				for (const k of Object.keys(config)) {
					sources[k] = k in override ? "global" : "default";
				}
				return { config, sources };
			},
		),
	};
});

import {
	ANON_DIR_NAME,
	DISTILL_DIR,
	getCachePath,
	LAST_MESSAGES_NAME,
	LAST_PAYLOAD_NAME,
	resolveSessionId,
} from "../cache.js";
import { fillTemplate, hintsConfig } from "../hints.js";
import { getContextConfig, setContextConfig } from "../context-config.js";
import { saveManifest } from "../manifest-store.js";
import { getContextManifestPath } from "@pi-atelier/shared-utils/context-manifest";

// ===== 常量 =====

describe("常量", () => {
	it("DISTILL_DIR 包含 .pi/agent/distill", () => {
		expect(DISTILL_DIR).toMatch(/[\\/]\.pi[\\/]agent[\\/]distill/);
	});

	it("缓存路径常量与 getCachePath 基于 DISTILL_DIR 且空 sid 折 anon", () => {
		expect(LAST_MESSAGES_NAME).toBe("last-messages.json");
		expect(LAST_PAYLOAD_NAME).toBe("last-payload.json");
		expect(ANON_DIR_NAME).toBe("anon");
		expect(getCachePath("sess-123", LAST_PAYLOAD_NAME)).toContain(
			DISTILL_DIR,
		);
		expect(getCachePath("sess-123", LAST_PAYLOAD_NAME)).toContain("sess-123");
		expect(getCachePath("", LAST_MESSAGES_NAME)).toContain(ANON_DIR_NAME);
	});
});

// ===== manifest 路径回归（D6：getManifestPath 委托 shared-utils）=====

describe("manifest 路径回归（D6 委托 shared-utils）", () => {
	const SID = "sess-regression-1";

	it("默认环境下 DISTILL_DIR 与上移前实现逐字符一致", () => {
		// 上移前实现：join(os.homedir(), ".pi/agent/distill")
		// 期望值段结构字面锁定（.pi / agent / distill 三段），根取 os.homedir()
		expect(DISTILL_DIR).toBe(join(os.homedir(), ".pi", "agent", "distill"));
	});

	it("getContextManifestPath 产物与上移前 getManifestPath 逐字符一致", () => {
		// 上移前实现：join(DISTILL_DIR, sid || ANON_DIR_NAME, "manifest.json")
		expect(getContextManifestPath(SID)).toBe(
			join(os.homedir(), ".pi", "agent", "distill", SID, "manifest.json"),
		);
	});

	it("空 sid 折到 anon 段（与上移前 ANON_DIR_NAME 语义一致）", () => {
		expect(getContextManifestPath("")).toBe(
			join(
				os.homedir(),
				".pi",
				"agent",
				"distill",
				ANON_DIR_NAME,
				"manifest.json",
			),
		);
	});

	it("saveManifest 落盘路径与目录创建行为不变", () => {
		mockFs.writeFileSync.mockClear();
		mockFs.mkdirSync.mockClear();
		saveManifest(SID, { manuallyDeleted: [], agingDeleted: [] });
		// mkdirSync 收到 manifest 所在目录（getManifestPath 委托后保留的副作用）
		const mkdirArg = mockFs.mkdirSync.mock.calls[0]?.[0];
		expect(mkdirArg).toBe(join(os.homedir(), ".pi", "agent", "distill", SID));
		const writeArg = mockFs.writeFileSync.mock.calls[0]?.[0];
		expect(writeArg).toBe(
			join(os.homedir(), ".pi", "agent", "distill", SID, "manifest.json"),
		);
	});

	it("设置 PI_AGENT_DIR 时 distill 根跟随覆盖值", async () => {
		vi.resetModules();
		// Date.now() 后缀保证沙箱唯一（threads 池共享 pid 不能用 pid，见 vitest 家族陷阱）
		const overrideRoot = join(os.tmpdir(), `pi-cm-override-${Date.now()}`);
		process.env.PI_AGENT_DIR = overrideRoot;
		try {
			// 模块常量加载时求值，resetModules + 动态 import 才能读到新环境变量
			const overridden = await import("../cache.js");
			const { getContextManifestPath: p } = await import(
				"@pi-atelier/shared-utils/context-manifest"
			);
			expect(overridden.DISTILL_DIR).toBe(join(overrideRoot, "distill"));
			expect(p(SID)).toBe(
				join(overrideRoot, "distill", SID, "manifest.json"),
			);
		} finally {
			if (externalPiAgentDir !== undefined)
				process.env.PI_AGENT_DIR = externalPiAgentDir;
			else delete process.env.PI_AGENT_DIR;
			vi.resetModules();
		}
	});
});

// ===== sid 单源解析 =====

describe("resolveSessionId", () => {
	it("显式指定优先于 ctx 与环境变量", () => {
		const saved = process.env.PI_SESSION_ID;
		process.env.PI_SESSION_ID = "env-sid";
		const ctx = {
			sessionManager: { getSessionId: () => "ctx-sid" },
		};
		try {
			expect(resolveSessionId(ctx, "explicit-sid")).toBe("explicit-sid");
		} finally {
			if (saved) process.env.PI_SESSION_ID = saved;
			else delete process.env.PI_SESSION_ID;
		}
	});

	it("无显式时：ctx.sessionManager > PI_SESSION_ID > 空", () => {
		const saved = process.env.PI_SESSION_ID;
		const ctx = {
			sessionManager: { getSessionId: () => "ctx-sid" },
		};
		delete process.env.PI_SESSION_ID;
		try {
			expect(resolveSessionId(ctx)).toBe("ctx-sid");
			expect(resolveSessionId(undefined)).toBe("");
		} finally {
			if (saved) process.env.PI_SESSION_ID = saved;
			else delete process.env.PI_SESSION_ID;
		}
	});

	it("getSessionId 返回 undefined 时回退环境变量（加载早期场景）", () => {
		const saved = process.env.PI_SESSION_ID;
		process.env.PI_SESSION_ID = "env-sid";
		const ctx = {
			sessionManager: { getSessionId: () => undefined },
		};
		try {
			expect(resolveSessionId(ctx)).toBe("env-sid");
		} finally {
			if (saved) process.env.PI_SESSION_ID = saved;
			else delete process.env.PI_SESSION_ID;
		}
	});
});

// ===== hintsConfig 默认值 =====

describe("hintsConfig 默认值", () => {
	it("包含所有模板键", () => {
		expect(hintsConfig).toHaveProperty("distillWarning");
		expect(hintsConfig).toHaveProperty("distillWarningShort");
		expect(hintsConfig).toHaveProperty("distillOverCapWarning");
		expect(hintsConfig).toHaveProperty("distillOverCapWarningShort");
		expect(hintsConfig).toHaveProperty("processorSummary");
		expect(hintsConfig).toHaveProperty("processorSmallResult");
	});

	it("默认 distillWarning 包含占位符", () => {
		expect(hintsConfig.distillWarning).toContain("{label}");
		expect(hintsConfig.distillWarning).toContain("{tokens}");
	});
});

// ===== fillTemplate =====

describe("fillTemplate", () => {
	it("替换所有占位符", () => {
		const r = fillTemplate("Hello {name}, age {age}", {
			name: "Alice",
			age: "30",
		});
		expect(r).toBe("Hello Alice, age 30");
	});

	it("缺少的占位符保留原样", () => {
		expect(fillTemplate("{a} {b}", { a: "x" })).toBe("x {b}");
	});

	it("无占位符返回原文", () => {
		expect(fillTemplate("plain", {})).toBe("plain");
	});

	it("空模板", () => {
		expect(fillTemplate("", { k: "v" })).toBe("");
	});

	it("多个相同占位符全部替换", () => {
		expect(fillTemplate("{x}+{x}={y}", { x: "1", y: "2" })).toBe("1+1=2");
	});
});

// ===== getContextConfig / setContextConfig =====

describe("getContextConfig / setContextConfig", () => {
	beforeEach(() => {
		// 清空 mock 数据
		for (const k of Object.keys(mockSettingsData)) delete mockSettingsData[k];
	});

	it("getContextConfig 返回默认值", () => {
		const cfg = getContextConfig();
		expect(cfg.distillThreshold).toBe(5000);
		expect(cfg.agingThreshold).toBe(10);
		expect(cfg.processorThreshold).toBe(500);
		expect(cfg.firstSeenCap).toBe(15000);
	});

	it("setContextConfig 更新并返回", () => {
		const u = setContextConfig({ distillThreshold: 9999 });
		expect(u.distillThreshold).toBe(9999);
		expect(u.agingThreshold).toBe(10);
	});

	it("setContextConfig 多次调用累积", () => {
		setContextConfig({ distillThreshold: 1000 });
		setContextConfig({ agingThreshold: 5 });
		const cfg = getContextConfig();
		expect(cfg.distillThreshold).toBe(1000);
		expect(cfg.agingThreshold).toBe(5);
	});

	it("setContextConfig 空 patch 不改变配置", () => {
		const before = getContextConfig();
		const after = setContextConfig({});
		expect(after).toEqual(before);
	});
});
