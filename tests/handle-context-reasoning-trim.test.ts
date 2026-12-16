/**
 * handleContextEvent × reasoning-replay 裁剪集成测试（tasks 4.2 / 4.4，design D2/D4/D5）
 *
 * 覆盖 spec「reasoning-replay-trim」三组 Scenario：按模型 opt-in 门控（端到端：
 * importOriginal spread 真实模块，resolveReasoningTrimKeepLast 用真实实现，只 mock
 * 配置读取面，经 ctx.model 驱动；reasoning-trim.js 不 mock）、历史段 K 窗口、
 * 裁剪段位零扰动（手动删除 / aging-distill 基线 / toolCallId 配对）、缓存口径（4.2：
 * lastMessages 与 writeCachedMessages 入参为裁剪后形态、usage 逐字不变）。
 *
 * 隔离守卫：cache / manifest-store / truncator 全 mock（writeCachedMessages 捕获入参
 * 不落盘）、unset PI_AGENT_DIR 后运行 —— 全链路不写真实 distill 目录。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
// ⚠ helper 必须在静态 import 被测模块之前（handle-context 加载触发 mock 工厂）
import {
	agingMockState,
	cacheMockFactory,
	distillHelpersMockFactory,
	hintsMockFactory,
	manifestStoreMockFactory,
	mkPi,
	mkState,
	truncatorMockFactory,
} from "./aging-test-helpers.js";
import {
	asst,
	baselineRound,
	cachedRound,
	ctxWithModel,
	gateRound,
	multiCurrentRound,
	skipRound,
	think,
	thinkingOf,
	tc,
	tr,
	trimCfg,
	txt,
	usr,
	sum,
	windowRound,
} from "./helpers/reasoning-trim-fixtures.js";
import { type ContextState, handleContextEvent } from "../handle-context.js";
import { writeCachedMessages } from "../cache.js";

vi.mock("../cache.js", () => cacheMockFactory());
// 门控端到端：resolveReasoningTrimKeepLast 走真实实现（importOriginal spread 全部真实
// 导出），只替换配置读取面 —— mock 路径与生产 import 路径逐字一致，不落空
vi.mock("../context-config.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../context-config.js")>();
	return {
		...actual,
		getContextConfig: () => agingMockState.config,
		setContextConfig: vi.fn(),
	};
});
vi.mock("../hints.js", () => hintsMockFactory());
vi.mock("../manifest-store.js", () => manifestStoreMockFactory());
// 保留真实 distill-helpers（buildToolCallMap / removeOrphanedToolCalls /
// selectAgingThreshold / isAgingExempt），只 override estimateTokens ——
// 与既有 handle-context 集成测试同一基座
vi.mock("../distill-helpers.js", (o) => distillHelpersMockFactory(o));
vi.mock("../toolcall-args-truncator.js", () => truncatorMockFactory());

const trigger = (state: ContextState, msgs: any[], pi: any, ctx: any = {}) =>
	handleContextEvent({ messages: msgs }, ctx, state, pi);

/** 断言门控负路径整轮 thinking 全原文（未裁形态） */
const expectAllUntrimmed = (msgs: any[]) => {
	expect(thinkingOf(msgs[0])).toBe("t1");
	expect(thinkingOf(msgs[2])).toBe("t2");
	expect(thinkingOf(msgs[4])).toBe("t3");
	expect(thinkingOf(msgs[7])).toBe("cur");
};

beforeEach(() => {
	vi.mocked(writeCachedMessages).mockClear();
	agingMockState.config = trimCfg({});
	agingMockState.tokensFn = (t: string) => Math.ceil(t.length / 4);
});

// ── 门控：按模型 opt-in（spec「按模型 opt-in 门控」）──
describe("门控：按模型 opt-in", () => {
	it("命中模型裁剪生效（zai/glm-5.3 精确匹配，K=2）", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = gateRound();
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		expect(thinkingOf(msgs[0])).toBe(""); // 窗口外 → 裁
		expect(thinkingOf(msgs[2])).toBe("t2"); // K=2 窗口内保留
		expect(thinkingOf(msgs[4])).toBe("t3");
		expect(thinkingOf(msgs[7])).toBe("cur"); // 当前轮不处理
	});

	it.each([
		["未列模型不裁（anthropic/claude-x）", "anthropic", "claude-x", 2],
		["同 provider 异 modelId 不裁（zai/glm-5.4）", "zai", "glm-5.4", 2],
		["条目无效不裁（值 1 < 2）", "zai", "glm-5.3", 1],
		["条目无效不裁（值 2.5 非整数）", "zai", "glm-5.3", 2.5],
	] as const)("门控负路径：%s", (_name, provider, id, k) => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": k });
		const state = mkState();
		const msgs = gateRound();
		trigger(state, msgs, mkPi(), ctxWithModel(provider, id));
		expectAllUntrimmed(msgs);
	});

	it("ctx.model undefined fail-safe 不裁不抛", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = gateRound();
		expect(() => trigger(state, msgs, mkPi(), {})).not.toThrow();
		expectAllUntrimmed(msgs);
	});
});

