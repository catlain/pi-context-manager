/**
 * context.ts 消息源盘上兜底（tasks.md 6.1，design.md D8 8.1）
 *
 * reload 后内存 lastMessages 初值为 []，/context 打开时回落
 * readCachedMessages(sessionId) 取上次 context 事件快照；内存有值
 * 不读盘。payload 路径（readCachedPayload）不变。
 *
 * cacheMockFactory 的 readCachedMessages 非 vi.fn，无法断言调用行为，
 * 本文件自写 mock 工厂（vi.fn 化三个 cache 函数）。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mockContainer = { add: vi.fn(), show: vi.fn(), requestRender: vi.fn() };

vi.mock("@earendil-works/pi-coding-agent", () => ({}));
vi.mock("@earendil-works/pi-tui", () => ({
	Container: vi.fn(() => mockContainer),
}));
vi.mock("../collect.js", () => ({ collectData: vi.fn() }));
vi.mock("../render.js", () => ({ renderContextPanel: vi.fn() }));
vi.mock("../cache.js", () => ({
	resolveSessionId: vi.fn(() => "sess-fallback"),
	readCachedPayload: vi.fn(() => null),
	readCachedMessages: vi.fn(() => [] as unknown[]),
}));

import { readCachedMessages, readCachedPayload } from "../cache.js";
import { collectData } from "../collect.js";
import registerContextCommand from "../context.js";

function makeRunCtx() {
	return {
		ui: { notify: vi.fn(), custom: vi.fn() },
		sessionManager: { getSessionId: () => "sess-1" },
	};
}

describe("context handler — 消息源盘上兜底（D8 8.1）", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(collectData).mockReturnValue(null);
	});

	/** 注册命令（pi/stateRef 手写，范式同 context-register.test.ts）→
	 *  取出 handler → 以运行时 ctx 调用 → 返回 collectData 的 opts 实参 */
	async function run(opts?: { cached?: unknown[] }) {
		if (opts?.cached)
			vi.mocked(readCachedMessages).mockReturnValueOnce(
				opts.cached as never,
			);
		const pi = { registerCommand: vi.fn() };
		const stateRef = {
			getLastContextMessages: vi.fn(() => [] as unknown[]),
			agingSnapshot: new Map(),
			manuallyDeletedIds: new Set<string>(),
			markManuallyDeleted: vi.fn(),
		};
		registerContextCommand(pi as never, stateRef as never);
		const handler = (
			vi.mocked(pi.registerCommand).mock.calls[0][1] as {
				handler: (a: unknown, c: unknown) => Promise<unknown>;
			}
		).handler;
		await handler({}, makeRunCtx());
		return vi.mocked(collectData).mock.calls[0][2] as {
			messages: unknown[];
			payload: unknown;
		};
	}

	it("内存为空时回落 readCachedMessages（盘上快照）", async () => {
		const cached = [{ role: "user", content: "cached snapshot" }];
		const opts = await run({ cached });
		expect(opts.messages).toBe(cached);
		expect(readCachedMessages).toHaveBeenCalledTimes(1);
	});

	it("内存有值时不读盘，直接用内存消息", async () => {
		const stateRef = {
			getLastContextMessages: vi.fn(() => [
				{ role: "user", content: "in-memory" },
			]),
			agingSnapshot: new Map(),
			manuallyDeletedIds: new Set<string>(),
			markManuallyDeleted: vi.fn(),
		};
		const pi = { registerCommand: vi.fn() };
		registerContextCommand(pi as never, stateRef as never);
		const handler = (
			vi.mocked(pi.registerCommand).mock.calls[0][1] as {
				handler: (a: unknown, c: unknown) => Promise<unknown>;
			}
		).handler;
		await handler({}, makeRunCtx());
		const opts = vi.mocked(collectData).mock.calls[0][2] as {
			messages: unknown[];
		};
		expect(opts.messages).toEqual([{ role: "user", content: "in-memory" }]);
		expect(readCachedMessages).not.toHaveBeenCalled();
	});

	it("内存与盘上均为空 → messages 为空数组（不崩）", async () => {
		const opts = await run();
		expect(opts.messages).toEqual([]);
		expect(readCachedMessages).toHaveBeenCalledTimes(1);
	});

	it("payload 路径不变：readCachedPayload 结果原样传入 collectData", async () => {
		const opts = await run();
		expect(readCachedPayload).toHaveBeenCalledTimes(1);
		expect("payload" in opts).toBe(true);
	});
});
