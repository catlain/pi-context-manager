/**
 * compactionSummary / custom 消息归类（tasks.md 6.4，design.md D8 8.2/8.3）
 *
 * 6.2 起 scanMessages 识别两类此前计 0 的消息：
 * ① compactionSummary — 文本取 summary 字段，估算计入 Summaries 子项
 *    （sumMsgs）与 sizes[i]（锚定减项）；
 * ② custom — content（string 或 text 块数组）估算计入 Custom 子项
 *    （customMsgs）与 sizes[i]，记录摘要显示 customType（缺失按 unknown）。
 * 另断言：压缩后静态锚定不被摘要撑高（减项含摘要估算）、两类消息并存
 * 时守恒仍成立、User/Assistant/Tools 类目不受影响。
 */

import { estimateTokens } from "@pi-atelier/shared-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({}));

import { collectData } from "../collect.js";
import type { PayloadContentBlock, PayloadMessage } from "../types-payload.js";
import { makeCtx, makePi } from "./helpers/collect-fixtures.js";

describe("collectData — compactionSummary / custom 归类（D8 8.2/8.3）", () => {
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
	const child = (
		r: NonNullable<ReturnType<typeof collectData>>,
		label: string,
		childLabel: string,
	) =>
		r.categories
			.find((c) => c.label === label)!
			.children.find((ch) => ch.label === childLabel)!;

	const SUMMARY_TEXT = "compaction summary of earlier conversation history";
	const INJECT_TEXT = "shepherd injected policy note";
	const USER = "user question after compaction";
	const ASST_TEXT = "answer text after compaction";
	const ANCHOR_INPUT = 9000;

	/** 压缩后典型帧：compactionSummary 在锚定 assistant 之前 */
	function compactedFixture() {
		const msgs: PayloadMessage[] = [
			{
				role: "compactionSummary",
				summary: SUMMARY_TEXT,
				tokensBefore: 120000,
				timestamp: 1700000000000,
			},
			{ role: "user", content: USER },
			{
				role: "assistant",
				content: ASST_TEXT,
				usage: { input: ANCHOR_INPUT, cacheRead: 0, cacheWrite: 0, reasoning: 30 },
			},
		];
		// payload 显式 system：短路静态提取，锚定数值只由减项决定
		return collectData(makePi(), makeCtx(), opts(msgs, { system: "static sys" }))!;
	}

	function customFixture(
		content: string | PayloadContentBlock[],
		customType?: string,
	) {
		const msgs: PayloadMessage[] = [
			{ role: "user", content: USER },
			{
				role: "assistant",
				content: ASST_TEXT,
				usage: { input: ANCHOR_INPUT, cacheRead: 0, cacheWrite: 0, reasoning: 30 },
			},
		];
		msgs.unshift(
			customType
				? { role: "custom", customType, content, timestamp: 1700000000001 }
				: { role: "custom", content, timestamp: 1700000000001 },
		);
		return collectData(makePi(), makeCtx(), opts(msgs, { system: "static sys" }))!;
	}

	it("① compactionSummary 估算计入 Summaries 子项（文本取 summary 字段）", () => {
		const r = compactedFixture();
		expect(child(r, "Messages", "Summaries").value).toBe(
			estimateTokens(SUMMARY_TEXT),
		);
		// Messages 类目 value = 子项求和（User + Assistant + Summaries）
		expect(catValue(r, "Messages")).toBe(
			estimateTokens(USER) +
				estimateTokens(ASST_TEXT) +
				estimateTokens(SUMMARY_TEXT),
		);
	});

	it("① Summaries 记录：首行摘要 / callTokens / lines，enterable 随记录激活", () => {
		const r = compactedFixture();
		const sum = child(r, "Messages", "Summaries");
		expect(sum.enterable).toBe(true);
		expect(sum.records[0].callTokens).toBe(estimateTokens(SUMMARY_TEXT));
		expect(sum.records[0].summary).toBe(SUMMARY_TEXT.slice(0, 60));
		expect(sum.records[0].lines).toEqual([SUMMARY_TEXT]);
	});

	it("① custom string content 计入 Custom 子项，记录摘要显示 customType", () => {
		const r = customFixture(INJECT_TEXT, "shepherd-rule");
		const custom = child(r, "Messages", "Custom");
		expect(custom.value).toBe(estimateTokens(INJECT_TEXT));
		expect(custom.enterable).toBe(true);
		expect(custom.records[0].summary).toBe("shepherd-rule");
		expect(custom.records[0].callTokens).toBe(estimateTokens(INJECT_TEXT));
		expect(custom.records[0].lines).toEqual([INJECT_TEXT]);
	});

	it("① custom 数组 content（text 块）与 string 同口径", () => {
		const r = customFixture([{ type: "text", text: INJECT_TEXT }], "shepherd-rule");
		const custom = child(r, "Messages", "Custom");
		expect(custom.value).toBe(estimateTokens(INJECT_TEXT));
		expect(custom.records[0].lines).toEqual([INJECT_TEXT]);
	});

	it("① custom content 空串 → tokens 0、记录仍在（summary = customType）", () => {
		const r = customFixture("", "shepherd-rule");
		const custom = child(r, "Messages", "Custom");
		expect(custom.value).toBe(0);
		expect(custom.records).toHaveLength(1);
		expect(custom.records[0].summary).toBe("shepherd-rule");
	});

	it("② 锚定回归：压缩摘要进减项，静态锚定不被撑高（D8 8.2）", () => {
		const r = compactedFixture();
		// anchored = input − Σsizes[锚定前] = input − summary 估算 − user 估算；
		// 旧口径（摘要计 0）下静态侧会被多算 estimateTokens(SUMMARY_TEXT)
		expect(catValue(r, "System Prompt") + catValue(r, "System Tools")).toBe(
			ANCHOR_INPUT - estimateTokens(USER) - estimateTokens(SUMMARY_TEXT),
		);
	});

	it("③ 守恒：compactionSummary 与 custom 并存帧 Σcats == totalActual", () => {
		const msgs: PayloadMessage[] = [
			{
				role: "compactionSummary",
				summary: SUMMARY_TEXT,
				tokensBefore: 120000,
				timestamp: 1700000000000,
			},
			{ role: "custom", customType: "shepherd-rule", content: INJECT_TEXT, timestamp: 1700000000001 },
			{ role: "user", content: USER },
			{
				role: "assistant",
				content: ASST_TEXT,
				usage: { input: ANCHOR_INPUT, cacheRead: 0, cacheWrite: 0, reasoning: 30 },
			},
		];
		const r = collectData(makePi(), makeCtx(), opts(msgs, { system: "static sys" }))!;
		expect(catSum(r)).toBe(r.totalActual);
	});

	it("④ User/Assistant/Tools 类目不受两类消息影响", () => {
		const r = compactedFixture();
		expect(child(r, "Messages", "User").value).toBe(estimateTokens(USER));
		expect(child(r, "Messages", "Assistant").value).toBe(estimateTokens(ASST_TEXT));
		expect(catValue(r, "Tools")).toBe(0);
		expect(catValue(r, "Thinking")).toBe(30);
	});
});
