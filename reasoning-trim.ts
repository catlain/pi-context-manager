/**
 * 历史段 reasoning 裁剪纯函数模块（design D1/D6）
 *
 * 规则（D1）：清除最后一条 user 消息之前全部历史 assistant 消息中 thinking 块的
 * 文本（block.thinking 置空串）；历史段内最近 keepLast（K）条 assistant 消息保留
 * 原文——K 的倒数窗口锚定在轮边界、只在历史段内按 assistant 消息计数（user/摘要/
 * 注入等其他角色消息不占窗口名额）；最后一条 user 之后的当前轮 assistant 消息
 * 全部保留且不占窗口。不做占位符填充、不删除块（块结构与签名保留）。
 *
 * 写入方式（D6）：数组层为顶层消息数组的 in-place 元素替换（沿编排器既有
 * in-place 替换先例）；块层以新对象替换（`{ ...block, thinking: "" }`），
 * SHALL NOT 就地改写原消息对象、原 content 数组、原块对象。
 * 纯函数：不读配置、不读扩展上下文，keepLast 由编排器查表解析后显式传入。
 */
import type { PayloadContentBlock, PayloadMessage } from "./types-payload.js";

/** thinking 块形状（pi-ai ThinkingContent 字段子集，含签名字段） */
export type ThinkingPayloadBlock = PayloadContentBlock & {
	type: "thinking";
	thinking: string;
	thinkingSignature?: string;
};

/** 裁剪统计：被裁（thinking 被置空）的历史 assistant 消息数与 thinking 块数 */
export interface ReasoningTrimStats {
	trimmedMessages: number;
	trimmedBlocks: number;
}

const isThinkingBlock = (b: PayloadContentBlock): b is ThinkingPayloadBlock =>
	b.type === "thinking" && typeof b.thinking === "string";

/**
 * 裁剪历史段 reasoning（design D1/D6 纯函数契约，spec Requirement「裁剪模块纯函数契约」）。
 *
 * 顶层 messages 数组被 in-place 替换被裁元素（长度不变）；被裁 assistant 消息以
 * 新对象替换（新 content 数组 + 新 thinking 块对象），原消息/content 数组/原块
 * 不被就地改写。无 user 消息时视为无历史段，不做任何裁剪。
 */
export function trimHistoryReasoning(
	messages: PayloadMessage[],
	keepLast: number,
): ReasoningTrimStats {
	const stats: ReasoningTrimStats = { trimmedMessages: 0, trimmedBlocks: 0 };

	// 轮边界：最后一条 user 消息
	let lastUserIdx = -1;
	for (let i = messages.length - 1; i >= 0; i--) {
		if (messages[i]!.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	if (lastUserIdx < 0) return stats; // 无 user 消息 → 无历史段，不裁

	// 历史段内 assistant 消息序号（user/摘要/注入等其他角色不计入）
	const assistantIdxs: number[] = [];
	for (let i = 0; i < lastUserIdx; i++) {
		if (messages[i]!.role === "assistant") assistantIdxs.push(i);
	}

	// 倒数 K 条保留（a >= keepFrom）；keepLast <= 0 → 全裁历史
	const keepFrom = assistantIdxs.length - Math.max(0, keepLast);
	for (let a = 0; a < assistantIdxs.length; a++) {
		if (a >= keepFrom) continue; // 窗口内（倒数 K 条）→ 保留原文
		const idx = assistantIdxs[a]!;
		const msg = messages[idx]!;
		const content = msg.content;
		if (!Array.isArray(content)) continue;

		// 块层：仅 thinking 块以新对象替换，其余块保持原引用
		let emptied = 0;
		const newContent = content.map((b) => {
			if (isThinkingBlock(b) && b.thinking !== "") {
				emptied++;
				const next: ThinkingPayloadBlock = { ...b, thinking: "" };
				return next;
			}
			return b;
		});
		if (emptied === 0) continue; // 无可裁块 → 不替换消息对象（幂等）
		messages[idx] = { ...msg, content: newContent };
		stats.trimmedMessages++;
		stats.trimmedBlocks += emptied;
	}
	return stats;
}
