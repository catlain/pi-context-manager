/**
 * reasoning-trim 纯函数测试夹具（沿 tests/aging-test-helpers.ts 先例）
 *
 * 仅夹具构造，无 mock 工厂——reasoning-trim.ts 为纯函数，
 * 不依赖模块级 mock（spec Requirement「裁剪模块纯函数契约」明示不设专属 mock 工厂）。
 */
import type { PayloadContentBlock, PayloadMessage } from "../../types-payload.js";

/** thinking 块（可选签名） */
export const think = (text: string, sig?: string): PayloadContentBlock => ({
	type: "thinking",
	thinking: text,
	...(sig ? { thinkingSignature: sig } : {}),
});
/** text 块 */
export const txt = (text: string): PayloadContentBlock => ({ type: "text", text });
/** assistant 消息（content 为块数组） */
export const asst = (blocks: PayloadContentBlock[]): PayloadMessage => ({
	role: "assistant",
	content: blocks,
});
/** user 消息 */
export const usr = (text = "u"): PayloadMessage => ({ role: "user", content: [txt(text)] });
/** 摘要/压缩注入消息（非 assistant、不占 K 窗口名额） */
export const sum = (): PayloadMessage => ({ role: "summary", content: [txt("历史压缩摘要")] });
/** toolCall 块 */
export const tc = (id: string): PayloadContentBlock => ({
	type: "toolCall",
	id,
	name: "bash",
	arguments: { command: "ls" },
});
/** toolResult 消息 */
export const tr = (id: string): PayloadMessage => ({
	role: "toolResult",
	toolCallId: id,
	toolName: "bash",
	content: [{ type: "text", text: "out" }],
});
// ── handle-context 集成测试夹具（tasks 4.2/4.4；构造侧复用上述块/消息夹具） ──

/** 带 reasoningTrimByModel 的 mock 配置（as 断言仅在 mock 通道内，运行时形状即 ContextConfig） */
export const trimCfg = (
	map: Record<string, unknown>,
	overrides: Record<string, number> = {},
): Record<string, number> =>
	({
		distillThreshold: 1_000_000,
		agingThreshold: 99,
		errorAgingThreshold: 3,
		largeResultAging: 2,
		processorThreshold: 0,
		firstSeenCap: 1_000_000,
		...overrides,
		reasoningTrimByModel: map,
	}) as unknown as Record<string, number>;

/** ctx.model 按 provider/id 组合构造（缺省即 ctx.model undefined 形态） */
export const ctxWithModel = (provider?: string, id?: string): unknown =>
	provider && id ? { model: { provider, id } } : {};

/** 门控共用轮：历史 3 条 assistant（thinking + toolCall）+ 当前轮 assistant —— K=2 时第 1 条被裁 */
export const gateRound = (): PayloadMessage[] => [
	asst([think("t1", "sig-1"), tc("tc-1")]),
	tr("tc-1"),
	asst([think("t2", "sig-2"), tc("tc-2")]),
	tr("tc-2"),
	asst([think("t3", "sig-3"), tc("tc-3")]),
	tr("tc-3"),
	usr("轮界"),
	asst([think("cur", "sig-cur")]),
];

/** K 窗口双轮界形态：A u A A u A（K=2 时第 1 条裁空） */
export const windowRound = (): PayloadMessage[] => [
	asst([think("t1", "sig-1")]),
	usr("u1"),
	asst([think("t2", "sig-2")]),
	asst([think("t3", "sig-3")]),
	usr("u2"),
	asst([think("t4", "sig-4")]),
];

/** K 窗口跳非 assistant 形态：A u sum A u A u（summary/user 不占名额） */
export const skipRound = (): PayloadMessage[] => [
	asst([think("a1", "sig-1")]),
	usr("u1"),
	sum(),
	asst([think("a2", "sig-2")]),
	usr("u2"),
	asst([think("a3", "sig-3")]),
	usr("u3"),
];

/** 当前轮多 assistant 形态：A u A A A（当前轮不占窗口名额） */
export const multiCurrentRound = (): PayloadMessage[] => [
	asst([think("hist", "sig-h")]),
	usr("u1"),
	asst([think("x1", "sig-1")]),
	asst([think("x2", "sig-2")]),
	asst([think("x3", "sig-3")]),
];

/** 缓存口径用例轮：单轮界 + 历史 3 条纯 assistant + 当前轮；首参可注入带 usage 的首条 */
export const cachedRound = (first?: PayloadMessage): PayloadMessage[] => [
	...(first ? [first] : []),
	asst([think("t2", "sig-2")]),
	asst([think("t3", "sig-3")]),
	usr("轮界"),
	asst([think("cur", "sig-cur")]),
];

/** distill/aging 基线对照轮：大文本 toolResult（200/4=50 tokens ≥ distillThreshold=40），
 *  且其 assistant 落 K=2 窗口外（历史 assistant 4 条：old-1、tc-1、mid-1、mid-2） */
export const baselineRound = (): PayloadMessage[] => [
	asst([think("old-1", "sig-o1")]),
	usr("u1"),
	asst([think("think-text".repeat(30), "sig-1"), tc("tc-1")]),
	{
		role: "toolResult",
		toolCallId: "tc-1",
		toolName: "bash",
		content: [{ type: "text", text: "x".repeat(200) }],
	},
	asst([think("mid-1", "sig-m1")]),
	asst([think("mid-2", "sig-m2")]),
	usr("轮界"),
	asst([think("cur", "sig-cur")]),
];

/** 取消息中首个 thinking 块的文本（无则返回空串） */
export const thinkingOf = (m: PayloadMessage): string => {
	const b = (m.content as PayloadContentBlock[]).find((x) => x.type === "thinking") as
		| { thinking: string }
		| undefined;
	return b === undefined ? "" : b.thinking;
};
