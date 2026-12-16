/**
 * 配置契约 reasoningTrimByModel（design D3 / spec「配置契约 reasoningTrimByModel」）
 *
 * 覆盖：
 *  - resolveReasoningTrimKeepLast 形状校验：键 `${provider}/${id}` 精确匹配，
 *    值仅 Number.isFinite 整数且 ≥ 2 有效；无效 / 缺键 / provider 或 id 缺失 → undefined，
 *    不抛错、不产出 NaN。
 *  - getContextConfig 三层合并（defaults → 全局 settings → 项目 .pi/settings.json，
 *    对象按键深合并）：项目级按模型追加 / 同键覆盖；走真实 getEffectiveConfig 路径。
 *
 * 测试隔离：vi.hoisted 在模块 import 前设置 PI_AGENT_DIR 沙箱（AGENT_DIR 在
 * shared-utils paths.ts 模块求值时固化，必须先于 import 设置），全局层读写落沙箱
 * settings.json；项目层经 getContextConfig(cwd) 注入沙箱项目目录——不触碰真实
 * ~/.pi/agent/settings.json。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const sandboxDir = vi.hoisted(() => {
	const fs = require("node:fs");
	const path = require("node:path");
	const os = require("node:os");
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-trim-"));
	// 先落空 settings.json：getEffectiveConfig 的 sources 追踪对其无条件 readFileSync
	fs.writeFileSync(path.join(dir, "settings.json"), "{}\n", "utf-8");
	process.env.PI_AGENT_DIR = dir;
	return dir;
});

import {
	getContextConfig,
	resolveReasoningTrimKeepLast,
} from "../context-config.js";
import type { ContextConfig } from "../context-config.js";

const globalSettingsPath = join(sandboxDir, "settings.json");
const projectDir = join(sandboxDir, "proj");

/** 只构造被测键的局部 ContextConfig（其余键与本函数无关） */
const cfg = (map: Record<string, number>): ContextConfig =>
	({ reasoningTrimByModel: map }) as ContextConfig;

beforeEach(() => {
	// 全局层重置为空对象；项目层每用例重建（用例间互不残留）
	writeFileSync(globalSettingsPath, "{}\n", "utf-8");
	rmSync(projectDir, { recursive: true, force: true });
	mkdirSync(projectDir, { recursive: true });
});

afterAll(() => {
	rmSync(sandboxDir, { recursive: true, force: true });
});

// ── 形状校验（纯函数） ──────────────────────────────────

describe("resolveReasoningTrimKeepLast 形状校验", () => {
	it("有效条目（3）返回 3", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": 3 }), "zai", "glm-5.3"),
		).toBe(3);
	});

	it("值 1（< 2）返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": 1 }), "zai", "glm-5.3"),
		).toBeUndefined();
	});

	it("值 2.5（非整数）返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": 2.5 }), "zai", "glm-5.3"),
		).toBeUndefined();
	});

	it('值 "3"（字符串）返回 undefined', () => {
		expect(
			resolveReasoningTrimKeepLast(
				cfg({ "zai/glm-5.3": "3" as unknown as number }),
				"zai",
				"glm-5.3",
			),
		).toBeUndefined();
	});

	it("值 NaN 返回 undefined（无 NaN 流出）", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": NaN }), "zai", "glm-5.3"),
		).toBeUndefined();
	});

	it("值 Infinity 返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": Infinity }), "zai", "glm-5.3"),
		).toBeUndefined();
	});

	it("同 provider 不同 modelId 返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": 3 }), "zai", "glm-5.4"),
		).toBeUndefined();
	});

	it("缺该模型键返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({}), "zai", "glm-5.3"),
		).toBeUndefined();
	});

	it("provider 为 undefined 返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": 3 }), undefined, "glm-5.3"),
		).toBeUndefined();
	});

	it("id 为 undefined 返回 undefined", () => {
		expect(
			resolveReasoningTrimKeepLast(cfg({ "zai/glm-5.3": 3 }), "zai", undefined),
		).toBeUndefined();
	});

	it("config 缺 reasoningTrimByModel 键返回 undefined（读取侧非有限值静默）", () => {
		expect(
			resolveReasoningTrimKeepLast({} as ContextConfig, "zai", "glm-5.3"),
		).toBeUndefined();
	});
});

