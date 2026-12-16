/**
 * collect.ts §3 扩展断言 — 子项与记录级原始估算口径（design.md D4/D6）
 *
 * 独立成文件原因：tasks.md 3.1 指定的 collect-tools.test.ts 承载全部 §3
 * 断言后超 300 行硬阈值（shepherd 拦截），拆出本文件承载口径断言；
 * 断言语义不变，文件归属偏离已记 apply-log open_questions。
 */

import { estimateTokens } from "@pi-atelier/shared-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({}));

import { collectData } from "../collect.js";
import { makeCtx, makePi } from "./helpers/collect-fixtures.js";

describe("collectData — 子项与记录级原始估算口径（§3 扩展）", () => {
	beforeEach(() => vi.clearAllMocks());

	const TOOL_DEF = [{ name: "search" }];
	const TC_BLOCK = {
		type: "toolCall",
		id: "tc-x",
		name: "search",
		arguments: { query: "how do tokens work in this panel", limit: 3 },
	};
	const RESULT_TEXT = "plain tool result text for estimation";
	const USER_TEXT = "user question text for raw estimate";
	const SYS = "system prompt text for raw estimate check";

	/** 锚定可用（usage input=5000 ≫ 原始估算）的工具帧 fixture */
	function rawFixture() {
		const msgs = [
			{ role: "user", content: USER_TEXT },
			{
				role: "assistant",
				content: [TC_BLOCK],
				usage: { input: 5000, cacheRead: 0, cacheWrite: 0, reasoning: 100 },
			},
			{
				role: "toolResult",
				toolName: "search",
				toolCallId: "tc-x",
				content: [{ type: "text", text: RESULT_TEXT }],
			},
		];
		return collectData(makePi(), makeCtx(), {
			payload: { system: SYS, tools: TOOL_DEF, messages: msgs },
			messages: msgs,
			agingSnapshot: new Map(),
			manuallyDeletedIds: new Set(),
		})!;
	}

	it("逐工具子项与记录级 callTokens/resultTokens 为原始估算（不乘系数）", () => {
		const result = rawFixture();
		const callEst = estimateTokens(JSON.stringify(TC_BLOCK));
		const resultEst = estimateTokens(RESULT_TEXT);
		const toolsCat = result.categories.find((c) => c.label === "Tools")!;
		const search = toolsCat.children[0];
		expect(search.callTokens).toBe(callEst);
		expect(search.resultTokens).toBe(resultEst);
		expect(search.value).toBe(callEst + resultEst);
		expect(search.records[0].callTokens).toBe(callEst);
		expect(search.records[0].resultTokens).toBe(resultEst);
		expect(toolsCat.value).toBe(callEst + resultEst);
	});

	it("System Prompt Full content 子项与记录保持原始估算，不跟随锚定值", () => {
		const result = rawFixture();
		const sysRaw = estimateTokens(SYS);
		const sysCat = result.categories.find((c) => c.label === "System Prompt")!;
		// 锚定确实生效（类目行 ≠ 原始估算），证实下钻与类目行口径分离
		expect(sysCat.value).not.toBe(sysRaw);
		const full = sysCat.children.find((ch) => ch.label === "Full content")!;
		expect(full.value).toBe(sysRaw);
		expect(full.records[0].callTokens).toBe(sysRaw);
	});

	it("System Tools 定义子项保持原始估算（null,2 缩进序列化）", () => {
		const result = rawFixture();
		const defEst = estimateTokens(JSON.stringify(TOOL_DEF[0], null, 2));
		const sysTools = result.categories.find(
			(c) => c.label === "System Tools",
		)!;
		expect(sysTools.children[0].value).toBe(defEst);
		expect(sysTools.children[0].records[0].callTokens).toBe(defEst);
	});

	it("User 记录级 callTokens 为原始估算", () => {
		const result = rawFixture();
		const msgCat = result.categories.find((c) => c.label === "Messages")!;
		const user = msgCat.children.find((ch) => ch.label === "User")!;
		expect(user.records[0].callTokens).toBe(estimateTokens(USER_TEXT));
	});
});