// ── K 窗口规则（spec「历史段 reasoning 裁剪与 K 条保底窗口」端到端）──
describe("K 窗口规则端到端", () => {
	it("历史裁空且 K 窗口保留（窗口外 assistant 全部裁空）", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = windowRound();
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		expect(thinkingOf(msgs[0])).toBe(""); // 历史第 1 条：窗口外 → 裁空
		expect(thinkingOf(msgs[2])).toBe("t2");
		expect(thinkingOf(msgs[3])).toBe("t3");
		expect(thinkingOf(msgs[5])).toBe("t4"); // 当前轮保留
	});

	it("窗口倒数跳过非 assistant 消息（user/summary 不占名额）", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = skipRound();
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		expect(thinkingOf(msgs[0])).toBe(""); // assistant 倒数第 3 → 窗口外
		expect(thinkingOf(msgs[3])).toBe("a2"); // assistant 倒数第 2 → 窗口内
		expect(thinkingOf(msgs[5])).toBe("a3");
		expect((msgs[2].content as any[])[0].text).toContain("压缩摘要"); // summary 不受影响
	});

	it("当前轮 assistant 全保留且不占窗口名额", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = multiCurrentRound();
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		// 历史段仅 1 条 assistant（< K=2），窗口名额未被当前轮 3 条消耗 → 保留
		expect(thinkingOf(msgs[0])).toBe("hist");
		expect(thinkingOf(msgs[2])).toBe("x1");
		expect(thinkingOf(msgs[3])).toBe("x2");
		expect(thinkingOf(msgs[4])).toBe("x3");
	});

	it("块结构保留：不删块、不填占位符，其余块保持原引用", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const body = txt("正文 A");
		const msgs = [
			asst([think("T1", "sig-A"), body]),
			usr("u1"),
			asst([think("t2", "sig-2")]),
			asst([think("t3", "sig-3")]),
			usr("u2"),
			asst([think("cur", "sig-cur")]),
		];
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		const blocks = msgs[0].content as any[];
		expect(blocks.length).toBe(2); // 不删块
		expect(blocks[0].type).toBe("thinking");
		expect(blocks[0].thinkingSignature).toBe("sig-A"); // 签名原样
		expect(blocks[0].thinking).toBe(""); // 仅文本清空，无占位符
		expect(blocks[1]).toBe(body); // 其余块保持原引用
	});
});

