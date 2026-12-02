/**
 * retentionReset 消费端测试（design D3/D4，任务 2.4）
 *
 * 覆盖：
 * - 纯函数 consumeRetentionReset：全部消费 / 不存在键 no-op / 未知形态跳过 / 混合
 * - handleContextEvent 集成：loadManifest 恢复 retentionReset → aging 主循环前清零
 *   （消费轮 count=1 保留，若不清零会达阈值被淘汰）→ 消费即清 → 后续轮正常到期
 * - 同进程刷新（归档门 smell 复审 C1 修复）用例见 retention-reset-inprocess.test.ts：
 *   loadManifest 只在 sid 变化时触发一次，smart-compact 同进程压缩写入的 retentionReset 靶每轮
 *   readRetentionReset（manifest-fields.ts）增量并入 → 次轮消费
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
// ⚠ helper 必须在静态 import 被测模块之前（handle-context 加载触发 mock 工厂）
import {
	agingMockState,
	cacheMockFactory,
	contextConfigMockFactory,
	distillHelpersMockFactory,
	mkPi,
	mkState,
	hintsMockFactory,
	manifestStoreMockFactory,
	truncatorMockFactory,
} from "./aging-test-helpers.js";
import { type ContextState, handleContextEvent } from "../handle-context.js";
import { consumeRetentionReset } from "../retention-reset.js";
import { loadManifest, saveManifest } from "../manifest-store.js";
import { readRetentionReset } from "../manifest-fields.js";

vi.mock("../cache.js", () => cacheMockFactory());
vi.mock("../context-config.js", () => contextConfigMockFactory());
vi.mock("../hints.js", () => hintsMockFactory());
vi.mock("../manifest-store.js", () => manifestStoreMockFactory());
vi.mock("../distill-helpers.js", (o) => distillHelpersMockFactory(o));
vi.mock("../toolcall-args-truncator.js", () => truncatorMockFactory());
vi.mock("../manifest-fields.js", () => ({ readRetentionReset: vi.fn(() => []) }));

const mockLoadManifest = vi.mocked(loadManifest);
const mockSaveManifest = vi.mocked(saveManifest);
const mockReadRetentionReset = vi.mocked(readRetentionReset);

// ── helpers（同 handle-context-manifest.test.ts 形态） ──
function mkMsg(tcId: string, text: string): any[] {
	return [
		{
			role: "assistant",
			content: [{ type: "toolCall", id: tcId, name: "bash", arguments: {} }],
		},
		{
			role: "toolResult",
			toolCallId: tcId,
			toolName: "bash",
			content: [{ type: "text", text }],
		},
	];
}
function remaining(msgs: any[]): string[] {
	return msgs
		.filter((m: any) => m.role === "toolResult")
		.map((m: any) => m.toolCallId);
}
function trigger(state: ContextState, msgs: any[], pi: any, ctx?: any) {
	handleContextEvent({ messages: msgs }, ctx ?? {}, state, pi);
}
/** saveManifest 最后一次调用的 opts（断言 retentionReset 用） */
function lastSaveOpts(): any {
	return mockSaveManifest.mock.calls.at(-1)?.[1];
}

beforeEach(() => {
	agingMockState.config = {
		distillThreshold: 100,
		agingThreshold: 3,
		processorThreshold: 0,
	};
	agingMockState.tokensFn = (t) => Math.ceil(t.length / 4);
	mockLoadManifest.mockReset();
	mockSaveManifest.mockReset();
	mockLoadManifest.mockImplementation(() => {});
	mockReadRetentionReset.mockReset();
	mockReadRetentionReset.mockReturnValue([]);
});

// ═══════════════════════════════════════════
// 1. 纯函数 consumeRetentionReset
// ═══════════════════════════════════════════
describe("consumeRetentionReset 纯函数", () => {
	it("全部条目消费：tracker 清零，返回空数组", () => {
		const tracker = new Map<string, number>([
			["t1", 3],
			["t2", 2],
		]);
		const unconsumed = consumeRetentionReset(["t1", "t2"], tracker);
		expect(unconsumed).toEqual([]);
		expect(tracker.has("t1")).toBe(false);
		expect(tracker.has("t2")).toBe(false);
		expect(tracker.size).toBe(0);
	});

	it("不存在的 tcId：Map.delete no-op，不报错", () => {
		const tracker = new Map<string, number>([["t1", 1]]);
		const unconsumed = consumeRetentionReset(["t1", "ghost"], tracker);
		expect(unconsumed).toEqual([]);
		expect(tracker.has("t1")).toBe(false);
	});

	it("非字符串条目（未知形态）：跳过不抛错", () => {
		const tracker = new Map<string, number>();
		const unconsumed = consumeRetentionReset([1, {}, null] as any, tracker);
		expect(unconsumed).toEqual([]);
		expect(tracker.size).toBe(0);
	});

	it("混合条目：字符串删除、非字符串跳过", () => {
		const tracker = new Map<string, number>([
			["t1", 5],
			["t2", 5],
		]);
		const unconsumed = consumeRetentionReset(["t1", 42, "t2"] as any, tracker);
		expect(unconsumed).toEqual([]);
		expect(tracker.has("t1")).toBe(false);
		expect(tracker.has("t2")).toBe(false);
	});
});

