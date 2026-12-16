/**
 * collect.ts §3 扩展断言 — Thinking 类目（design.md D2）
 *
 * 独立成文件原因：tasks.md 3.1 指定的 collect-tools.test.ts 承载全部 §3
 * 断言后超 300 行硬阈值（shepherd 拦截），拆出本文件承载 Thinking 断言；
 * 断言语义不变，文件归属偏离已记 apply-log open_questions。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@earendil-works/pi-coding-agent", () => ({}));

import { collectData } from "../collect.js";
import type { PayloadMessage } from "../types-payload.js";
import { makeCtx, makePi } from "./helpers/collect-fixtures.js";

describe("collectData — Thinking 类目（§3 扩展）", () => {
	beforeEach(() => vi.clearAllMocks());

	const opts = (msgs: PayloadMessage[]) => ({
		payload: { messages: msgs },
		messages: msgs,
		agingSnapshot: new Map(),
		manuallyDeletedIds: new Set<string>(),
	});
	const thinkingCat = (r: NonNullable<ReturnType<typeof collectData>>) =>
		r.categories.find((c) => c.label === "Thinking")!;

	it("多条 assistant usage.reasoning 求和", () => {
		const msgs = [
			{ role: "user", content: "q" },
			{
				role: "assistant",
				content: "a1",
				usage: { input: 100, reasoning: 100 },
			},
			{ role: "user", content: "q2" },
			{
				role: "assistant",
				content: "a2",
				usage: { input: 200, reasoning: 250 },
			},
		];
		expect(
			thinkingCat(collectData(makePi(), makeCtx(), opts(msgs))!).value,
		).toBe(350);
	});

	it("reasoning null / 缺失按 0 计，正常值照常累加", () => {
		const msgs = [
			{
				role: "assistant",
				content: "a1",
				usage: { input: 100, reasoning: null },
			},
			{ role: "assistant", content: "a2", usage: { input: 100 } },
			{
				role: "assistant",
				content: "a3",
				usage: { input: 100, reasoning: 50 },
			},
		];
		expect(
			thinkingCat(collectData(makePi(), makeCtx(), opts(msgs))!).value,
		).toBe(50);
	});

	it("无 assistant 消息 → Thinking 为 0", () => {
		const msgs = [{ role: "user", content: "only user" }];
		expect(
			thinkingCat(collectData(makePi(), makeCtx(), opts(msgs))!).value,
		).toBe(0);
	});

	it("锚定可用帧 Thinking 取 usage.reasoning 精确值（200）", () => {
		const msgs = [
			{ role: "user", content: "q" },
			{
				role: "assistant",
				content: "a",
				usage: { input: 900, cacheRead: 150, cacheWrite: 60, reasoning: 200 },
			},
		];
		expect(
			thinkingCat(collectData(makePi(), makeCtx(), opts(msgs))!).value,
		).toBe(200);
	});

	it("形态：enterable false、无 children、位于 Messages 之后 Tools 之前", () => {
		const msgs = [
			{ role: "user", content: "q" },
			{
				role: "assistant",
				content: "a",
				usage: { input: 10, reasoning: 7 },
			},
		];
		const result = collectData(makePi(), makeCtx(), opts(msgs))!;
		const cat = thinkingCat(result);
		expect(cat.enterable).toBe(false);
		expect(cat.children).toEqual([]);
		const labels = result.categories.map((c) => c.label);
		expect(labels.indexOf("Thinking")).toBeGreaterThan(
			labels.indexOf("Messages"),
		);
		expect(labels.indexOf("Thinking")).toBeLessThan(labels.indexOf("Tools"));
	});
});
