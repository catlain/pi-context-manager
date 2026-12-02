/**
 * retentionReset 同进程刷新测试（归档门 smell 复审 C1 修复的证据）
 *
 * 缺陷：loadManifest 只在 sid 变化时触发一次，smart-compact 在**同一进程**压缩时写入 manifest 的
 * retentionReset 永远进不了内存集合 → 不消费，且下一轮 saveManifest 用内存空集覆盖盘上指令。
 * 只有冷启动路径成立。修复：handle-context 每轮调 readRetentionReset（manifest-fields.ts）增量并入。
 *
 * 覆盖：
 * - 首轮后外部写入 → 次轮消费（count 从 0 重计）、loadManifest 不重跑、消费即清
 * - 消费后的下一轮盘上已空 → 无二次清零
 * - 反事实回归保护：刷新缺席时 count 继续累加（即修复前的坏行为）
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
function trigger(state: ContextState, msgs: any[], pi: any, ctx?: any) {
	handleContextEvent({ messages: msgs }, ctx ?? {}, state, pi);
}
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

describe("handleContextEvent 同进程刷新：外部写入 retentionReset → 次轮消费", () => {
	it("首轮后 smart-compact 同进程写入（盘上有、内存无）→ 次轮消费：count 从 0 重计，loadManifest 不重跑", () => {
		const state = mkState();
		const pi = mkPi();
		const ctx = { sessionManager: { getSessionId: () => "sess-1" } };
		// 第 1 轮：冷启动 loadManifest 读到空集；t1 正常计数 1
		trigger(state, [...mkMsg("t1", "hi")], pi, ctx);
		expect(state.agingTracker.get("t1")).toBe(1);
		expect(mockLoadManifest).toHaveBeenCalledTimes(1);

		// smart-compact 在同进程压缩时写入 manifest.retentionReset=[t1]（盘上变化，内存集合不知）
		mockReadRetentionReset.mockReturnValue(["t1"]);
		// 第 2 轮：同 sid，loadManifest 不再触发；每轮刷新并入 → 循环前清零 → count 从 0 重计为 1
		trigger(state, [...mkMsg("t1", "hi")], pi, ctx);
		expect(mockLoadManifest).toHaveBeenCalledTimes(1);
		expect(mockReadRetentionReset).toHaveBeenCalledWith("sess-1");
		expect(state.agingTracker.get("t1")).toBe(1);
		expect(state.retentionResetIds.size).toBe(0);
		expect(state.agingDeletedIds.has("t1")).toBe(false);
		// 消费即清：写出 []，盘上不会残留指令
		expect([...(lastSaveOpts().retentionReset ?? [])]).toEqual([]);

		// 第 3 轮：盘上已空（刷新得 []），无二次清零 → count=2
		mockReadRetentionReset.mockReturnValue([]);
		trigger(state, [...mkMsg("t1", "hi")], pi, ctx);
		expect(state.agingTracker.get("t1")).toBe(2);
	});

	it("反事实（回归保护）：刷新缺席时同进程写入进不了内存 → count 继续累加、指令被空集覆盖", () => {
		const state = mkState();
		const pi = mkPi();
		const ctx = { sessionManager: { getSessionId: () => "sess-1" } };
		trigger(state, [...mkMsg("t1", "hi")], pi, ctx);
		// 刷新恒 []（模拟修复前：没有任何路径把盘上条目带进内存）
		trigger(state, [...mkMsg("t1", "hi")], pi, ctx);
		expect(state.agingTracker.get("t1")).toBe(2);
		expect(state.retentionResetIds.size).toBe(0);
	});
});