// ═══════════════════════════════════════════
// 2. handleContextEvent 集成：消费生命周期
// ═══════════════════════════════════════════
describe("handleContextEvent 集成：retentionReset 消费", () => {
	it("loadManifest 恢复 retentionReset → 循环前清零：达到阈值的保留集不再淘汰", () => {
		const state = mkState();
		const pi = mkPi();
		// smart-compact 写端场景：manifest 里 retentionReset=[t1,t2] + agingCounts 预置
		// t1 预置 2（阈值 3，不清零则本轮 count=3 直接淘汰）
		mockLoadManifest.mockImplementation((_sid: string, sets: any) => {
			sets.retentionReset.add("t1");
			sets.retentionReset.add("t2");
			sets.agingTracker.set("t1", 2);
			sets.agingTracker.set("t2", 2);
		});

		const ctx = { sessionManager: { getSessionId: () => "sess-1" } };
		// 视图只含 t1 + 新条目；t2 不在视图（消费须照常清零、no-op 无副作用）
		const msgs = [...mkMsg("t1", "hi"), ...mkMsg("tc-alive", "alive")];
		trigger(state, msgs, pi, ctx);

		// 循环前已消费：t1 计数从 0 重计 → count=1（未清零则为 3 并被删）
		expect(state.agingTracker.get("t1")).toBe(1);
		expect(remaining(msgs)).toEqual(["t1", "tc-alive"]);
		// 清零语义：不进 agingDeletedIds
		expect(state.agingDeletedIds.has("t1")).toBe(false);
		expect(state.agingDeletedIds.has("t2")).toBe(false);
		// 消费即清、一次归空：本轮结束时集合为空
		expect(state.retentionResetIds.size).toBe(0);
		// saveManifest 收到的 retentionReset 已空 → 写出 []
		expect([...(lastSaveOpts().retentionReset ?? [])]).toEqual([]);
	});

	it("消费后连续跑 N 轮（N=普通阈值）按既有阈值正常到期", () => {
		const state = mkState();
		const pi = mkPi();
		mockLoadManifest.mockImplementation((_sid: string, sets: any) => {
			sets.retentionReset.add("t1");
			sets.agingTracker.set("t1", 2);
		});

		const ctx = { sessionManager: { getSessionId: () => "sess-1" } };
		// 第 1 轮（消费轮）：清零后 count=1，保留
		const msgs1 = [...mkMsg("t1", "hi")];
		trigger(state, msgs1, pi, ctx);
		expect(state.agingTracker.get("t1")).toBe(1);
		expect(remaining(msgs1)).toEqual(["t1"]);

		// 第 2、3 轮：同 sid 不再触发 loadManifest，retentionReset 已清空、无二次清零
		// → count 2、3 → 第 3 轮达阈值 3，进 agingDeletedIds 并从消息删除
		const msgs2 = [...mkMsg("t1", "hi")];
		trigger(state, msgs2, pi, ctx);
		expect(state.agingTracker.get("t1")).toBe(2);

		const msgs3 = [...mkMsg("t1", "hi")];
		trigger(state, msgs3, pi, ctx);
		expect(remaining(msgs3)).toEqual([]);
		expect(state.agingDeletedIds.has("t1")).toBe(true);
	});

	it("无 retentionReset 时不影响正常 aging（回归保护）", () => {
		const state = mkState();
		const pi = mkPi();
		// loadManifest 只恢复 agingCounts，retentionReset 为空
		mockLoadManifest.mockImplementation((_sid: string, sets: any) => {
			sets.agingTracker.set("t1", 2);
		});

		const ctx = { sessionManager: { getSessionId: () => "sess-1" } };
		const msgs = [...mkMsg("t1", "hi")];
		trigger(state, msgs, pi, ctx);

		// 清零未发生：count=2+1=3 达阈值 → 淘汰
		expect(remaining(msgs)).toEqual([]);
		expect(state.agingDeletedIds.has("t1")).toBe(true);
		expect(state.retentionResetIds.size).toBe(0);
	});
});
