/**
 * processor 对非文本 content block（image）的保留测试
 *
 * 背景：pi 的 read 工具读图时产出 [{type:"text"},{type:"image"}]。
 * 处理器此前只取 text 拼接、返回类型也收窄为纯文本，导致 image block 在
 * 「文本 + 图片」混合结果里被静默丢弃——所有读图场景（截图、设计稿、vision）
 * 在处理器开启时都看不到图。本文件锁定修复后的行为。
 */
import { describe, expect, it, vi } from "vitest";
import { registerToolResultProcessor } from "../tool-result-processor.js";

function createMockPi() {
	const handlers: Array<{
		event: string;
		handler: (event: any, ctx: any) => any;
	}> = [];
	const pi = {
		on: vi.fn((event: string, handler: (event: any, ctx: any) => any) => {
			handlers.push({ event, handler });
		}),
		events: { emit: vi.fn() },
	};

	function triggerToolResult(event: any): any {
		const trHandler = handlers.find((h) => h.event === "tool_result");
		if (!trHandler) throw new Error("tool_result handler not registered");
		return trHandler.handler(event, {});
	}

	return { pi, triggerToolResult };
}

const PNG = "iVBORw0KGgoAAAANSUhEUg==";
const imageBlock = { type: "image", data: PNG, mimeType: "image/png" } as const;

describe("processor 非文本 block 保留", () => {
	it("read 图片：文本+图片混合结果（小结果路径），图片 block 原样保留", () => {
		const { pi, triggerToolResult } = createMockPi();
		registerToolResultProcessor(pi as any, { distillThreshold: 4000 });

		const result = triggerToolResult({
			toolName: "read",
			content: [
				{ type: "text", text: "Read image file [image/png]" },
				imageBlock,
			],
			input: { path: "/some/image.png" },
			isError: false,
			details: undefined,
		});

		expect(result).not.toBeUndefined();
		expect(result.content.find((b: any) => b.type === "image")).toEqual({
			type: "image",
			data: PNG,
			mimeType: "image/png",
		});
		expect(result.content.find((b: any) => b.type === "text").text).toContain(
			"Read image file",
		);
	});

	it("read 图片：大结果路径（图片+超长文本），图片同样保留", () => {
		const { pi, triggerToolResult } = createMockPi();
		registerToolResultProcessor(pi as any, { distillThreshold: 500 });

		const result = triggerToolResult({
			toolName: "read",
			content: [{ type: "text", text: "X".repeat(3000) }, imageBlock],
			input: { path: "/some/big-image.png" },
			isError: false,
			details: undefined,
		});

		expect(result).not.toBeUndefined();
		expect(result.content[0].text).toContain("[processed]");
		expect(result.content.find((b: any) => b.type === "image")).toEqual({
			type: "image",
			data: PNG,
			mimeType: "image/png",
		});
	});

	it("纯图片（无文本）仍走跳过路径，返回 undefined 不接管", () => {
		const { pi, triggerToolResult } = createMockPi();
		registerToolResultProcessor(pi as any, { distillThreshold: 4000 });

		const result = triggerToolResult({
			toolName: "read",
			content: [imageBlock],
			input: { path: "/some/only-image.png" },
			isError: false,
			details: undefined,
		});

		expect(result).toBeUndefined();
	});
});
