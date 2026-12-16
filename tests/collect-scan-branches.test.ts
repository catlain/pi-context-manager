/**
 * collect-scan.ts 分支 fixture — §5 拆分后显形的既有覆盖空洞（tasks.md 5.7）
 *
 * 经 collectData 黑盒补两类消息形态，断言既有行为（以拆分前实现为准，
 * design.md D6/D7）：
 * ① assistant 数组 content 含 text 块（与 toolCall 块并存）——text 计入
 *   Assistant 子项与 msgRaw，toolCall 仍走 Tools 桶；
 * ② role 非 user/assistant/toolResult 的消息——developer 保持计 0（不进
 *   锚定减项）；custom 自 6.2 起（D8 8.2）计入估算与锚定减项，此处断言
 *   口径变化后的两侧行为（compactionSummary 完整归类见
 *   collect-injected.test.ts）。
 */

import { estimateTokens } from "@pi-atelier/shared-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({}));

import { collectData } from "../collect.js";
import type { PayloadMessage } from "../types-payload.js";
import { makeCtx, makePi } from "./helpers/collect-fixtures.js";

describe("collectData — collect-scan 分支 fixture（5.7）", () => {
	beforeEach(() => vi.clearAllMocks());

	const opts = (msgs: PayloadMessage[], payload: Record<string, unknown> = {}) => ({
		payload: { messages: msgs, ...payload },
		messages: msgs,
		agingSnapshot: new Map(),
		manuallyDeletedIds: new Set<string>(),
	});
	const catValue = (
		r: NonNullable<ReturnType<typeof collectData>>,
		label: string,
	) => r.categories.find((c) => c.label === label)!.value;
	const catSum = (r: NonNullable<ReturnType<typeof collectData>>) =>
		r.categories.reduce((s, c) => s + c.value, 0);

	// ---- ① assistant 数组 content：text 块与 toolCall 块并存 ----
	const TEXT = "assistant explanation text beside the tool call";
	const TC = {
		type: "toolCall",
		id: "tc-b",
		name: "search",
		arguments: { query: "branch fixture query" },
	};
	const RESULT = "plain tool result text";
	const USER = "user question for branch fixture";

	function mixedFixture() {
		const msgs: PayloadMessage[] = [
			{ role: "user", content: USER },
			{
				role: "assistant",
				content: [{ type: "text", text: TEXT }, TC],
				usage: { input: 5000, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
			},
			{
				role: "toolResult",
				toolName: "search",
				toolCallId: "tc-b",
				content: [{ type: "text", text: RESULT }],
			},
		];
		return collectData(makePi(), makeCtx(), {
			...opts(msgs),
			payload: { system: "system prompt", tools: [{ name: "search" }], messages: msgs },
			messages: msgs,
		})!;
	}

	it("① text 块计入 msgRaw（Messages 类目），toolCall 块不计入", () => {
		const r = mixedFixture();
		expect(catValue(r, "Messages")).toBe(
			estimateTokens(USER) + estimateTokens(TEXT),
		);
	});

	it("① text 计入 Assistant 子项 value / 记录 callTokens / lines，summary 取 text 首行", () => {
		const r = mixedFixture();
		const asst = r.categories
			.find((c) => c.label === "Messages")!
			.children.find((ch) => ch.label === "Assistant")!;
		expect(asst.value).toBe(estimateTokens(TEXT));
		expect(asst.records[0].callTokens).toBe(estimateTokens(TEXT));
		expect(asst.records[0].summary).toBe(TEXT.slice(0, 60));
		expect(asst.records[0].lines).toEqual([TEXT]);
	});

	it("① text 不计入 Tools 类目（Tools 仍为 callRaw + resultRaw）", () => {
		const r = mixedFixture();
		const callEst = estimateTokens(JSON.stringify(TC));
		const resultEst = estimateTokens(RESULT);
		expect(catValue(r, "Tools")).toBe(callEst + resultEst);
		const search = r.categories
			.find((c) => c.label === "Tools")!
			.children.find((ch) => ch.label === "search")!;
		expect(search.callTokens).toBe(callEst);
		expect(search.resultTokens).toBe(resultEst);
	});

	it("① 守恒：Σ各类目 value == totalActual（锚定帧）", () => {
		const r = mixedFixture();
		expect(catSum(r)).toBe(r.totalActual);
	});

	// ---- ② role 非 user/assistant/toolResult（developer / custom）----
	const ANCHOR_INPUT = 9000;
	const DEV_TEXT = "hidden developer instruction text";
	const CUSTOM_TEXT = "custom role block";

	function otherRoleFixture(...extras: PayloadMessage[]) {
		const msgs: PayloadMessage[] = [
			{ role: "user", content: USER },
			{
				role: "assistant",
				content: "answer text for anchor",
				usage: { input: ANCHOR_INPUT, cacheRead: 0, cacheWrite: 0, reasoning: 40 },
			},
		];
		msgs.unshift(...extras);
		// payload 显式提供 system：短路 extractSystemFromPayload 的 messages 回扫
		//（否则 developer 消息会被静态提取为 system prompt——那是 collect-payload
		// 的既有行为，不是本文件断言的 scan 分支），确保静态侧两组恒同
		return collectData(makePi(), makeCtx(), opts(msgs, { system: "static sys" }))!;
	}

	it("② developer 不计入各类目（与基线组类目 value 逐一相等）且不产生记录", () => {
		const base = otherRoleFixture();
		const extra = otherRoleFixture({ role: "developer", content: DEV_TEXT });
		expect(extra.categories.map((c) => c.value)).toEqual(
			base.categories.map((c) => c.value),
		);
		const msgChildren = (r: NonNullable<ReturnType<typeof collectData>>) =>
			r.categories.find((c) => c.label === "Messages")!.children;
		for (let i = 0; i < msgChildren(base).length; i++)
			expect(msgChildren(extra)[i].records).toHaveLength(
				msgChildren(base)[i].records.length,
			);
	});

	it("② developer 在锚定减项中计 0：锚定静态合计 = input − 前置 user 估算", () => {
		const r = otherRoleFixture({ role: "developer", content: DEV_TEXT });
		// System Prompt.value + System Tools.value = anchored = input − Σsizes[锚定前]；
		// developer sizes 计 0，仅前置 user 估算进减项
		expect(catValue(r, "System Prompt") + catValue(r, "System Tools")).toBe(
			ANCHOR_INPUT - estimateTokens(USER),
		);
	});

	it("② custom 计入锚定减项（D8 8.2 口径更新）：静态合计 = input − user − custom 估算", () => {
		const r = otherRoleFixture({
			role: "custom",
			content: [{ type: "text", text: CUSTOM_TEXT }],
		});
		// custom 估算进 sizes（锚定减项），静态侧不再被注入消息撑高
		expect(catValue(r, "System Prompt") + catValue(r, "System Tools")).toBe(
			ANCHOR_INPUT - estimateTokens(USER) - estimateTokens(CUSTOM_TEXT),
		);
		// Custom 子项 value 与记录摘要（fixture 无 customType → 防御值 unknown）
		const custom = r.categories
			.find((c) => c.label === "Messages")!
			.children.find((ch) => ch.label === "Custom")!;
		expect(custom.value).toBe(estimateTokens(CUSTOM_TEXT));
		expect(custom.records).toHaveLength(1);
		expect(custom.records[0].summary).toBe("unknown");
	});

	it("② Thinking 只取 assistant reasoning（developer/custom 无 usage 不参与求和）", () => {
		const r = otherRoleFixture(
			{ role: "developer", content: DEV_TEXT },
			{ role: "custom", content: [{ type: "text", text: CUSTOM_TEXT }] },
		);
		expect(catValue(r, "Thinking")).toBe(40);
	});
});
