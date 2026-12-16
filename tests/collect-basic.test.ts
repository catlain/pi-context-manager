/**
 * collect.ts — 基础场景测试
 */

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { estimateTokens } from "@pi-atelier/shared-utils";
import type { PayloadMessage } from "../types-payload.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({}));

import { collectData } from "../collect.js";

function makePi(): ExtensionAPI {
	return {
		getAllTools: vi.fn(() => []),
		getActiveTools: vi.fn(() => []),
	} as unknown as ExtensionAPI;
}

function makeCtx(
	usage?: { tokens: number; contextWindow: number; percent: number } | null,
) {
	const u =
		usage === undefined
			? { tokens: 1000, contextWindow: 4000, percent: 25 }
			: usage;
	return {
		getContextUsage: vi.fn(() => u),
		getSystemPrompt: vi.fn(() => "default sys prompt"),
	} as Pick<ExtensionContext, "getContextUsage" | "getSystemPrompt">;
}

const emptyOpts = () => ({
	messages: [] as PayloadMessage[],
	payload: null,
	agingSnapshot: new Map<string, number>(),
	manuallyDeletedIds: new Set<string>(),
});

describe("collectData — 基础场景", () => {
	beforeEach(() => vi.clearAllMocks());

	it("getContextUsage 返回 null → 返回 null", () => {
		const result = collectData(makePi(), makeCtx(null), emptyOpts());
		expect(result).toBeNull();
	});

	it("getContextUsage 返回 undefined → 返回 null", () => {
		const ctx = makeCtx();
		ctx.getContextUsage = vi.fn(() => undefined);
		const result = collectData(makePi(), ctx, emptyOpts());
		expect(result).toBeNull();
	});

	it("无 payload → categories 空数组", () => {
		const result = collectData(makePi(), makeCtx(), emptyOpts());
		expect(result).toEqual({
			percent: 25,
			categories: [],
			totalActual: 1000,
			limit: 4000,
		});
	});

	it("有 payload 时生成分类", () => {
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: [] },
		});
		expect(result).not.toBeNull();
		expect(result!.categories.length).toBeGreaterThan(0);
		expect(result!.totalActual).toBe(1000);
		expect(result!.limit).toBe(4000);
	});

	it("payload.system 为字符串", () => {
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { system: "custom system prompt" },
		});
		const sysCat = result!.categories.find((c) => c.label === "System Prompt");
		expect(sysCat).toBeDefined();
		expect(sysCat!.value).toBeGreaterThan(0);
	});

	it("payload.system 为数组 — 提取 text blocks", () => {
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: {
				system: [
					{ type: "text", text: "block1" },
					{ type: "image" },
					{ type: "text", text: "block2" },
				],
			},
		});
		expect(
			result!.categories.find((c) => c.label === "System Prompt"),
		).toBeDefined();
	});

	it("payload.instructions 提取 system prompt", () => {
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { instructions: "instruct prompt" },
		});
		expect(
			result!.categories.find((c) => c.label === "System Prompt"),
		).toBeDefined();
	});

	it("messages 中 system/developer 角色提取", () => {
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: {
				messages: [
					{
						role: "developer",
						content: [{ type: "text", text: "dev prompt" }],
					},
				],
			},
		});
		expect(
			result!.categories.find((c) => c.label === "System Prompt"),
		).toBeDefined();
	});

	it("payload 为空 → extractSystem 返回空字符串，回退 getSystemPrompt", () => {
		const pi = makePi();
		const ctx = makeCtx();
		const result = collectData(pi, ctx, {
			...emptyOpts(),
			payload: {} as any,
		});
		expect(result).not.toBeNull();
	});

	it("user 消息 string content", () => {
		const pi = makePi();
		const msgs = [{ role: "user", content: "hello world" }];
		const result = collectData(pi, makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		expect(result).not.toBeNull();
	});

	it("user 消息 array content", () => {
		const pi = makePi();
		const msgs = [
			{
				role: "user",
				content: [
					{ type: "text", text: "part1" },
					{ type: "image" },
					{ type: "text", text: "part2" },
				],
			},
		];
		const result = collectData(pi, makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		expect(result).not.toBeNull();
	});

	it("user 消息空 content", () => {
		const pi = makePi();
		const msgs = [{ role: "user", content: "" }];
		const result = collectData(pi, makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		expect(result).not.toBeNull();
	});

	it("assistant 消息 string content", () => {
		const msgs = [{ role: "assistant", content: "assistant reply" }];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		expect(result).not.toBeNull();
	});
});

// ── §3 扩展断言：静态锚定（design.md D1） ────────────────────

describe("collectData — 静态锚定（§3 扩展）", () => {
	beforeEach(() => vi.clearAllMocks());

	const SYS =
		"You are a helpful assistant running in a test harness for anchoring.";
	const TOOLS = [{ name: "read_file" }, { name: "bash" }];
	const USER_TEXT = "hello there brave new anchored world";
	const FIRST_USAGE = {
		input: 900,
		output: 40,
		cacheRead: 150,
		cacheWrite: 60,
		reasoning: 200,
	};

	/** 锚定可用 fixture：[user, assistant(usage)]，payload 带 system+tools */
	function anchoredResult() {
		const msgs = [
			{ role: "user", content: USER_TEXT },
			{ role: "assistant", content: "first reply", usage: FIRST_USAGE },
		];
		return collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { system: SYS, tools: TOOLS, messages: msgs },
			messages: msgs,
		})!;
	}

	it("锚定可用：静态合计 == 反推值（首轮 prompt 侧 − 首轮消息估算），按估算比例分配", () => {
		const result = anchoredResult();
		const sysRaw = estimateTokens(SYS);
		const toolDefRaw = estimateTokens(JSON.stringify(TOOLS));
		// firstPromptTokens = input+cacheRead+cacheWrite = 1110
		const anchored = 900 + 150 + 60 - estimateTokens(USER_TEXT);

		const sysCat = result.categories.find((c) => c.label === "System Prompt")!;
		const toolCat = result.categories.find((c) => c.label === "System Tools")!;

		const expectSys = Math.round((anchored * sysRaw) / (sysRaw + toolDefRaw));
		expect(sysCat.value).toBe(expectSys);
		// 舍入差额并给 Tools（D1）：toolValue = anchored − sysValue，双舍入误差不落在 Tools 之外
		expect(toolCat.value).toBe(anchored - expectSys);
		expect(sysCat.value + toolCat.value).toBe(anchored);
	});

	it("会话增长（后续轮次 usage 更大）时静态类目保持首轮锚定值不变", () => {
		const frame1 = anchoredResult();
		const msgs2 = [
			{ role: "user", content: USER_TEXT },
			{ role: "assistant", content: "first reply", usage: FIRST_USAGE },
			{ role: "user", content: "second turn input grows the session" },
			{
				role: "assistant",
				content: "second reply",
				usage: { input: 5000, cacheRead: 400, cacheWrite: 100, reasoning: 800 },
			},
		];
		const frame2 = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { system: SYS, tools: TOOLS, messages: msgs2 },
			messages: msgs2,
		})!;

		const sys1 = frame1.categories.find((c) => c.label === "System Prompt")!;
		const tool1 = frame1.categories.find((c) => c.label === "System Tools")!;
		const sys2 = frame2.categories.find((c) => c.label === "System Prompt")!;
		const tool2 = frame2.categories.find((c) => c.label === "System Tools")!;

		// 锚定只取首条带 usage 的 assistant，会话增长不改变静态归因
		expect(sys2.value).toBe(sys1.value);
		expect(tool2.value).toBe(tool1.value);
	});

	it("无带 usage 的 assistant（旧版缓存）→ 回退原始估算", () => {
		const msgs = [
			{ role: "user", content: USER_TEXT },
			{ role: "assistant", content: "legacy reply without usage" },
		];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { system: SYS, tools: TOOLS, messages: msgs },
			messages: msgs,
		})!;
		const sysCat = result.categories.find((c) => c.label === "System Prompt")!;
		const toolCat = result.categories.find((c) => c.label === "System Tools")!;
		expect(sysCat.value).toBe(estimateTokens(SYS));
		expect(toolCat.value).toBe(estimateTokens(JSON.stringify(TOOLS)));
	});

	it("空 messages（锚定不可用）→ 回退原始估算", () => {
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { system: SYS, tools: TOOLS, messages: [] },
		})!;
		const sysCat = result.categories.find((c) => c.label === "System Prompt")!;
		const toolCat = result.categories.find((c) => c.label === "System Tools")!;
		expect(sysCat.value).toBe(estimateTokens(SYS));
		expect(toolCat.value).toBe(estimateTokens(JSON.stringify(TOOLS)));
	});
});