// ── 三层合并（真实 getContextConfig 路径） ──────────────

describe("getContextConfig 三层合并（reasoningTrimByModel 按键深合并）", () => {
	it("项目级追加：全局 zai/glm-5.3=3 + 项目 zai/glm-5.4=2 → 两键并存", () => {
		writeFileSync(
			globalSettingsPath,
			JSON.stringify({ context: { reasoningTrimByModel: { "zai/glm-5.3": 3 } } }),
			"utf-8",
		);
		mkdirSync(join(projectDir, ".pi"), { recursive: true });
		writeFileSync(
			join(projectDir, ".pi", "settings.json"),
			JSON.stringify({ context: { reasoningTrimByModel: { "zai/glm-5.4": 2 } } }),
			"utf-8",
		);

		const merged = getContextConfig(projectDir);
		expect(merged.reasoningTrimByModel).toEqual({
			"zai/glm-5.3": 3,
			"zai/glm-5.4": 2,
		});
		// spec「有效条目启用裁剪」联动：两键各自可解析出 K
		expect(resolveReasoningTrimKeepLast(merged, "zai", "glm-5.3")).toBe(3);
		expect(resolveReasoningTrimKeepLast(merged, "zai", "glm-5.4")).toBe(2);
	});

	it("项目级覆盖：项目 zai/glm-5.3=5 覆盖全局 3", () => {
		writeFileSync(
			globalSettingsPath,
			JSON.stringify({ context: { reasoningTrimByModel: { "zai/glm-5.3": 3 } } }),
			"utf-8",
		);
		mkdirSync(join(projectDir, ".pi"), { recursive: true });
		writeFileSync(
			join(projectDir, ".pi", "settings.json"),
			JSON.stringify({ context: { reasoningTrimByModel: { "zai/glm-5.3": 5 } } }),
			"utf-8",
		);

		const merged = getContextConfig(projectDir);
		expect(merged.reasoningTrimByModel).toEqual({ "zai/glm-5.3": 5 });
		expect(resolveReasoningTrimKeepLast(merged, "zai", "glm-5.3")).toBe(5);
	});

	it("无项目层时 = defaults + 全局层（向后兼容）", () => {
		writeFileSync(
			globalSettingsPath,
			JSON.stringify({
				context: {
					distillThreshold: 8000,
					reasoningTrimByModel: { "zai/glm-5.3": 3 },
				},
			}),
			"utf-8",
		);

		const merged = getContextConfig(projectDir);
		expect(merged.distillThreshold).toBe(8000);
		expect(merged.reasoningTrimByModel).toEqual({ "zai/glm-5.3": 3 });
	});

	it("全局 settings.json 缺失时 fail-safe 回退全 defaults，不抛错", () => {
		rmSync(globalSettingsPath, { force: true });

		const merged = getContextConfig(projectDir);
		expect(merged.distillThreshold).toBe(5000);
		expect(merged.reasoningTrimByModel).toEqual({});
	});

	// spec「配置契约（reasoningTrimByModel）」— Scenario：既有阈值键项目级覆盖生效
	it("既有阈值键项目级覆盖生效（distillThreshold 项目 7000 覆盖全局 5000）", () => {
		writeFileSync(globalSettingsPath, JSON.stringify({ context: { distillThreshold: 5000 } }), "utf-8");
		mkdirSync(join(projectDir, ".pi"), { recursive: true });
		writeFileSync(
			join(projectDir, ".pi", "settings.json"),
			JSON.stringify({ context: { distillThreshold: 7000 } }),
			"utf-8",
		);

		expect(getContextConfig(projectDir).distillThreshold).toBe(7000);
	});

	it("项目级无该键时回落全局值（distillThreshold = 5000）", () => {
		writeFileSync(globalSettingsPath, JSON.stringify({ context: { distillThreshold: 5000 } }), "utf-8");
		mkdirSync(join(projectDir, ".pi"), { recursive: true });
		writeFileSync(join(projectDir, ".pi", "settings.json"), JSON.stringify({ context: {} }), "utf-8");

		expect(getContextConfig(projectDir).distillThreshold).toBe(5000);
	});
});