// ── 裁剪段位与既有流水线零扰动（spec 同名 Requirement）──
describe("裁剪段位与既有流水线零扰动", () => {
	it("手动删除的消息不占用 K 窗口（removeCollected 先于裁剪）", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 3 });
		const state = mkState();
		// A3 为纯 toolCall 块（无 thinking/text）→ 手动删除 toolResult 后被
		// removeOrphanedToolCalls 整条清理；清理后历史 assistant = A1/A2/A4（3 条 = K）
		const msgs = [
			asst([think("t1", "sig-1"), tc("tc-a1")]),
			tr("tc-a1"),
			asst([think("t2", "sig-2"), tc("tc-a2")]),
			tr("tc-a2"),
			asst([tc("tc-a3")]),
			tr("tc-a3"),
			asst([think("t4", "sig-4"), tc("tc-a4")]),
			tr("tc-a4"),
			usr("轮界"),
			asst([think("cur", "sig-cur")]),
		];
		state.manuallyDeletedIds.add("tc-a3");
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		// 窗口基于清理后的消息集倒数：3 条 ≤ K=3 → 全保留。
		// 若以清理前 4 条倒数，A1 落窗外被裁 → t1 为空（区分度所在）。
		// removeCollected 原地 splice：A3/TRa3 删除后 A4 从 idx6 移到 idx4
		expect(thinkingOf(msgs[0])).toBe("t1");
		expect(thinkingOf(msgs[2])).toBe("t2");
		expect(thinkingOf(msgs[4])).toBe("t4");
		const remIds = msgs.filter((m: any) => m.role === "toolResult").map((m: any) => m.toolCallId);
		expect(remIds).toEqual(["tc-a1", "tc-a2", "tc-a4"]); // 手动删除生效
		expect(msgs.every((m: any) => m.role !== "assistant" || m.content.length > 0)).toBe(true);
	});

	it("aging/distill 判定基线不受裁剪影响（启用 vs 未启用判定一致）", () => {
		// 启用侧：命中 zai/glm-5.3
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 }, { distillThreshold: 40 });
		const sOn = mkState();
		const on = baselineRound();
		trigger(sOn, on, mkPi(), ctxWithModel("zai", "glm-5.3"));
		// 未启用侧：同构造、同配置，模型未列入
		const sOff = mkState();
		const off = baselineRound();
		trigger(sOff, off, mkPi(), ctxWithModel("anthropic", "claude-x"));

		// 两侧行为基准一致：aging 首轮计数、toolResult 保留、distill 首见登记
		expect(sOn.agingTracker.get("tc-1")).toBe(sOff.agingTracker.get("tc-1"));
		expect(sOn.agingTracker.get("tc-1")).toBe(1);
		const remOn = on.filter((m: any) => m.role === "toolResult").map((m: any) => m.toolCallId);
		const remOff = off.filter((m: any) => m.role === "toolResult").map((m: any) => m.toolCallId);
		expect(remOn).toEqual(remOff);
		expect(remOn).toEqual(["tc-1"]);
		expect(sOn.seenArgs.has("tc-1")).toBe(sOff.seenArgs.has("tc-1"));
		expect(sOn.seenArgs.has("tc-1")).toBe(true);

		// 差异仅裁剪本身：启用侧窗口外（old-1 与满足两条件的 tc-1 assistant）清空、
		// 窗口内 mid-1/mid-2 原样；未启用侧全原文
		expect(thinkingOf(on[0])).toBe("");
		expect(thinkingOf(on[2])).toBe(""); // tc-1 assistant：裁剪条件 + aging/distill 条件同时满足
		expect(thinkingOf(on[4])).toBe("mid-1");
		expect(thinkingOf(off[0])).toBe("old-1");
		expect(thinkingOf(off[2])).toBe("think-text".repeat(30));
		expect(thinkingOf(off[4])).toBe("mid-1");
	});

	it("toolCallId 配对不受扰动（toolCall 块与 toolResult 原样）", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = gateRound();
		const callBlock = { ...(msgs[0].content as any[]).find((b: any) => b.type === "toolCall") };
		const resultBefore = { ...msgs[1] };
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		expect((msgs[0].content as any[]).find((b: any) => b.type === "toolCall")).toEqual(callBlock);
		expect(msgs[1]).toEqual(resultBefore);
		// aging 契约照常：各 tcId 首轮计数 1
		expect([...state.agingTracker.entries()]).toEqual([["tc-1", 1], ["tc-2", 1], ["tc-3", 1]]);
		const remIds = msgs.filter((m: any) => m.role === "toolResult").map((m: any) => m.toolCallId);
		expect(remIds).toEqual(["tc-1", "tc-2", "tc-3"]);
	});
});

// ── 缓存口径一致（tasks 4.2 / spec「缓存口径一致」）──
describe("缓存口径一致", () => {
	it("state.lastMessages 与 writeCachedMessages 入参均为裁剪后形态", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const msgs = cachedRound(asst([think("t1", "sig-1")]));
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		// 裁剪段先于 finalizeRound：lastMessages 即裁剪后形态
		expect(thinkingOf(state.lastMessages[0])).toBe("");
		expect(thinkingOf(state.lastMessages[1])).toBe("t2");
		expect(thinkingOf(state.lastMessages[4])).toBe("cur");
		// 缓存写入与 lastMessages 同一口径
		const writeMock = vi.mocked(writeCachedMessages);
		expect(writeMock.mock.calls.length).toBe(1);
		expect(writeMock.mock.calls[0][0]).toBe(state.sessionId);
		expect(writeMock.mock.calls[0][1]).toEqual(state.lastMessages);
		expect((writeMock.mock.calls[0][1][0].content as any[])[0].thinking).toBe("");
		expect((writeMock.mock.calls[0][1][1].content as any[])[0].thinking).toBe("t2");
	});

	it("被裁消息 usage 字段逐字不变", () => {
		agingMockState.config = trimCfg({ "zai/glm-5.3": 2 });
		const state = mkState();
		const usageBefore = { inputTokens: 100, outputTokens: 50, reasoning: 777 };
		const a1 = { ...asst([think("t1", "sig-1")]), usage: usageBefore };
		const msgs = cachedRound(a1);
		trigger(state, msgs, mkPi(), ctxWithModel("zai", "glm-5.3"));
		expect(thinkingOf(msgs[0])).toBe(""); // 确认 a1 走到裁剪分支
		expect((msgs[0] as any).usage).toEqual(usageBefore);
		const written = vi.mocked(writeCachedMessages).mock.calls[0][1] as any[];
		expect(written[0].usage).toEqual(usageBefore); // 缓存入参中同样逐字不变
	});
});
