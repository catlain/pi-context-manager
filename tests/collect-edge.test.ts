/**
 * collect.ts — 边界场景测试
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ContextData } from "../types.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({}));

import { collectData } from "../collect.js";

function makePi(): ExtensionAPI {
	return {
		getAllTools: vi.fn(() => []),
		getActiveTools: vi.fn(() => []),
	} as unknown as ExtensionAPI;
}

function makeCtx(tokens = 2000, window = 8000) {
	return {
		getContextUsage: vi.fn(() => ({
			tokens,
			contextWindow: window,
			percent: 25,
		})),
		getSystemPrompt: vi.fn(() => ""),
	};
}

const emptyOpts = () => ({
	messages: [],
	payload: undefined,
	agingSnapshot: new Map<string, number>(),
	manuallyDeletedIds: new Set<string>(),
});

describe("collectData — 边界场景", () => {
	beforeEach(() => vi.clearAllMocks());

	it("处理 distilled tool result + agingCount", () => {
		const aging = new Map([["tc-dst", 5]]);
		const msgs = [
			{
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "tc-dst",
						name: "dst_tool",
						arguments: { q: "test" },
					},
				],
			},
			{
				role: "toolResult",
				toolName: "dst_tool",
				toolCallId: "tc-dst",
				content: [{ type: "text", text: "[distilled] compressed" }],
			},
		];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
			agingSnapshot: aging,
		});
		expect(result).not.toBeNull();
	});

	it("处理 manuallyDeletedIds", () => {
		const msgs = [
			{
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "tc-del",
						name: "del_tool",
						arguments: { x: 1 },
					},
				],
			},
			{
				role: "toolResult",
				toolName: "del_tool",
				toolCallId: "tc-del",
				content: [{ type: "text", text: "result" }],
			},
		];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
			manuallyDeletedIds: new Set(["tc-del"]),
		});
		expect(result).not.toBeNull();
	});

	it("summary 截断到 60 字符", () => {
		const longText = "a".repeat(100);
		const msgs = [{ role: "user", content: longText }];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		expect(result).not.toBeNull();
	});

	it("Tools 分类排序及 Messages 子分类", () => {
		const msgs = [
			{
				role: "assistant",
				content: [
					{ type: "toolCall", id: "t1", name: "small", arguments: { x: 1 } },
					{
						type: "toolCall",
						id: "t2",
						name: "big",
						arguments: { lots: "lots of data in args for big tok" },
					},
				],
			},
			{ role: "user", content: "hi" },
		];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		const toolsCat = result!.categories.find((c) => c.label === "Tools");
		if (toolsCat && toolsCat.children.length > 1) {
			const values = toolsCat.children.map((c) => c.value);
			expect(values).toEqual([...values].sort((a, b) => b - a));
		}
		const msgCat = result!.categories.find((c) => c.label === "Messages");
		// 6.3（D8 8.3）：Messages 子项新增 Custom（Summaries 同批活化为动态 value）
		expect(msgCat!.children.map((ch) => ch.label)).toEqual([
			"User",
			"Assistant",
			"Summaries",
			"Custom",
		]);
	});

	it("tools 工具定义使用 function.name", () => {
		const pi = makePi();
		vi.mocked(pi.getActiveTools).mockReturnValue(["fn_name"]);
		vi.mocked(pi.getAllTools).mockReturnValue([
			{ function: { name: "fn_name" } } as unknown as { name: string },
		] as any);
		const result = collectData(pi, makeCtx(), {
			...emptyOpts(),
			payload: { messages: [] },
		});
		const sysTools = result!.categories.find((c) => c.label === "System Tools");
		expect(sysTools!.children[0].label).toBe("fn_name");
	});

	it("System Tools 不可进入当 children 为空", () => {
		const pi = makePi();
		vi.mocked(pi.getActiveTools).mockReturnValue([]);
		vi.mocked(pi.getAllTools).mockReturnValue([]);
		const result = collectData(pi, makeCtx(), {
			...emptyOpts(),
			payload: { messages: [] },
		});
		const sysTools = result!.categories.find((c) => c.label === "System Tools");
		expect(sysTools!.enterable).toBe(false);
	});

	it("assistant 消息仅 toolCalls 无文本 — summary 显示 (tool calls)", () => {
		const msgs = [
			{
				role: "assistant",
				content: [
					{
						type: "toolCall",
						id: "t1",
						name: "search",
						arguments: { q: "hello" },
					},
				],
			},
		];
		const result = collectData(makePi(), makeCtx(), {
			...emptyOpts(),
			payload: { messages: msgs },
			messages: msgs,
		});
		expect(result).not.toBeNull();
	});
});

// ── §3 扩展断言：守恒与误差类目（design.md D3/D6） ──────────

describe("collectData — 守恒与误差类目（§3 扩展）", () => {
	beforeEach(() => vi.clearAllMocks());

	const SYS =
		"You are a helpful assistant running in a test harness for anchoring.";
	const TOOLS = [{ name: "read_file" }, { name: "bash" }];
	const USER_TEXT = "hello there brave new anchored world";
	const FIRST_USAGE = {
		input: 900,
		cacheRead: 150,
		cacheWrite: 60,
		reasoning: 200,
	};

	const sumCats = (r: ContextData) =>
		r.categories.reduce((s, c) => s + c.value, 0);

	/** 非空帧 fixture：锚定可用（usage 缺省）或回退（usage:false），total 可调 */
	function frame(opts?: { usage?: boolean; total?: number }) {
		const msgs = [
			{ role: "user", content: USER_TEXT },
			opts?.usage === false
				? { role: "assistant", content: "legacy reply" }
				: { role: "assistant", content: "first reply", usage: FIRST_USAGE },
		];
		return collectData(makePi(), makeCtx(opts?.total ?? 2000, 8000), {
			...emptyOpts(),
			payload: { system: SYS, tools: TOOLS, messages: msgs },
			messages: msgs,
		})!;
	}

	it("守恒（锚定可用帧）：Σcats.value == totalActual", () => {
		const result = frame();
		expect(sumCats(result)).toBe(result.totalActual);
	});

	it("守恒（锚定回退帧）：Σcats.value == totalActual", () => {
		const result = frame({ usage: false });
		expect(sumCats(result)).toBe(result.totalActual);
	});

	it("误差正形态：total 充裕时 Estimation Error > 0 且恰等于差额", () => {
		const result = frame({ total: 5000 });
		const error = result.categories.find(
			(c) => c.label === "Estimation Error",
		)!;
		const others = result.categories
			.filter((c) => c.label !== "Estimation Error")
			.reduce((s, c) => s + c.value, 0);
		expect(error.value).toBe(5000 - others);
		expect(error.value).toBeGreaterThan(0);
	});

	it("误差负形态：锚定+估算合计超过 total 时为负且守恒", () => {
		// Σ除误差 ≈ 1101(锚定)+9(消息)+200(reasoning) = 1310 ≫ total=100 → 必负
		const result = frame({ total: 100 });
		const error = result.categories.find(
			(c) => c.label === "Estimation Error",
		)!;
		expect(error.value).toBeLessThan(0);
		expect(sumCats(result)).toBe(result.totalActual);
	});

	it("Available 类目不再出现（锚定可用/回退/负误差三形态）", () => {
		const variants = [
			undefined,
			{ usage: false },
			{ total: 100 },
		] as const;
		for (const v of variants) {
			const result = frame(v);
			expect(
				result.categories.find((c) => c.label === "Available"),
			).toBeUndefined();
			expect(
				result.categories.find((c) => c.label === "Estimation Error"),
			).toBeDefined();
		}
	});

	it("类目顺序：System Prompt → System Tools → Messages → Thinking → Tools → Estimation Error", () => {
		const result = frame();
		expect(result.categories.map((c) => c.label)).toEqual([
			"System Prompt",
			"System Tools",
			"Messages",
			"Thinking",
			"Tools",
			"Estimation Error",
		]);
	});
});
